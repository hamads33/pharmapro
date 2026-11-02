import { randomUUID } from 'node:crypto';
import type {
  IpcParsedInput,
  QuarantineLot,
  ReturnDetail,
  ReturnList,
  SaleForReturn,
  SessionUser,
} from '@pharmapro/contracts';
import { RETURN_CONDITION_LABELS, RETURN_REASON_LABELS } from '@pharmapro/contracts';
import {
  allocateReturn,
  formatPaisa,
  isExpired,
  karachiToday,
  multiplyPaisa,
  paisa,
} from '@pharmapro/domain';
import type { IsoDate, ReturnReceiptData, SoldAllocation } from '@pharmapro/domain';
import { all, likeTerm, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError, notFound, validationError } from '../errors';
import { writeAudit } from './audit';
import type { AuthService } from './auth';
import { productName } from './catalog';
import type { ClockGuard } from './clock';
import type { ActionContext } from './context';
import { appendMovement, payloadHash } from './ledger';
import { receiptPharmacySnapshot } from './profile';

type CompleteInput = IpcParsedInput<'completeReturn'>;

interface SaleItemRow {
  id: string;
  sale_id: string;
  line_no: number;
  product_id: string;
  unit_id: string;
  brand_name: string;
  strength: string;
  dosage_form: string;
  generic_name: string | null;
  unit_label: string;
  base_units_per_unit: number;
  base_unit_plural: string;
  quantity: number;
  base_quantity: number;
  unit_price_paisa: number;
  line_total_paisa: number;
}

interface SaleRow {
  id: string;
  receipt_no: string;
  business_date: string;
  completed_at: string;
  cashier_name: string;
  discount_paisa: number;
  tax_paisa: number;
  total_paisa: number;
}

const RELEASE_KEY = 'returns_release_enabled';

/** Why returns against a sale cannot be recorded at all (safe default while policy is open). */
function saleBlockedReason(s: Pick<SaleRow, 'discount_paisa' | 'tax_paisa'>): string | null {
  if (s.discount_paisa !== 0 || s.tax_paisa !== 0)
    return 'This sale had a discount or tax. How refunds share a discount or tax is not decided yet (DECISIONS Q-38), so returns against it are blocked.';
  return null;
}

/**
 * Returns and refunds (PRD §3.2 returns, M2B-2). One return = ONE SQLite transaction with the
 * return header, line snapshots copied from the ORIGINAL sale lines, batch provenance attributed
 * to the sale's own allocations, returned serials, a cash refund record (or none for an
 * inventory-only return), quarantine lots (never sellable stock), an immediate disposal if chosen,
 * a pending return-receipt print job, a durable outbox event and audit entries.
 *
 * - Idempotent by the client return id: repeats, retries and crash-then-retry return the original.
 * - Returned quantity can never exceed what was sold (service checks + database triggers).
 * - Refund per line = quantity × the ORIGINAL unit price, in integer paisa (no rounding exists in
 *   M2A sales; sales with a discount or tax are blocked until that policy is decided).
 * - Every return needs an administrator's authorisation (the signed-in admin, or an admin's
 *   credentials entered at the counter). Policy for cashier-only refunds is open (Q-36).
 * - Customer-returned medicine is quarantined. Only an administrator's recorded inspection may
 *   release eligible lots back to sellable stock, and only when the owner has enabled resale.
 */
