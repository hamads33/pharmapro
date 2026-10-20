import { randomUUID } from 'node:crypto';
import type { IpcParsedInput, PurchaseDetail, PurchaseListItem } from '@pharmapro/contracts';
import {
  formatExpiry,
  formatPaisa,
  isExpired,
  multiplyPaisa,
  paisa,
  toBaseUnits,
} from '@pharmapro/domain';
import type { IsoDate } from '@pharmapro/domain';
import { all, likeTerm, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError, notFound, validationError } from '../errors';
import { writeAudit } from './audit';
import type { ProductRow, UnitRow } from './catalog';
import { asSellingUnit, productName } from './catalog';
import type { ActionContext } from './context';
import { appendMovement, findOrCreateBatch, payloadHash } from './ledger';

type PostInput = IpcParsedInput<'postPurchase'>;

export class PurchasingService {
  constructor(
    private readonly db: LocalDatabase,
    private readonly today: () => IsoDate,
  ) {}

  get(id: string, alreadyPosted = false): PurchaseDetail {
    const p = one<{
      id: string;
      supplier_id: string;
      supplier_name: string;
      supplier_invoice_no: string;
      invoice_date: string;
      notes: string | null;
      total_cost_paisa: number;
      posted_at: string;
      posted_by_name: string;
    }>(
      this.db,
      `SELECT p.*, s.name AS supplier_name, u.display_name AS posted_by_name
         FROM purchases p JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.posted_by
        WHERE p.id = ?`,
      id,
    );
    if (!p) throw notFound('Purchase');
    const lines = all<{
      line_no: number;
      product_id: string;
      brand_name: string;
      strength: string;
      dosage_form: string;
      unit_label: string;
      quantity: number;
      base_quantity: number;
      base_unit_plural: string;
      unit_cost_paisa: number;
      line_cost_paisa: number;
      batch_no: string;
      expiry_date: string;
    }>(
      this.db,
      `SELECT i.*, pr.brand_name, pr.strength, pr.dosage_form, pr.base_unit_plural, u.label AS unit_label, b.batch_no, b.expiry_date
         FROM purchase_items i
         JOIN products pr ON pr.id = i.product_id
         JOIN product_units u ON u.id = i.unit_id
         JOIN stock_batches b ON b.id = i.batch_id
        WHERE i.purchase_id = ? ORDER BY i.line_no`,
      id,
    );
    return {
      id: p.id,
      supplierId: p.supplier_id,
      supplierName: p.supplier_name,
      supplierInvoiceNo: p.supplier_invoice_no,
      invoiceDate: p.invoice_date,
      notes: p.notes,
      totalCostPaisa: p.total_cost_paisa,
      postedAt: p.posted_at,
      postedByName: p.posted_by_name,
      alreadyPosted,
      lines: lines.map((l) => ({
        lineNo: l.line_no,
        productId: l.product_id,
        productName: productName(l),
        unitLabel: l.unit_label,
        quantity: l.quantity,
        baseQuantity: l.base_quantity,
        baseUnitPlural: l.base_unit_plural,
        unitCostPaisa: l.unit_cost_paisa,
        lineCostPaisa: l.line_cost_paisa,
        batchNo: l.batch_no,
        expiryDate: l.expiry_date,
      })),
    };
  }

  list(input: IpcParsedInput<'listPurchases'>): { items: PurchaseListItem[]; total: number } {
    const where = input.query
      ? "WHERE (s.name LIKE ? ESCAPE '\\' OR p.supplier_invoice_no LIKE ? ESCAPE '\\')"
      : '';
    const params = input.query ? [likeTerm(input.query), likeTerm(input.query)] : [];
    const total =
      one<{ n: number }>(
        this.db,
        `SELECT count(*) AS n FROM purchases p JOIN suppliers s ON s.id = p.supplier_id ${where}`,
        ...params,
      )?.n ?? 0;
    const rows = all<{
      id: string;
      supplier_name: string;
      supplier_invoice_no: string;
      invoice_date: string;
      line_count: number;
      total_cost_paisa: number;
      posted_at: string;
      posted_by_name: string;
    }>(
      this.db,
      `SELECT p.id, s.name AS supplier_name, p.supplier_invoice_no, p.invoice_date, p.total_cost_paisa, p.posted_at,
              u.display_name AS posted_by_name, (SELECT count(*) FROM purchase_items i WHERE i.purchase_id = p.id) AS line_count
         FROM purchases p JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.posted_by
         ${where}
        ORDER BY p.posted_at DESC LIMIT ? OFFSET ?`,
      ...params,
      input.limit,
      input.offset,
    );
    return {
      total,
      items: rows.map((r) => ({
        id: r.id,
        supplierName: r.supplier_name,
        supplierInvoiceNo: r.supplier_invoice_no,
        invoiceDate: r.invoice_date,
        lineCount: r.line_count,
        totalCostPaisa: r.total_cost_paisa,
        postedAt: r.posted_at,
        postedByName: r.posted_by_name,
      })),
    };
  }

