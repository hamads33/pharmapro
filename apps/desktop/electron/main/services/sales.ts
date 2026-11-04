import { randomUUID } from 'node:crypto';
import type { IpcParsedInput, SaleDetail, SaleList } from '@pharmapro/contracts';
import {
  allocateFefo,
  formatPaisa,
  gtinLookupForms,
  isExpired,
  karachiToday,
  multiplyPaisa,
  paisa,
  toBaseUnits,
} from '@pharmapro/domain';
import type { BatchStock } from '@pharmapro/domain';
import { all, likeTerm, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError, notFound, validationError } from '../errors';
import { CustomerService } from './customers';
import { writeAudit } from './audit';
import { receiptPharmacySnapshot } from './profile';
import type { ProductRow, UnitRow } from './catalog';
import { asSellingUnit, productName } from './catalog';
import type { ClockGuard } from './clock';
import type { ActionContext } from './context';
import type { ReceiptDocument } from './devices';
import { appendMovement, payloadHash } from './ledger';

type CompleteInput = IpcParsedInput<'completeSale'>;

interface SaleRow {
  id: string;
  receipt_no: string;
  business_date: string;
  cashier_id: string;
  cashier_name: string;
  line_count: number;
  subtotal_paisa: number;
  discount_paisa: number;
  tax_paisa: number;
  total_paisa: number;
  tendered_paisa: number;
  change_paisa: number;
  payload_hash: string;
  completed_at: string;
}

interface PreparedLine {
  lineNo: number;
  product: ProductRow;
  unit: UnitRow;
  baseUnitId: string;
  quantity: number;
  baseQuantity: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
  pinnedBatchId: string | null;
  packs: CompleteInput['lines'][number]['packs'];
  allocations: { batchId: string; batchNo: string; expiryDate: string; quantityBase: number }[];
}

/**
 * Offline checkout (PRD §3.2, SAL-01…SAL-08). One sale = ONE SQLite transaction containing the
 * header, immutable line snapshots, FEFO/pinned batch allocations, stock movements (and through
 * the trigger, balances), the cash payment, a pending receipt print job, a durable outbox event,
 * removal of the cashier's draft and the audit entry. Either all of it is saved or none of it.
 *
 * Idempotent by the client sale id: repeating a completed request (double click, retry after a
 * crash or timeout) returns the original sale and writes nothing.
 */
export class SalesService {
  constructor(
    private readonly db: LocalDatabase,
    private readonly clock: ClockGuard,
    private readonly customers: CustomerService = new CustomerService(db),
  ) {}

  private customersTable: boolean | null = null;
  /** False only on a database not yet upgraded to schema 15 (tests of older installations). */
  private hasCustomers(): boolean {
    this.customersTable ??= !!one(
      this.db,
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sale_customers'",
    );
    return this.customersTable;
  }