export class ReturnsService {
  constructor(
    private readonly db: LocalDatabase,
    private readonly clock: ClockGuard,
    private readonly auth: AuthService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Look-up
  // ---------------------------------------------------------------------------------------------

  private sale(saleId: string): SaleRow {
    const s = one<SaleRow>(
      this.db,
      `SELECT s.id, s.receipt_no, s.business_date, s.completed_at, s.discount_paisa, s.tax_paisa, s.total_paisa,
              u.display_name AS cashier_name
         FROM sales s JOIN users u ON u.id = s.cashier_id WHERE s.id = ?`,
      saleId,
    );
    if (!s) throw notFound('Sale');
    return s;
  }

  private soldAllocations(saleItemId: string): SoldAllocation[] {
    return all<{
      id: string;
      batch_id: string;
      batch_no: string;
      expiry_date: string;
      quantity_base: number;
      returned: number;
    }>(
      this.db,
      `SELECT a.id, a.batch_id, a.batch_no, a.expiry_date, a.quantity_base,
              coalesce((SELECT sum(r.quantity_base) FROM return_allocations r WHERE r.sale_allocation_id = a.id), 0) AS returned
         FROM sale_allocations a WHERE a.sale_item_id = ? ORDER BY a.expiry_date, a.batch_no, a.id`,
      saleItemId,
    ).map((a) => ({
      id: a.id,
      batchId: a.batch_id,
      batchNo: a.batch_no,
      expiryDate: a.expiry_date,
      soldBase: a.quantity_base,
      returnedBase: a.returned,
    }));
  }

  private returnedQuantity(saleItemId: string): number {
    return (
      one<{ q: number }>(
        this.db,
        'SELECT coalesce(sum(quantity), 0) AS q FROM return_items WHERE sale_item_id = ?',
        saleItemId,
      )?.q ?? 0
    );
  }

  saleForReturn(saleId: string, now: Date): SaleForReturn {
    const s = this.sale(saleId);
    const items = all<SaleItemRow>(
      this.db,
      'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY line_no',
      saleId,
    );
    const codes = all<{ id: string; sale_item_id: string; serial: string; returned: number }>(
      this.db,
      `SELECT c.id, c.sale_item_id, c.serial,
              EXISTS (SELECT 1 FROM return_item_codes r WHERE r.sale_item_code_id = c.id) AS returned
         FROM sale_item_codes c WHERE c.sale_id = ? ORDER BY c.serial`,
      saleId,
    );
    const previous = all<{
      id: string;
      return_no: string;
      created_at: string;
      kind: 'refund' | 'inventory_only';
      refund_paisa: number;
    }>(
      this.db,
      'SELECT id, return_no, created_at, kind, refund_paisa FROM returns WHERE sale_id = ? ORDER BY return_seq',
      saleId,
    );
    const ageMs = now.getTime() - Date.parse(s.completed_at);
    return {
      saleId: s.id,
      receiptNo: s.receipt_no,
      completedAt: s.completed_at,
      businessDate: s.business_date,
      cashierName: s.cashier_name,
      totalPaisa: s.total_paisa,
      refundedPaisa: previous.reduce((sum, r) => sum + r.refund_paisa, 0),
      ageDays: Math.max(0, Math.floor(ageMs / 86_400_000)),
      lines: items.map((it) => {
        const returned = this.returnedQuantity(it.id);
        return {
          saleItemId: it.id,
          lineNo: it.line_no,
          productName: productName(it),
          unitLabel: it.unit_label,
          baseUnitsPerUnit: it.base_units_per_unit,
          baseUnitPlural: it.base_unit_plural,
          unitPricePaisa: it.unit_price_paisa,
          soldQuantity: it.quantity,
          returnedQuantity: returned,
          returnableQuantity: it.quantity - returned,
          batches: this.soldAllocations(it.id).map((a) => ({
            batchNo: a.batchNo,
            expiryDate: a.expiryDate,
            soldBase: a.soldBase,
            returnedBase: a.returnedBase,
          })),
          serials: codes
            .filter((c) => c.sale_item_id === it.id)
            .map((c) => ({ codeId: c.id, serial: c.serial, returned: c.returned === 1 })),
        };
      }),
      previousReturns: previous.map((r) => ({
        id: r.id,
        returnNo: r.return_no,
        createdAt: r.created_at,
        kind: r.kind,
        refundPaisa: r.refund_paisa,
      })),
      blockedReason: saleBlockedReason(s),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Completing a return
  // ---------------------------------------------------------------------------------------------

  private static hashOf(input: CompleteInput): string {
    // Credentials are never part of the stored hash; who authorised is recorded separately.
    return payloadHash({
      ...input,
      returnId: undefined,
      confirmed: undefined,
      authorization:
        input.authorization.mode === 'self'
          ? 'self'
          : { mode: 'administrator', username: input.authorization.username.toLowerCase() },
    });
  }

  private replay(input: CompleteInput, hash: string): ReturnDetail | null {
    const prior = one<{ payload_hash: string }>(
      this.db,
      'SELECT payload_hash FROM returns WHERE id = ?',
      input.returnId,
    );
    if (!prior) return null;
    if (prior.payload_hash !== hash)
      throw new AppError(
        'CONFLICT',
        'This return was already saved with different details. Start a new return.',
      );
    return this.get(input.returnId, true);
  }

  /** `place` (M6B): counter and shift attribution, inside the return transaction. */
  async complete(
    ctx: ActionContext,
    input: CompleteInput,
    place?: (returnId: string) => void,
  ): Promise<ReturnDetail> {
    const hash = ReturnsService.hashOf(input);
    // A repeated request (double click, retry after a crash) returns the saved return as is.
    const earlier = this.replay(input, hash);
    if (earlier) return earlier;

    // Every return needs an administrator: the signed-in admin, or one at the counter.
    let authorizer: SessionUser;
    if (input.authorization.mode === 'self') {
      if (ctx.actor.role !== 'admin')
        throw new AppError(
          'FORBIDDEN',
          'An administrator must authorise this return. Ask an administrator to enter their username and password.',
          { authorization: 'Administrator authorisation is required' },
        );
      authorizer = ctx.actor;
    } else {
      authorizer = await this.auth.verifyAdministrator(
        input.authorization.username,
        input.authorization.password,
      );
    }

    this.clock.assertTrusted(ctx.now);
    const today = karachiToday(ctx.now);

    const outcome = transaction(this.db, () => {
      const again = this.replay(input, hash);
      if (again) return 'replayed' as const;

      const sale = this.sale(input.saleId);
      const blocked = saleBlockedReason(sale);
      if (blocked) throw new AppError('BLOCKED', blocked);

      const errors: Record<string, string> = {};
      const seen = new Set<string>();
      type Prepared = {
        item: SaleItemRow;
        quantity: number;
        baseQuantity: number;
        refund: number;
        line: CompleteInput['lines'][number];
        parts: Array<{
          allocationId: string;
          batchId: string;
          batchNo: string;
          expiryDate: string;
          quantityBase: number;
        }>;
        codes: Array<{ id: string; gtin: string; serial: string }>;
        serialized: boolean;
      };
      const prepared: Prepared[] = [];

      input.lines.forEach((line, i) => {
        const key = `lines.${i}`;
        if (seen.has(line.saleItemId)) {
          errors[`${key}.saleItemId`] = 'This item is listed twice';
          return;
        }
        seen.add(line.saleItemId);
        const item = one<SaleItemRow>(
          this.db,
          'SELECT * FROM sale_items WHERE id = ? AND sale_id = ?',
          line.saleItemId,
          input.saleId,
        );
        if (!item) {
          errors[`${key}.saleItemId`] = 'This item is not on the original receipt';
          return;
        }
        const name = productName(item);
        const returned = this.returnedQuantity(item.id);
        const remaining = item.quantity - returned;
        if (line.quantity > remaining) {
          errors[`${key}.quantity`] =
            remaining === 0
              ? `${name} (${item.unit_label}) was already fully returned`
              : `Only ${remaining} ${item.unit_label} of ${name} can still be returned (${item.quantity} sold, ${returned} already returned)`;
          return;
        }
        const soldCodes = all<{ id: string; gtin: string; serial: string; returned: number }>(
          this.db,
          `SELECT c.id, c.gtin, c.serial,
                  EXISTS (SELECT 1 FROM return_item_codes r WHERE r.sale_item_code_id = c.id) AS returned
             FROM sale_item_codes c WHERE c.sale_item_id = ?`,
          item.id,
        );
        const serialized = soldCodes.length > 0;
        const codes: Prepared['codes'] = [];
        if (serialized) {
          if (line.serialCodeIds.length !== line.quantity) {
            errors[`${key}.serialCodeIds`] =
              `Choose exactly which ${line.quantity} serialized pack${line.quantity === 1 ? '' : 's'} came back`;
            return;
          }
          for (const codeId of new Set(line.serialCodeIds)) {
            const c = soldCodes.find((x) => x.id === codeId);
            if (!c) errors[`${key}.serialCodeIds`] = 'A selected pack was not sold on this line';
            else if (c.returned === 1)
              errors[`${key}.serialCodeIds`] = `Pack ${c.serial} was already returned`;
            else codes.push({ id: c.id, gtin: c.gtin, serial: c.serial });
          }
          if (new Set(line.serialCodeIds).size !== line.serialCodeIds.length)
            errors[`${key}.serialCodeIds`] = 'A pack was selected twice';
          if (errors[`${key}.serialCodeIds`]) return;
        } else if (line.serialCodeIds.length > 0) {
          errors[`${key}.serialCodeIds`] = 'This line has no serialized packs';
          return;
        }
        const baseQuantity = line.quantity * item.base_units_per_unit;
        const alloc = allocateReturn(this.soldAllocations(item.id), baseQuantity);
        if (!alloc.ok) {
          errors[`${key}.quantity`] =
            `Only ${alloc.availableBase} ${item.base_unit_plural} of ${name} remain returnable`;
          return;
        }
        prepared.push({
          item,
          quantity: line.quantity,
          baseQuantity,
          refund:
            input.kind === 'refund'
              ? multiplyPaisa(paisa(item.unit_price_paisa), line.quantity)
              : 0,
          line,
          parts: alloc.parts,
          codes,
          serialized,
        });
      });
      if (Object.keys(errors).length > 0)
        throw validationError(errors, 'Some items cannot be returned as entered.');

      const refund = prepared.reduce((s, p) => s + p.refund, 0);
      if (refund !== input.expectedRefundPaisa)
        throw new AppError(
          'CONFLICT',
          `The refund is ${formatPaisa(paisa(refund))}, not ${formatPaisa(paisa(input.expectedRefundPaisa))}. Review the return and try again.`,
        );

      const seq = one<{ value: number }>(
        this.db,
        "UPDATE sequences SET value = value + 1 WHERE name = 'return' RETURNING value",
      )!.value;
      const prefix =
        one<{ value: string }>(this.db, "SELECT value FROM app_meta WHERE key = 'receipt_prefix'")
          ?.value ?? 'PP';
      const returnNo = `${prefix}-R${String(seq).padStart(6, '0')}`;
      const at = ctx.now.toISOString();

      run(
        this.db,
        `INSERT INTO returns (id, return_seq, return_no, sale_id, business_date, kind, reason_code, reason_note,
                              line_count, refund_paisa, recorded_by, authorized_by, payload_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.returnId,
        seq,
        returnNo,
        input.saleId,
        today,
        input.kind,
        input.reason,
        input.reasonNote,
        prepared.length,
        refund,
        ctx.actor.id,
        authorizer.id,
        hash,
        at,
      );

      prepared.forEach((p, i) => {
        const itemId = randomUUID();
        run(
          this.db,
          `INSERT INTO return_items (id, return_id, line_no, sale_item_id, product_id, unit_id, brand_name, strength,
             dosage_form, unit_label, base_units_per_unit, base_unit_plural, unit_price_paisa, quantity, base_quantity,
             refund_paisa, condition, stock_action)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          itemId,
          input.returnId,
          i + 1,
          p.item.id,
          p.item.product_id,
          p.item.unit_id,
          p.item.brand_name,
          p.item.strength,
          p.item.dosage_form,
          p.item.unit_label,
          p.item.base_units_per_unit,
          p.item.base_unit_plural,
          p.item.unit_price_paisa,
          p.quantity,
          p.baseQuantity,
          p.refund,
          p.line.condition,
          p.line.stockAction,
        );
        for (const part of p.parts) {
          const allocationId = randomUUID();
          run(
            this.db,
            `INSERT INTO return_allocations (id, return_id, return_item_id, sale_allocation_id, product_id, batch_id,
               batch_no, expiry_date, quantity_base)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            allocationId,
            input.returnId,
            itemId,
            part.allocationId,
            p.item.product_id,
            part.batchId,
            part.batchNo,
            part.expiryDate,
            part.quantityBase,
          );
          // Never sellable stock: a quarantine lot outside stock_balances.
          const lotId = randomUUID();
          run(
            this.db,
            `INSERT INTO quarantine_lots (id, return_id, return_allocation_id, product_id, batch_id, quantity_base,
               condition, serialized, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            lotId,
            input.returnId,
            allocationId,
            p.item.product_id,
            part.batchId,
            part.quantityBase,
            p.line.condition,
            p.serialized,
            at,
          );
          if (p.line.stockAction === 'dispose')
            run(
              this.db,
              `INSERT INTO quarantine_dispositions (id, lot_id, decision, quantity_base, inspection, note, decided_by, decided_at)
               VALUES (?, ?, 'dispose', ?, NULL, ?, ?, ?)`,
              randomUUID(),
              lotId,
              part.quantityBase,
              `Disposed when returned (${RETURN_CONDITION_LABELS[p.line.condition].toLowerCase()})`,
              authorizer.id,
              at,
            );
        }
        for (const c of p.codes)
          run(
            this.db,
            `INSERT INTO return_item_codes (id, return_id, return_item_id, sale_item_code_id, gtin, serial)
             VALUES (?, ?, ?, ?, ?, ?)`,
            randomUUID(),
            input.returnId,
            itemId,
            c.id,
            c.gtin,
            c.serial,
          );
      });

      // A sale that was partly on account (khata): the refund is credited to that customer's
      // account instead of paying cash out of the drawer.
      const khata =
        input.kind === 'refund' &&
        one(this.db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sale_customers'")
          ? one<{ customer_id: string }>(
              this.db,
              `SELECT sc.customer_id FROM sale_customers sc
                WHERE sc.sale_id = ? AND EXISTS (SELECT 1 FROM payments p WHERE p.sale_id = sc.sale_id AND p.method = 'account')`,
              sale.id,
            )
          : undefined;
      if (input.kind === 'refund')
        run(
          this.db,
          `INSERT INTO refunds (id, return_id, method, amount_paisa, paid_at, paid_by, authorized_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          randomUUID(),
          input.returnId,
          khata ? 'account' : 'cash',
          refund,
          at,
          ctx.actor.id,
          authorizer.id,
        );
      if (khata && refund > 0)
        run(
          this.db,
          `INSERT INTO customer_ledger (id, customer_id, kind, amount_paisa, return_id, created_at, created_by)
           VALUES (?, ?, 'return', ?, ?, ?, ?)`,
          randomUUID(),
          khata.customer_id,
          -refund,
          input.returnId,
          at,
          ctx.actor.id,
        );

      const receipt: Omit<ReturnReceiptData, 'copy'> = {
        returnNumber: returnNo,
        issuedAtUtc: at,
        originalReceiptNumber: sale.receipt_no,
        originalIssuedAtUtc: sale.completed_at,
        kind: input.kind,
        reason: `${RETURN_REASON_LABELS[input.reason]} — ${input.reasonNote}`,
        recordedBy: ctx.actor.displayName,
        authorizedBy: authorizer.displayName,
        items: prepared.map((p) => ({
          description: productName(p.item),
          unitLabel: p.item.unit_label,
          quantity: p.quantity,
          unitPricePaisa: p.item.unit_price_paisa,
          refundPaisa: p.refund,
        })),
        refundPaisa: refund,
        pharmacy: receiptPharmacySnapshot(this.db),
      };
      run(
        this.db,
        `INSERT INTO print_jobs (id, kind, sale_id, return_id, copy_number, status, attempts, payload, created_at, updated_at)
         VALUES (?, 'return_receipt', ?, ?, 1, 'pending', 0, ?, ?, ?)`,
        randomUUID(),
        input.saleId,
        input.returnId,
        JSON.stringify(receipt),
        at,
        at,
      );

      run(
        this.db,
        `INSERT INTO outbox_events (event_id, event_type, aggregate_type, aggregate_id, payload, created_at)
         VALUES (?, 'return.completed', 'return', ?, ?, ?)`,
        randomUUID(),
        input.returnId,
        JSON.stringify({
          schemaVersion: 1,
          returnId: input.returnId,
          returnNo,
          saleId: input.saleId,
          originalReceiptNo: sale.receipt_no,
          businessDate: today,
          createdAt: at,
          kind: input.kind,
          reason: input.reason,
          recordedBy: ctx.actor.id,
          authorizedBy: authorizer.id,
          refund:
            input.kind === 'refund'
              ? { method: khata ? 'account' : 'cash', amountPaisa: refund }
              : null,
          lines: prepared.map((p) => ({
            saleItemId: p.item.id,
            productId: p.item.product_id,
            unitId: p.item.unit_id,
            quantity: p.quantity,
            baseQuantity: p.baseQuantity,
            unitPricePaisa: p.item.unit_price_paisa,
            refundPaisa: p.refund,
            condition: p.line.condition,
            stockAction: p.line.stockAction,
            batches: p.parts.map((a) => ({
              batchId: a.batchId,
              batchNo: a.batchNo,
              quantityBase: a.quantityBase,
            })),
            serials: p.codes.map((c) => ({ gtin: c.gtin, serial: c.serial })),
          })),
        }),
        at,
      );

      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: input.kind === 'refund' ? 'return.refund' : 'return.inventory_only',
        entityType: 'sale',
        entityId: input.saleId,
        summary: `Return ${returnNo} against receipt ${sale.receipt_no}: ${prepared.length} line${prepared.length === 1 ? '' : 's'}, ${input.kind === 'refund' ? `${formatPaisa(paisa(refund))} ${khata ? 'credited to the customer account' : 'cash refunded'}` : 'no refund'} — ${RETURN_REASON_LABELS[input.reason]}: ${input.reasonNote}`,
        details: {
          returnId: input.returnId,
          returnNo,
          saleId: input.saleId,
          receiptNo: sale.receipt_no,
          reason: input.reason,
          reasonNote: input.reasonNote,
          refundPaisa: refund,
          authorizedBy: authorizer.id,
          authorizedByName: authorizer.displayName,
        },
        at: ctx.now,
      });
      if (authorizer.id !== ctx.actor.id)
        writeAudit(this.db, {
          userId: authorizer.id,
          action: 'return.authorize',
          entityType: 'sale',
          entityId: input.saleId,
          summary: `Authorised return ${returnNo} (receipt ${sale.receipt_no}) recorded by ${ctx.actor.displayName}`,
          details: { returnId: input.returnId, recordedBy: ctx.actor.id },
          at: ctx.now,
        });
      place?.(input.returnId);
      return 'created' as const;
    });
    return this.get(input.returnId, outcome === 'replayed');
  }

  // ---------------------------------------------------------------------------------------------
  // Reading returns
  // ---------------------------------------------------------------------------------------------

  get(id: string, alreadyCompleted = false): ReturnDetail {
    const r = one<{
      id: string;
      return_no: string;
      sale_id: string;
      receipt_no: string;
      created_at: string;
      business_date: string;
      kind: 'refund' | 'inventory_only';
      reason_code: ReturnDetail['reason'];
      reason_note: string;
      recorded_by_name: string;
      authorized_by_name: string;
      refund_paisa: number;
    }>(
      this.db,
      `SELECT r.*, s.receipt_no, ru.display_name AS recorded_by_name, au.display_name AS authorized_by_name
         FROM returns r JOIN sales s ON s.id = r.sale_id
         JOIN users ru ON ru.id = r.recorded_by JOIN users au ON au.id = r.authorized_by
        WHERE r.id = ?`,
      id,
    );
    if (!r) throw notFound('Return');
    const items = all<{
      id: string;
      line_no: number;
      brand_name: string;
      strength: string;
      dosage_form: string;
      unit_label: string;
      quantity: number;
      base_quantity: number;
      base_unit_plural: string;
      unit_price_paisa: number;
      refund_paisa: number;
      condition: ReturnDetail['lines'][number]['condition'];
      stock_action: 'quarantine' | 'dispose';
    }>(this.db, 'SELECT * FROM return_items WHERE return_id = ? ORDER BY line_no', id);
    const allocations = all<{
      return_item_id: string;
      batch_no: string;
      expiry_date: string;
      quantity_base: number;
    }>(
      this.db,
      'SELECT return_item_id, batch_no, expiry_date, quantity_base FROM return_allocations WHERE return_id = ? ORDER BY expiry_date, batch_no',
      id,
    );
    const codes = all<{ return_item_id: string; serial: string }>(
      this.db,
      'SELECT return_item_id, serial FROM return_item_codes WHERE return_id = ? ORDER BY serial',
      id,
    );
    const job = one<{ id: string; status: ReturnDetail['printJob']['status'] }>(
      this.db,
      'SELECT id, status FROM print_jobs WHERE return_id = ? AND copy_number = 1',
      id,
    )!;
    return {
      id: r.id,
      returnNo: r.return_no,
      saleId: r.sale_id,
      originalReceiptNo: r.receipt_no,
      createdAt: r.created_at,
      businessDate: r.business_date,
      kind: r.kind,
      reason: r.reason_code,
      reasonNote: r.reason_note,
      recordedByName: r.recorded_by_name,
      authorizedByName: r.authorized_by_name,
      refundPaisa: r.refund_paisa,
      lines: items.map((it) => ({
        lineNo: it.line_no,
        productName: productName(it),
        unitLabel: it.unit_label,
        quantity: it.quantity,
        baseQuantity: it.base_quantity,
        baseUnitPlural: it.base_unit_plural,
        unitPricePaisa: it.unit_price_paisa,
        refundPaisa: it.refund_paisa,
        condition: it.condition,
        stockAction: it.stock_action,
        batches: allocations
          .filter((a) => a.return_item_id === it.id)
          .map((a) => ({
            batchNo: a.batch_no,
            expiryDate: a.expiry_date,
            quantityBase: a.quantity_base,
          })),
        serials: codes.filter((c) => c.return_item_id === it.id).map((c) => c.serial),
      })),
      printJob: job,
      alreadyCompleted,
    };
  }

  list(input: IpcParsedInput<'listReturns'>): ReturnList {
    const where = input.query
      ? "WHERE (r.return_no LIKE ? ESCAPE '\\' OR s.receipt_no LIKE ? ESCAPE '\\')"
      : '';
    const params = input.query ? [likeTerm(input.query), likeTerm(input.query)] : [];
    const agg = one<{ n: number; t: number | null }>(
      this.db,
      `SELECT count(*) AS n, sum(r.refund_paisa) AS t FROM returns r JOIN sales s ON s.id = r.sale_id ${where}`,
      ...params,
    )!;
    const rows = all<{
      id: string;
      return_no: string;
      receipt_no: string;
      created_at: string;
      kind: 'refund' | 'inventory_only';
      reason_code: ReturnDetail['reason'];
      line_count: number;
      refund_paisa: number;
      recorded_by_name: string;
      authorized_by_name: string;
    }>(
      this.db,
      `SELECT r.id, r.return_no, s.receipt_no, r.created_at, r.kind, r.reason_code, r.line_count, r.refund_paisa,
              ru.display_name AS recorded_by_name, au.display_name AS authorized_by_name
         FROM returns r JOIN sales s ON s.id = r.sale_id
         JOIN users ru ON ru.id = r.recorded_by JOIN users au ON au.id = r.authorized_by
         ${where} ORDER BY r.return_seq DESC LIMIT ?`,
      ...params,
      input.limit,
    );
    return {
      total: agg.n,
      refundedPaisa: agg.t ?? 0,
      items: rows.map((r) => ({
        id: r.id,
        returnNo: r.return_no,
        originalReceiptNo: r.receipt_no,
        createdAt: r.created_at,
        kind: r.kind,
        reason: r.reason_code,
        lineCount: r.line_count,
        refundPaisa: r.refund_paisa,
        recordedByName: r.recorded_by_name,
        authorizedByName: r.authorized_by_name,
      })),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Quarantine and dispositions
  // ---------------------------------------------------------------------------------------------

  policy(): { releaseEnabled: boolean; updatedAt: string | null } {
    const r = one<{ value: string; updated_at: string }>(
      this.db,
      'SELECT value, updated_at FROM app_meta WHERE key = ?',
      RELEASE_KEY,
    );
    return { releaseEnabled: r?.value === '1', updatedAt: r?.updated_at ?? null };
  }

  savePolicy(ctx: ActionContext, input: IpcParsedInput<'saveReturnsPolicy'>) {
    if (input.releaseEnabled && !input.ownerApproved)
      throw validationError(
        { ownerApproved: 'Confirm that the pharmacy owner approved reselling inspected returns' },
        'Owner approval is required to allow releasing returns to sellable stock.',
      );
    transaction(this.db, () => {
      run(
        this.db,
        `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        RELEASE_KEY,
        input.releaseEnabled ? '1' : '0',
        ctx.now.toISOString(),
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'returns.policy',
        entityType: 'returns_policy',
        summary: input.releaseEnabled
          ? 'Allowed releasing inspected returns to sellable stock (owner approval confirmed)'
          : 'Switched off releasing returns to sellable stock',
        details: input,
        at: ctx.now,
      });
    });
    return this.policy();
  }

  private lotBlockers(
    lot: {
      condition: string;
      serialized: number;
      expiry_date: string;
      product_active: number;
    },
    today: IsoDate,
  ): string[] {
    const b: string[] = [];
    if (!this.policy().releaseEnabled)
      b.push(
        'Releasing returns to sellable stock is switched off until the owner approves (Returns › Returned stock)',
      );
    if (lot.serialized === 1)
      b.push(
        'Serialized (2D) packs are never released back to sale (traceability policy pending, D-03)',
      );
    if (lot.condition !== 'sealed_intact')
      b.push(
        `Recorded as "${RETURN_CONDITION_LABELS[lot.condition as keyof typeof RETURN_CONDITION_LABELS] ?? lot.condition}" when returned`,
      );
    if (isExpired(lot.expiry_date, today)) b.push('The batch has expired');
    if (lot.product_active !== 1) b.push('The product is disabled');
    return b;
  }

  quarantine(input: IpcParsedInput<'listQuarantine'>, now: Date) {
    const today = karachiToday(now);
    const lots = all<{
      id: string;
      return_id: string;
      return_no: string;
      brand_name: string;
      strength: string;
      dosage_form: string;
      base_unit_plural: string;
      batch_no: string;
      expiry_date: string;
      quantity_base: number;
      disposed: number;
      condition: QuarantineLot['condition'];
      serialized: number;
      created_at: string;
      product_active: number;
    }>(
      this.db,
      `SELECT l.id, l.return_id, r.return_no, p.brand_name, p.strength, p.dosage_form, p.base_unit_plural,
              b.batch_no, b.expiry_date, l.quantity_base, l.condition, l.serialized, l.created_at,
              p.is_active AS product_active,
              coalesce((SELECT sum(d.quantity_base) FROM quarantine_dispositions d WHERE d.lot_id = l.id), 0) AS disposed
         FROM quarantine_lots l JOIN returns r ON r.id = l.return_id
         JOIN products p ON p.id = l.product_id JOIN stock_batches b ON b.id = l.batch_id
        ORDER BY l.created_at DESC, b.batch_no LIMIT ?`,
      input.limit * 4,
    );
    const items: QuarantineLot[] = lots
      .filter((l) => input.filter === 'all' || l.quantity_base - l.disposed > 0)
      .slice(0, input.limit)
      .map((l) => ({
        id: l.id,
        returnId: l.return_id,
        returnNo: l.return_no,
        productName: productName(l),
        baseUnitPlural: l.base_unit_plural,
        batchNo: l.batch_no,
        expiryDate: l.expiry_date,
        quantityBase: l.quantity_base,
        remainingBase: l.quantity_base - l.disposed,
        condition: l.condition,
        serialized: l.serialized === 1,
        createdAt: l.created_at,
        dispositions: all<{
          decision: QuarantineLot['dispositions'][number]['decision'];
          quantity_base: number;
          note: string;
          decided_by_name: string;
          decided_at: string;
        }>(
          this.db,
          `SELECT d.decision, d.quantity_base, d.note, u.display_name AS decided_by_name, d.decided_at
             FROM quarantine_dispositions d JOIN users u ON u.id = d.decided_by WHERE d.lot_id = ? ORDER BY d.decided_at`,
          l.id,
        ).map((d) => ({
          decision: d.decision,
          quantityBase: d.quantity_base,
          note: d.note,
          decidedByName: d.decided_by_name,
          decidedAt: d.decided_at,
        })),
        releaseBlockers: l.quantity_base - l.disposed > 0 ? this.lotBlockers(l, today) : [],
      }));
    return { items, releaseEnabled: this.policy().releaseEnabled };
  }

  /** An administrator decides what happens to quarantined returned stock (audited). */
  disposition(ctx: ActionContext, input: IpcParsedInput<'recordDisposition'>) {
    const existing = one<{ lot_id: string; decision: string; quantity_base: number }>(
      this.db,
      'SELECT lot_id, decision, quantity_base FROM quarantine_dispositions WHERE id = ?',
      input.requestId,
    );
    if (existing) {
      if (
        existing.lot_id !== input.lotId ||
        existing.decision !== input.decision ||
        existing.quantity_base !== input.quantityBase
      )
        throw new AppError(
          'CONFLICT',
          'This decision was already recorded with different details.',
        );
      return this.quarantine({ filter: 'open', limit: 200 }, ctx.now);
    }
    if (input.decision === 'release_to_stock') this.clock.assertTrusted(ctx.now);
    const today = karachiToday(ctx.now);
    transaction(this.db, () => {
      const lot = one<{
        id: string;
        return_id: string;
        return_no: string;
        product_id: string;
        batch_id: string;
        batch_no: string;
        expiry_date: string;
        quantity_base: number;
        condition: string;
        serialized: number;
        product_active: number;
        disposed: number;
        brand_name: string;
        strength: string;
        dosage_form: string;
        base_unit_plural: string;
      }>(
        this.db,
        `SELECT l.*, r.return_no, b.batch_no, b.expiry_date, p.is_active AS product_active, p.brand_name, p.strength,
                p.dosage_form, p.base_unit_plural,
                coalesce((SELECT sum(d.quantity_base) FROM quarantine_dispositions d WHERE d.lot_id = l.id), 0) AS disposed
           FROM quarantine_lots l JOIN returns r ON r.id = l.return_id JOIN stock_batches b ON b.id = l.batch_id
           JOIN products p ON p.id = l.product_id WHERE l.id = ?`,
        input.lotId,
      );
      if (!lot) throw notFound('Returned stock');
      const remaining = lot.quantity_base - lot.disposed;
      if (input.quantityBase > remaining)
        throw validationError({
          quantityBase:
            remaining === 0
              ? 'Nothing of this return is left in quarantine'
              : `Only ${remaining} ${lot.base_unit_plural} remain in quarantine`,
        });
      let movementId: number | null = null;
      if (input.decision === 'release_to_stock') {
        const blockers = this.lotBlockers(lot, today);
        if (!this.policy().releaseEnabled) throw new AppError('BLOCKED', blockers[0]!);
        if (blockers.length > 0)
          throw new AppError(
            'CONFLICT',
            `This returned stock cannot be released: ${blockers.join('; ')}.`,
          );
        const i = input.inspection;
        if (
          !i ||
          !i.packagingSealedUndamaged ||
          !i.batchAndExpiryMatchPack ||
          !i.storageConditionsAcceptable ||
          !i.notRecalledOrQuarantinedBySupplier
        )
          throw validationError(
            { inspection: 'Every inspection check must be confirmed before release' },
            'Inspection incomplete: nothing was released.',
          );
        const baseUnit = one<{ id: string }>(
          this.db,
          'SELECT id FROM product_units WHERE product_id = ? AND base_units_per_unit = 1',
          lot.product_id,
        )!;
        movementId = appendMovement(this.db, {
          productId: lot.product_id,
          batchId: lot.batch_id,
          kind: 'return_release',
          quantityBase: input.quantityBase,
          sourceId: input.requestId,
          unitId: baseUnit.id,
          unitQuantity: input.quantityBase,
          reason: `Released after inspection from return ${lot.return_no}`,
          userId: ctx.actor.id,
          at: ctx.now,
        }).movementId;
      }
      run(
        this.db,
        `INSERT INTO quarantine_dispositions (id, lot_id, decision, quantity_base, inspection, note, decided_by, decided_at, movement_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.requestId,
        lot.id,
        input.decision,
        input.quantityBase,
        input.decision === 'release_to_stock' ? JSON.stringify(input.inspection) : null,
        input.note,
        ctx.actor.id,
        ctx.now.toISOString(),
        movementId,
      );
      const label = {
        release_to_stock: 'released to sellable stock after inspection',
        dispose: 'disposed',
        return_to_supplier: 'set aside to return to the supplier',
      }[input.decision];
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: `quarantine.${input.decision}`,
        entityType: 'return',
        entityId: lot.return_id,
        summary: `${input.quantityBase} ${lot.base_unit_plural} of ${productName(lot)} batch ${lot.batch_no} from return ${lot.return_no} ${label}: ${input.note}`,
        details: {
          lotId: lot.id,
          quantityBase: input.quantityBase,
          inspection: input.inspection,
          movementId,
        },
        at: ctx.now,
      });
    });
    return this.quarantine({ filter: 'open', limit: 200 }, ctx.now);
  }

  // ---------------------------------------------------------------------------------------------
  // Reconciliation (Settings › Diagnostics › Check stock ledger)
  // ---------------------------------------------------------------------------------------------

  reconcile(): string[] {
    const problems: string[] = [];
    const q = <T>(sql: string) => all<T>(this.db, sql);
    for (const r of q<{ receipt_no: string; line_no: number }>(
      `SELECT s.receipt_no, i.line_no FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE (SELECT coalesce(sum(base_quantity), 0) FROM return_items r WHERE r.sale_item_id = i.id) > i.base_quantity`,
    ))
      problems.push(`Receipt ${r.receipt_no} line ${r.line_no}: more returned than sold`);
    for (const r of q<{ id: string }>(
      `SELECT a.id FROM sale_allocations a
        WHERE (SELECT coalesce(sum(quantity_base), 0) FROM return_allocations r WHERE r.sale_allocation_id = a.id) > a.quantity_base`,
    ))
      problems.push(`Sold batch allocation ${r.id}: more returned than sold`);
    for (const r of q<{ return_no: string }>(
      `SELECT r.return_no FROM returns r
        WHERE r.refund_paisa <> (SELECT coalesce(sum(refund_paisa), 0) FROM return_items i WHERE i.return_id = r.id)
           OR (r.kind = 'refund') <> EXISTS (SELECT 1 FROM refunds f WHERE f.return_id = r.id)
           OR (r.kind = 'refund' AND r.refund_paisa <> (SELECT amount_paisa FROM refunds f WHERE f.return_id = r.id))`,
    ))
      problems.push(`Return ${r.return_no}: refund does not match its lines or payment record`);
    for (const r of q<{ return_no: string }>(
      `SELECT r.return_no FROM return_items i JOIN returns r ON r.id = i.return_id
        WHERE i.base_quantity <> (SELECT coalesce(sum(quantity_base), 0) FROM return_allocations a WHERE a.return_item_id = i.id)`,
    ))
      problems.push(
        `Return ${r.return_no}: batch provenance does not add up to the returned quantity`,
      );
    for (const r of q<{ id: string }>(
      `SELECT l.id FROM quarantine_lots l JOIN return_allocations a ON a.id = l.return_allocation_id
        WHERE l.quantity_base <> a.quantity_base
           OR (SELECT coalesce(sum(quantity_base), 0) FROM quarantine_dispositions d WHERE d.lot_id = l.id) > l.quantity_base`,
    ))
      problems.push(`Quarantine lot ${r.id}: quantities do not reconcile`);
    for (const r of q<{ id: string }>(
      `SELECT d.id FROM quarantine_dispositions d LEFT JOIN stock_movements m ON m.id = d.movement_id
        WHERE d.decision = 'release_to_stock' AND (m.id IS NULL OR m.kind <> 'return_release' OR m.quantity_base <> d.quantity_base)`,
    ))
      problems.push(`Release ${r.id}: stock movement missing or different`);
    for (const r of q<{ id: number }>(
      `SELECT m.id FROM stock_movements m WHERE m.kind = 'return_release'
          AND NOT EXISTS (SELECT 1 FROM quarantine_dispositions d WHERE d.movement_id = m.id)`,
    ))
      problems.push(`Stock movement ${r.id}: release without a recorded inspection`);
    return problems;
  }
}