  /**
   * Posts a supplier purchase (INV-03, PUR-02): purchase + items + batches + stock movements +
   * audit in ONE transaction. Re-sending the same requestId returns the original result.
   */
  post(ctx: ActionContext, input: PostInput): PurchaseDetail {
    const hash = payloadHash(input);
    const today = this.today();
    const replay = transaction(this.db, () => {
      const prior = one<{ payload_hash: string }>(
        this.db,
        'SELECT payload_hash FROM purchases WHERE id = ?',
        input.requestId,
      );
      if (prior) {
        if (prior.payload_hash !== hash)
          throw new AppError(
            'CONFLICT',
            'This purchase was already posted with different details. Reload and start a new purchase.',
          );
        return true;
      }

      const errors: Record<string, string> = {};
      const supplier = one<{ name: string; is_active: number }>(
        this.db,
        'SELECT name, is_active FROM suppliers WHERE id = ?',
        input.supplierId,
      );
      if (!supplier) errors['supplierId'] = 'Choose a supplier';
      else if (supplier.is_active !== 1) errors['supplierId'] = 'This supplier is inactive';
      const dupInvoice = one<{ invoice_date: string }>(
        this.db,
        'SELECT invoice_date FROM purchases WHERE supplier_id = ? AND supplier_invoice_no = ?',
        input.supplierId,
        input.supplierInvoiceNo,
      );
      if (dupInvoice)
        errors['supplierInvoiceNo'] =
          `This invoice was already posted for this supplier (invoice date ${dupInvoice.invoice_date})`;
      if (input.invoiceDate > today) errors['invoiceDate'] = 'Invoice date cannot be in the future';

      type Prepared = { product: ProductRow; unit: UnitRow; base: number; lineCost: number };
      const prepared: (Prepared | null)[] = input.lines.map((line, i) => {
        const product = one<ProductRow>(
          this.db,
          'SELECT * FROM products WHERE id = ?',
          line.productId,
        );
        if (!product) {
          errors[`lines.${i}.productId`] = 'Choose a product';
          return null;
        }
        if (product.is_active !== 1)
          errors[`lines.${i}.productId`] = `${productName(product)} is disabled`;
        const unit = one<UnitRow>(
          this.db,
          'SELECT * FROM product_units WHERE id = ? AND product_id = ? AND is_active = 1',
          line.unitId,
          line.productId,
        );
        if (!unit) {
          errors[`lines.${i}.unitId`] = 'Choose a unit of this product';
          return null;
        }
        if (isExpired(line.expiryDate, today))
          errors[`lines.${i}.expiryDate`] = 'This batch has already expired and cannot be received';
        const known = one<{ expiry_date: string }>(
          this.db,
          'SELECT expiry_date FROM stock_batches WHERE product_id = ? AND batch_no = ?',
          line.productId,
          line.batchNo,
        );
        if (known && known.expiry_date !== line.expiryDate) {
          errors[`lines.${i}.expiryDate`] =
            `Batch ${line.batchNo} is already recorded with expiry ${formatExpiry(known.expiry_date)}`;
        }
        // Money stays exact only within the safe-integer range; refuse instead of failing later.
        if (!Number.isSafeInteger(line.unitCostPaisa * line.quantity)) {
          errors[`lines.${i}.unitCostPaisa`] = 'Line total is too large';
          return null;
        }
        return {
          product,
          unit,
          base: toBaseUnits(line.quantity, asSellingUnit(unit)),
          lineCost: multiplyPaisa(paisa(line.unitCostPaisa), line.quantity),
        };
      });
      const total = prepared.reduce((sum, p) => sum + (p?.lineCost ?? 0), 0);
      if (!Number.isSafeInteger(total)) errors['lines'] = 'Invoice total is too large';
      if (Object.keys(errors).length > 0) throw validationError(errors);

      const at = ctx.now;
      run(
        this.db,
        `INSERT INTO purchases (id, supplier_id, supplier_invoice_no, invoice_date, total_cost_paisa, notes, payload_hash, posted_at, posted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.requestId,
        input.supplierId,
        input.supplierInvoiceNo,
        input.invoiceDate,
        total,
        input.notes,
        hash,
        at.toISOString(),
        ctx.actor.id,
      );
      input.lines.forEach((line, i) => {
        const p = prepared[i]!;
        const found = findOrCreateBatch(this.db, line.productId, line.batchNo, line.expiryDate, at);
        if ('conflict' in found)
          throw validationError({
            [`lines.${i}.expiryDate`]: `Batch ${line.batchNo} has a different expiry`,
          });
        run(
          this.db,
          `INSERT INTO purchase_items (id, purchase_id, line_no, product_id, unit_id, quantity, base_quantity, unit_cost_paisa, line_cost_paisa, batch_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          randomUUID(),
          input.requestId,
          i + 1,
          line.productId,
          line.unitId,
          line.quantity,
          p.base,
          line.unitCostPaisa,
          p.lineCost,
          found.batch.id,
        );
        appendMovement(this.db, {
          productId: line.productId,
          batchId: found.batch.id,
          kind: 'purchase',
          quantityBase: p.base,
          sourceId: input.requestId,
          unitId: line.unitId,
          unitQuantity: line.quantity,
          reason: `Invoice ${input.supplierInvoiceNo}`,
          userId: ctx.actor.id,
          at,
        });
      });
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'purchase.post',
        entityType: 'purchase',
        entityId: input.requestId,
        summary: `Posted purchase ${input.supplierInvoiceNo} from ${supplier!.name}: ${input.lines.length} lines, ${formatPaisa(paisa(total))}`,
        at,
      });
      return false;
    });
    return this.get(input.requestId, replay);
  }
}