  /**
   * `place` (M6B) records where the sale was made (counter, shift) INSIDE the sale transaction;
   * if it throws (e.g. the shift was closed meanwhile), nothing of the sale is saved.
   */
  complete(ctx: ActionContext, input: CompleteInput, place?: (saleId: string) => void): SaleDetail {
    // Default khata fields are left out so a bill hashes the same as before customers existed
    // (a retry after an upgrade, or from a counter on the older version, still matches).
    const { customerId: cid, onAccountPaisa: oa, ...cashPart } = input.payment;
    const payment = {
      ...cashPart,
      ...(cid ? { customerId: cid } : {}),
      ...(oa ? { onAccountPaisa: oa } : {}),
    };
    const hash = payloadHash({ ...input, payment, saleId: undefined });
    const outcome = transaction(this.db, (): 'created' | 'replayed' => {
      const prior = one<{ payload_hash: string }>(
        this.db,
        'SELECT payload_hash FROM sales WHERE id = ?',
        input.saleId,
      );
      if (prior) {
        if (prior.payload_hash !== hash)
          throw new AppError(
            'CONFLICT',
            'This bill was already completed with different items. Start a new bill.',
          );
        return 'replayed';
      }

      const owner = one<{ cashier_id: string; display_name: string }>(
        this.db,
        `SELECT d.cashier_id, u.display_name FROM sale_drafts d JOIN users u ON u.id = d.cashier_id
          WHERE d.sale_id = ?`,
        input.saleId,
      );
      if (owner && owner.cashier_id !== ctx.actor.id)
        throw new AppError(
          'FORBIDDEN',
          `This bill belongs to ${owner.display_name}. Only they can complete it.`,
        );

      // Expiry decisions depend on today's date: refuse when the PC clock went back.
      this.clock.assertTrusted(ctx.now);
      const today = karachiToday(ctx.now);

      const lines = this.prepareLines(input, today);
      const subtotal = lines.reduce((sum, l) => sum + l.lineTotalPaisa, 0);
      if (!Number.isSafeInteger(subtotal) || subtotal > 100_000_000_00)
        throw validationError({ _: 'The bill total is too large' });
      const total = subtotal; // no discounts or tax in M2A (D-08, D-10 pending)
      if (total !== input.expectedTotalPaisa)
        throw new AppError(
          'CONFLICT',
          `The bill total is ${formatPaisa(paisa(total))}, not ${formatPaisa(paisa(input.expectedTotalPaisa))}. Review the bill and try again.`,
        );
      // Part of the bill may go on the customer's account (khata); the rest is paid in cash now.
      const onAccount = input.payment.onAccountPaisa ?? 0;
      const customerId = input.payment.customerId ?? null;
      if (onAccount > total)
        throw validationError({ 'payment.onAccountPaisa': 'More than the bill total' });
      if (onAccount > 0 && !customerId)
        throw validationError(
          { 'payment.customerId': 'Choose the customer to put this on account' },
          'Choose a customer.',
        );
      const cashDue = total - onAccount;
      const tendered = input.payment.tenderedPaisa;
      if (tendered < cashDue)
        throw validationError(
          {
            'payment.tenderedPaisa': `Cash received must be at least ${formatPaisa(paisa(cashDue))}`,
          },
          'Cash received is less than the total.',
        );
      const change = tendered - cashDue;
      // The sales row records everything handed over (cash + account) against the total.
      const settled = tendered + onAccount;

      this.allocate(lines, today);

      // Receipt number: the counter moves only inside this transaction, so no gaps on rollback.
      const seq = one<{ value: number }>(
        this.db,
        "UPDATE sequences SET value = value + 1 WHERE name = 'receipt' RETURNING value",
      )!.value;
      const prefix =
        one<{ value: string }>(this.db, "SELECT value FROM app_meta WHERE key = 'receipt_prefix'")
          ?.value ?? 'PP';
      const receiptNo = `${prefix}-${String(seq).padStart(6, '0')}`;
      const at = ctx.now.toISOString();

      run(
        this.db,
        `INSERT INTO sales (id, receipt_seq, receipt_no, business_date, cashier_id, line_count, subtotal_paisa,
                            discount_paisa, tax_paisa, total_paisa, payment_method, tendered_paisa, change_paisa,
                            payload_hash, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'cash', ?, ?, ?, ?)`,
        input.saleId,
        seq,
        receiptNo,
        today,
        ctx.actor.id,
        lines.length,
        subtotal,
        total,
        settled,
        change,
        hash,
        at,
      );

      for (const l of lines) {
        const itemId = randomUUID();
        run(
          this.db,
          `INSERT INTO sale_items (id, sale_id, line_no, product_id, unit_id, brand_name, strength, dosage_form,
                                   generic_name, unit_label, base_units_per_unit, base_unit_plural, quantity,
                                   base_quantity, unit_price_paisa, line_total_paisa, pinned_batch_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          itemId,
          input.saleId,
          l.lineNo,
          l.product.id,
          l.unit.id,
          l.product.brand_name,
          l.product.strength,
          l.product.dosage_form,
          l.product.generic_name,
          l.unit.label,
          l.unit.base_units_per_unit,
          l.product.base_unit_plural,
          l.quantity,
          l.baseQuantity,
          l.unitPricePaisa,
          l.lineTotalPaisa,
          l.pinnedBatchId,
        );
        for (const a of l.allocations) {
          const { movementId } = appendMovement(this.db, {
            productId: l.product.id,
            batchId: a.batchId,
            kind: 'sale',
            quantityBase: -a.quantityBase,
            sourceId: input.saleId,
            unitId: l.baseUnitId,
            unitQuantity: a.quantityBase,
            reason: `Sale ${receiptNo}`,
            userId: ctx.actor.id,
            at: ctx.now,
          });
          run(
            this.db,
            `INSERT INTO sale_allocations (id, sale_id, sale_item_id, product_id, batch_id, batch_no, expiry_date, quantity_base, movement_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            randomUUID(),
            input.saleId,
            itemId,
            l.product.id,
            a.batchId,
            a.batchNo,
            a.expiryDate,
            a.quantityBase,
            movementId,
          );
        }
        for (const p of l.packs) {
          run(
            this.db,
            `INSERT INTO sale_item_codes (id, sale_id, sale_item_id, gtin, serial, batch_no, expiry_date, raw)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            randomUUID(),
            input.saleId,
            itemId,
            p.gtin,
            p.serial,
            p.batchNo,
            p.expiryDate,
            p.raw,
          );
        }
      }

      if (cashDue > 0 || onAccount === 0)
        run(
          this.db,
          `INSERT INTO payments (id, sale_id, method, amount_paisa, tendered_paisa, change_paisa, received_at, received_by)
           VALUES (?, ?, 'cash', ?, ?, ?, ?, ?)`,
          randomUUID(),
          input.saleId,
          cashDue,
          tendered,
          change,
          at,
          ctx.actor.id,
        );
      if (onAccount > 0)
        run(
          this.db,
          `INSERT INTO payments (id, sale_id, method, amount_paisa, tendered_paisa, change_paisa, received_at, received_by)
           VALUES (?, ?, 'account', ?, ?, 0, ?, ?)`,
          randomUUID(),
          input.saleId,
          onAccount,
          onAccount,
          at,
          ctx.actor.id,
        );
      let customerName: string | null = null;
      if (customerId) {
        this.customers.recordSale(ctx, {
          saleId: input.saleId,
          receiptNo,
          customerId,
          onAccountPaisa: onAccount,
        });
        customerName = one<{ name: string }>(
          this.db,
          'SELECT name FROM customers WHERE id = ?',
          customerId,
        )!.name;
      }

      const receipt: ReceiptDocument = {
        receiptNumber: receiptNo,
        issuedAtUtc: at,
        businessDate: today,
        cashierName: ctx.actor.displayName,
        lines: lines.map((l) => ({
          description: productName(l.product),
          unitLabel: l.unit.label,
          quantity: l.quantity,
          unitPricePaisa: l.unitPricePaisa,
          lineTotalPaisa: l.lineTotalPaisa,
        })),
        subtotalPaisa: subtotal,
        discountPaisa: 0,
        taxPaisa: 0,
        totalPaisa: total,
        paymentMethod: 'cash',
        tenderedPaisa: tendered,
        changePaisa: change,
        ...(customerName ? { customerName } : {}),
        ...(onAccount > 0 ? { onAccountPaisa: onAccount } : {}),
        // Identity as it was at the moment of sale: reprints never change it.
        pharmacy: receiptPharmacySnapshot(this.db),
      };
      run(
        this.db,
        `INSERT INTO print_jobs (id, kind, sale_id, copy_number, status, attempts, payload, created_at, updated_at)
         VALUES (?, 'sale_receipt', ?, 1, 'pending', 0, ?, ?, ?)`,
        randomUUID(),
        input.saleId,
        JSON.stringify(receipt),
        at,
        at,
      );

      run(
        this.db,
        `INSERT INTO outbox_events (event_id, event_type, aggregate_type, aggregate_id, payload, created_at)
         VALUES (?, 'sale.completed', 'sale', ?, ?, ?)`,
        randomUUID(),
        input.saleId,
        JSON.stringify({
          schemaVersion: 1,
          saleId: input.saleId,
          receiptNo,
          businessDate: today,
          completedAt: at,
          cashierId: ctx.actor.id,
          subtotalPaisa: subtotal,
          discountPaisa: 0,
          taxPaisa: 0,
          totalPaisa: total,
          payment: {
            method: 'cash',
            tenderedPaisa: tendered,
            changePaisa: change,
            onAccountPaisa: onAccount,
          },
          lines: lines.map((l) => ({
            lineNo: l.lineNo,
            productId: l.product.id,
            unitId: l.unit.id,
            quantity: l.quantity,
            baseQuantity: l.baseQuantity,
            unitPricePaisa: l.unitPricePaisa,
            lineTotalPaisa: l.lineTotalPaisa,
            allocations: l.allocations.map((a) => ({
              batchId: a.batchId,
              batchNo: a.batchNo,
              expiryDate: a.expiryDate,
              quantityBase: a.quantityBase,
            })),
            serials: l.packs.map((p) => ({ gtin: p.gtin, serial: p.serial })),
          })),
        }),
        at,
      );

      run(this.db, 'DELETE FROM sale_drafts WHERE sale_id = ?', input.saleId);

      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'sale.complete',
        entityType: 'sale',
        entityId: input.saleId,
        summary: `Sale ${receiptNo} · ${lines.length} line${lines.length === 1 ? '' : 's'} · ${formatPaisa(paisa(total))} cash`,
        details: { receiptNo, totalPaisa: total, tenderedPaisa: tendered, changePaisa: change },
        at: ctx.now,
      });
      place?.(input.saleId);
      return 'created';
    });
    return this.get(input.saleId, outcome === 'replayed');
  }

  /** Validates every line against the CURRENT catalog. Prices are checked, never overridden. */
  private prepareLines(input: CompleteInput, today: string): PreparedLine[] {
    const errors: Record<string, string> = {};
    const priceChanges: Record<string, string> = {};
    const serialsInBill = new Set<string>();
    const lines: PreparedLine[] = [];

    input.lines.forEach((line, i) => {
      const key = `lines.${i}`;
      const product = one<ProductRow>(
        this.db,
        'SELECT * FROM products WHERE id = ?',
        line.productId,
      );
      if (!product) {
        errors[`${key}.productId`] = 'This product no longer exists';
        return;
      }
      const name = productName(product);
      if (product.is_active !== 1) {
        errors[`${key}.productId`] = `${name} is disabled and cannot be sold`;
        return;
      }
      const unit = one<UnitRow>(
        this.db,
        'SELECT * FROM product_units WHERE id = ? AND product_id = ?',
        line.unitId,
        line.productId,
      );
      if (!unit || unit.is_active !== 1 || unit.is_sellable !== 1 || unit.price_paisa === null) {
        errors[`${key}.unitId`] = `This pack size of ${name} is not sold`;
        return;
      }
      if (unit.price_paisa !== line.unitPricePaisa) {
        priceChanges[`${key}.unitPricePaisa`] =
          `${name} (${unit.label}) now costs ${formatPaisa(paisa(unit.price_paisa))}, not ${formatPaisa(paisa(line.unitPricePaisa))}`;
        return;
      }
      const baseUnit = one<{ id: string }>(
        this.db,
        'SELECT id FROM product_units WHERE product_id = ? AND base_units_per_unit = 1',
        product.id,
      );
      let baseQuantity: number;
      let lineTotal: number;
      try {
        baseQuantity = toBaseUnits(line.quantity, asSellingUnit(unit));
        lineTotal = multiplyPaisa(paisa(unit.price_paisa), line.quantity);
      } catch {
        errors[`${key}.quantity`] = 'Quantity is too large';
        return;
      }
      if (!Number.isSafeInteger(lineTotal)) {
        errors[`${key}.quantity`] = 'Line total is too large';
        return;
      }

      // Pinned batch (from a 2D scan): must be this product's, known, unexpired.
      let pinned: { id: string; batch_no: string; expiry_date: string } | undefined;
      if (line.pinnedBatchId) {
        pinned = one(
          this.db,
          'SELECT id, batch_no, expiry_date FROM stock_batches WHERE id = ? AND product_id = ?',
          line.pinnedBatchId,
          product.id,
        );
        if (!pinned) {
          errors[`${key}.pinnedBatchId`] = `The scanned batch does not belong to ${name}`;
          return;
        }
        if (isExpired(pinned.expiry_date, today)) {
          errors[`${key}.pinnedBatchId`] = `Batch ${pinned.batch_no} of ${name} has expired`;
          return;
        }
      }

      // Serialized packs: one per unit sold, each matching this product, unit and batch, sold once.
      if (line.packs.length > 0) {
        if (!pinned) {
          errors[`${key}.packs`] = 'Scanned packs must name their batch';
          return;
        }
        if (line.packs.length !== line.quantity) {
          errors[`${key}.quantity`] =
            `Quantity must equal the ${line.packs.length} scanned pack${line.packs.length === 1 ? '' : 's'}`;
          return;
        }
        for (const [j, p] of line.packs.entries()) {
          const pk = `${key}.packs.${j}`;
          const matches = one<{ n: number }>(
            this.db,
            `SELECT count(*) AS n FROM product_barcodes
              WHERE product_id = ? AND unit_id = ? AND code IN (SELECT value FROM json_each(?))`,
            product.id,
            unit.id,
            JSON.stringify(gtinLookupForms(p.gtin)),
          )!.n;
          if (matches === 0) errors[pk] = `Pack ${p.serial} is not a ${name} ${unit.label}`;
          else if (p.batchNo !== null && p.batchNo.toLowerCase() !== pinned.batch_no.toLowerCase())
            errors[pk] = `Pack ${p.serial} is from batch ${p.batchNo}, not ${pinned.batch_no}`;
          else if (p.expiryDate !== null && p.expiryDate !== pinned.expiry_date)
            errors[pk] = `Pack ${p.serial} expiry does not match batch ${pinned.batch_no}`;
          else if (serialsInBill.has(`${p.gtin}|${p.serial}`))
            errors[pk] = `Pack ${p.serial} was scanned twice`;
          else {
            const sold = one<{ receipt_no: string }>(
              this.db,
              `SELECT s.receipt_no FROM sale_item_codes c JOIN sales s ON s.id = c.sale_id
                WHERE c.gtin = ? AND c.serial = ?`,
              p.gtin,
              p.serial,
            );
            if (sold) errors[pk] = `Pack ${p.serial} was already sold (receipt ${sold.receipt_no})`;
          }
          serialsInBill.add(`${p.gtin}|${p.serial}`);
        }
      }

      lines.push({
        lineNo: i + 1,
        product,
        unit,
        baseUnitId: baseUnit!.id,
        quantity: line.quantity,
        baseQuantity,
        unitPricePaisa: unit.price_paisa,
        lineTotalPaisa: lineTotal,
        pinnedBatchId: pinned?.id ?? null,
        packs: line.packs,
        allocations: [],
      });
    });

    if (Object.keys(errors).length > 0)
      throw validationError(errors, 'Some items on the bill cannot be sold as they are.');
    if (Object.keys(priceChanges).length > 0)
      throw new AppError(
        'CONFLICT',
        'A price changed since the item was added. Update the prices on the bill and try again.',
        priceChanges,
      );
    return lines;
  }

  /**
   * Assigns batches. Pinned lines take their scanned batch; the rest use FEFO over what is left,
   * in bill order, so two lines of the same product never count the same stock twice.
   */
  private allocate(lines: PreparedLine[], today: string): void {
    const productIds = [...new Set(lines.map((l) => l.product.id))];
    const stock = new Map<string, BatchStock[]>();
    const rows = all<{
      product_id: string;
      id: string;
      batch_no: string;
      expiry_date: string;
      q: number;
    }>(
      this.db,
      `SELECT b.product_id, b.id, b.batch_no, b.expiry_date, s.quantity_base AS q
         FROM stock_batches b JOIN stock_balances s ON s.batch_id = b.id
        WHERE b.product_id IN (SELECT value FROM json_each(?)) AND s.quantity_base > 0`,
      JSON.stringify(productIds),
    );
    for (const r of rows) {
      const list = stock.get(r.product_id) ?? [];
      list.push({
        batchId: r.id,
        batchNo: r.batch_no,
        expiryDate: r.expiry_date,
        quantityBase: r.q,
      });
      stock.set(r.product_id, list);
    }
    const errors: Record<string, string> = {};
    const describe = (l: PreparedLine, availableBase: number) => {
      const whole = Math.floor(availableBase / l.unit.base_units_per_unit);
      const expired = (stock.get(l.product.id) ?? [])
        .filter((b) => isExpired(b.expiryDate, today))
        .reduce((s, b) => s + b.quantityBase, 0);
      const units =
        l.unit.base_units_per_unit === 1
          ? `${availableBase} ${l.product.base_unit_plural}`
          : `${whole} ${l.unit.label}${whole === 1 ? '' : 's'} (${availableBase} ${l.product.base_unit_plural})`;
      return `Only ${units} of ${productName(l.product)} in stock${expired > 0 ? `; ${expired} ${l.product.base_unit_plural} are expired and cannot be sold` : ''}`;
    };

    const take = (l: PreparedLine, batch: BatchStock, quantityBase: number) => {
      batch.quantityBase -= quantityBase;
      l.allocations.push({
        batchId: batch.batchId,
        batchNo: batch.batchNo,
        expiryDate: batch.expiryDate,
        quantityBase,
      });
    };

    for (const l of lines.filter((x) => x.pinnedBatchId)) {
      const batch = stock.get(l.product.id)?.find((b) => b.batchId === l.pinnedBatchId);
      const available = batch?.quantityBase ?? 0;
      if (!batch || available < l.baseQuantity) {
        errors[`lines.${l.lineNo - 1}.quantity`] = batch
          ? `Batch ${batch.batchNo} of ${productName(l.product)} has only ${available} ${l.product.base_unit_plural} left`
          : `The scanned batch of ${productName(l.product)} has no stock left`;
        continue;
      }
      take(l, batch, l.baseQuantity);
    }
    for (const l of lines.filter((x) => !x.pinnedBatchId)) {
      const batches = stock.get(l.product.id) ?? [];
      const fefo = allocateFefo(batches, l.baseQuantity, today);
      if (!fefo.ok) {
        errors[`lines.${l.lineNo - 1}.quantity`] = describe(l, fefo.availableBase);
        continue;
      }
      for (const a of fefo.allocations)
        take(
          l,
          batches.find((b) => b.batchId === a.batchId)!,
          a.quantityBase,
        );
    }
    if (Object.keys(errors).length > 0)
      throw validationError(errors, 'Not enough sellable stock for some items.');
  }

  get(id: string, alreadyCompleted = false): SaleDetail {
    const s = one<SaleRow>(
      this.db,
      `SELECT s.*, u.display_name AS cashier_name FROM sales s JOIN users u ON u.id = s.cashier_id WHERE s.id = ?`,
      id,
    );
    if (!s) throw notFound('Sale');
    const items = all<{
      id: string;
      line_no: number;
      product_id: string;
      brand_name: string;
      strength: string;
      dosage_form: string;
      generic_name: string | null;
      unit_label: string;
      quantity: number;
      base_quantity: number;
      base_unit_plural: string;
      unit_price_paisa: number;
      line_total_paisa: number;
      pinned_batch_id: string | null;
    }>(this.db, 'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY line_no', id);
    const allocations = all<{
      sale_item_id: string;
      batch_no: string;
      expiry_date: string;
      quantity_base: number;
    }>(
      this.db,
      'SELECT sale_item_id, batch_no, expiry_date, quantity_base FROM sale_allocations WHERE sale_id = ? ORDER BY expiry_date, batch_no',
      id,
    );
    const pay = one<{ cash: number; account: number; tendered: number }>(
      this.db,
      `SELECT coalesce(sum(CASE WHEN method = 'cash' THEN amount_paisa END), 0) AS cash,
              coalesce(sum(CASE WHEN method = 'account' THEN amount_paisa END), 0) AS account,
              coalesce(sum(CASE WHEN method = 'cash' THEN tendered_paisa END), 0) AS tendered
         FROM payments WHERE sale_id = ?`,
      id,
    )!;
    const buyer = !this.hasCustomers()
      ? undefined
      : one<{ id: string; name: string }>(
          this.db,
          'SELECT c.id, c.name FROM sale_customers sc JOIN customers c ON c.id = sc.customer_id WHERE sc.sale_id = ?',
          id,
        );
    const codes = all<{ sale_item_id: string; serial: string }>(
      this.db,
      'SELECT sale_item_id, serial FROM sale_item_codes WHERE sale_id = ? ORDER BY serial',
      id,
    );
    const job = one<{
      id: string;
      status: SaleDetail['printJob']['status'];
      attempts: number;
      last_error: string | null;
      reprints: number;
    }>(
      this.db,
      `SELECT id, status, attempts, last_error,
              (SELECT count(*) FROM print_jobs r WHERE r.sale_id = j.sale_id AND r.return_id IS NULL AND r.copy_number > 1) AS reprints
         FROM print_jobs j WHERE sale_id = ? AND return_id IS NULL AND copy_number = 1`,
      id,
    )!;
    const returned = all<{ sale_item_id: string; q: number }>(
      this.db,
      `SELECT ri.sale_item_id, sum(ri.quantity) AS q FROM return_items ri
         JOIN sale_items si ON si.id = ri.sale_item_id WHERE si.sale_id = ? GROUP BY ri.sale_item_id`,
      id,
    );
    const returns = all<{
      id: string;
      return_no: string;
      created_at: string;
      kind: 'refund' | 'inventory_only';
      refund_paisa: number;
    }>(
      this.db,
      'SELECT id, return_no, created_at, kind, refund_paisa FROM returns WHERE sale_id = ? ORDER BY return_seq',
      id,
    );
    return {
      id: s.id,
      receiptNo: s.receipt_no,
      businessDate: s.business_date,
      completedAt: s.completed_at,
      cashierName: s.cashier_name,
      lines: items.map((it) => ({
        lineNo: it.line_no,
        productId: it.product_id,
        productName: productName(it),
        genericName: it.generic_name,
        unitLabel: it.unit_label,
        quantity: it.quantity,
        baseQuantity: it.base_quantity,
        baseUnitPlural: it.base_unit_plural,
        unitPricePaisa: it.unit_price_paisa,
        lineTotalPaisa: it.line_total_paisa,
        pinned: it.pinned_batch_id !== null,
        returnedQuantity: returned.find((r) => r.sale_item_id === it.id)?.q ?? 0,
        allocations: allocations
          .filter((a) => a.sale_item_id === it.id)
          .map((a) => ({
            batchNo: a.batch_no,
            expiryDate: a.expiry_date,
            quantityBase: a.quantity_base,
          })),
        serials: codes.filter((c) => c.sale_item_id === it.id).map((c) => c.serial),
      })),
      subtotalPaisa: s.subtotal_paisa,
      discountPaisa: s.discount_paisa,
      taxPaisa: s.tax_paisa,
      totalPaisa: s.total_paisa,
      paymentMethod: 'cash',
      tenderedPaisa: pay.tendered,
      changePaisa: s.change_paisa,
      cashPaisa: pay.cash,
      onAccountPaisa: pay.account,
      customer: buyer ? { id: buyer.id, name: buyer.name } : null,
      printJob: {
        id: job.id,
        status: job.status,
        attempts: job.attempts,
        lastError: job.last_error,
      },
      reprintCount: job.reprints,
      returns: returns.map((r) => ({
        id: r.id,
        returnNo: r.return_no,
        createdAt: r.created_at,
        kind: r.kind,
        refundPaisa: r.refund_paisa,
      })),
      alreadyCompleted,
    };
  }

  list(input: IpcParsedInput<'listSales'>): SaleList {
    const where: string[] = [];
    const params: string[] = [];
    if (input.query) {
      where.push("s.receipt_no LIKE ? ESCAPE '\\'");
      params.push(likeTerm(input.query));
    }
    if (input.businessDate) {
      where.push('s.business_date = ?');
      params.push(input.businessDate);
    }
    if (input.dateFrom) {
      where.push('s.business_date >= ?');
      params.push(input.dateFrom);
    }
    if (input.dateTo) {
      where.push('s.business_date <= ?');
      params.push(input.dateTo);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const agg = one<{ n: number; t: number | null }>(
      this.db,
      `SELECT count(*) AS n, sum(s.total_paisa) AS t FROM sales s ${clause}`,
      ...params,
    )!;
    const rows = all<{
      id: string;
      receipt_no: string;
      completed_at: string;
      business_date: string;
      cashier_name: string;
      line_count: number;
      total_paisa: number;
      print_status: SaleDetail['printJob']['status'] | null;
    }>(
      this.db,
      `SELECT s.id, s.receipt_no, s.completed_at, s.business_date, u.display_name AS cashier_name, s.line_count, s.total_paisa,
              (SELECT j.status FROM print_jobs j WHERE j.sale_id = s.id AND j.return_id IS NULL AND j.copy_number = 1) AS print_status
         FROM sales s JOIN users u ON u.id = s.cashier_id
         ${clause}
        ORDER BY s.receipt_seq DESC LIMIT ? OFFSET ?`,
      ...params,
      input.limit,
      input.offset,
    );
    return {
      total: agg.n,
      totalPaisa: agg.t ?? 0,
      items: rows.map((r) => ({
        id: r.id,
        receiptNo: r.receipt_no,
        completedAt: r.completed_at,
        businessDate: r.business_date,
        cashierName: r.cashier_name,
        lineCount: r.line_count,
        totalPaisa: r.total_paisa,
        printStatus: r.print_status ?? 'pending',
      })),
    };
  }
}
