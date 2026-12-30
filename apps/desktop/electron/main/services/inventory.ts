import type {
  AuditRow,
  BatchStockRow,
  IpcParsedInput,
  MovementRow,
  ProductStockRow,
  StockChangeResult,
} from '@pharmapro/contracts';
import { daysUntil, formatExpiry, isExpired, toBaseUnits } from '@pharmapro/domain';
import type { IsoDate } from '@pharmapro/domain';
import { all, likeTerm, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError, notFound, validationError } from '../errors';
import { writeAudit } from './audit';
import type { ProductRow, UnitRow } from './catalog';
import { rackMap, asSellingUnit, productName } from './catalog';
import type { ActionContext } from './context';
import { appendMovement, batchBalance, findOrCreateBatch, payloadHash } from './ledger';
import type { BatchRow } from './ledger';
import { EMPTY_STOCK, NEAR_EXPIRY_DAYS, stockSummaries } from './stock-queries';

const REASON_LABEL: Record<string, string> = {
  count_correction: 'Count correction',
  damaged: 'Damaged',
  expired_disposal: 'Expired — disposed',
  lost: 'Lost / missing',
  found: 'Found',
  other: 'Other',
};

export class InventoryService {
  constructor(
    private readonly db: LocalDatabase,
    private readonly today: () => IsoDate,
  ) {}

  private units(productId: string) {
    return all<UnitRow>(
      this.db,
      'SELECT * FROM product_units WHERE product_id = ? AND is_active = 1 ORDER BY base_units_per_unit DESC',
      productId,
    );
  }

  private queryClause(query: string, alias = 'p'): { sql: string; params: string[] } {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return { sql: '', params: [] };
    return {
      sql: terms.map(() => `${alias}.search_text LIKE ? ESCAPE '\\'`).join(' AND '),
      params: terms.map(likeTerm),
    };
  }

  listProductStock(input: IpcParsedInput<'listProductStock'>): {
    items: ProductStockRow[];
    total: number;
  } {
    const today = this.today();
    const q = this.queryClause(input.query);
    const products = all<ProductRow>(
      this.db,
      `SELECT * FROM products p ${q.sql ? `WHERE ${q.sql}` : ''} ORDER BY p.is_active DESC, p.brand_name COLLATE NOCASE, p.strength`,
      ...q.params,
    );
    const stock = stockSummaries(
      this.db,
      products.map((p) => p.id),
      today,
    );
    // One query for all unit ladders instead of one per product (large catalogs).
    const ladders = new Map<string, Array<{ label: string; baseUnitsPerUnit: number }>>();
    for (const u of all<UnitRow>(
      this.db,
      'SELECT * FROM product_units WHERE is_active = 1 ORDER BY product_id, base_units_per_unit DESC',
    )) {
      const list = ladders.get(u.product_id) ?? [];
      list.push({ label: u.label, baseUnitsPerUnit: u.base_units_per_unit });
      ladders.set(u.product_id, list);
    }
    const racks = rackMap(this.db);
    const rows: ProductStockRow[] = products.map((p) => {
      const s = stock.get(p.id) ?? EMPTY_STOCK;
      const status: ProductStockRow['status'] =
        s.eligible <= 0
          ? s.expired > 0
            ? 'expired_only'
            : 'out'
          : p.low_stock_threshold_base !== null && s.eligible <= p.low_stock_threshold_base
            ? 'low'
            : 'ok';
      return {
        productId: p.id,
        rack: racks.get(p.id),
        productName: productName(p),
        genericName: p.generic_name,
        isActive: p.is_active === 1,
        baseUnitPlural: p.base_unit_plural,
        units: ladders.get(p.id) ?? [],
        onHandBase: s.onHand,
        eligibleBase: s.eligible,
        expiredBase: s.expired,
        nearestEligibleExpiry: s.nearestEligibleExpiry,
        lowStockThresholdBase: p.low_stock_threshold_base,
        status,
        batchCount: s.batchCount,
      };
    });
    const filtered = rows.filter((r) => {
      switch (input.filter) {
        case 'in_stock':
          return r.eligibleBase > 0;
        case 'low_stock':
          return (
            r.status === 'low' ||
            (r.isActive && r.status !== 'ok' && r.lowStockThresholdBase !== null)
          );
        case 'out_of_stock':
          return r.isActive && (r.status === 'out' || r.status === 'expired_only');
        default:
          return true;
      }
    });
    return {
      total: filtered.length,
      items: filtered.slice(input.offset, input.offset + input.limit),
    };
  }

  listBatchStock(input: IpcParsedInput<'listBatchStock'>) {
    const today = this.today();
    const where: string[] = [];
    const params: (string | number)[] = [];
    const q = this.queryClause(input.query);
    if (q.sql) {
      where.push(`(${q.sql} OR b.batch_no LIKE ? ESCAPE '\\')`);
      params.push(...q.params, likeTerm(input.query.trim()));
    }
    if (input.productId) {
      where.push('b.product_id = ?');
      params.push(input.productId);
    }
    if (input.filter === 'with_stock') where.push('COALESCE(s.quantity_base, 0) > 0');
    if (input.filter === 'expiring') {
      where.push(
        'COALESCE(s.quantity_base, 0) > 0 AND b.expiry_date >= ? AND julianday(b.expiry_date) - julianday(?) <= ?',
      );
      params.push(today, today, NEAR_EXPIRY_DAYS);
    }
    if (input.filter === 'expired') {
      where.push('COALESCE(s.quantity_base, 0) > 0 AND b.expiry_date < ?');
      params.push(today);
    }
    const from = `FROM stock_batches b JOIN products p ON p.id = b.product_id LEFT JOIN stock_balances s ON s.batch_id = b.id
                  ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const total = one<{ n: number }>(this.db, `SELECT count(*) AS n ${from}`, ...params)?.n ?? 0;
    const rows = all<BatchRow & ProductRow & { batch_id: string; quantity: number }>(
      this.db,
      `SELECT p.*, b.id AS batch_id, b.batch_no, b.expiry_date, COALESCE(s.quantity_base, 0) AS quantity
       ${from} ORDER BY b.expiry_date, p.brand_name COLLATE NOCASE LIMIT ? OFFSET ?`,
      ...params,
      input.limit,
      input.offset,
    );
    const items: BatchStockRow[] = rows.map((r) => {
      const days = daysUntil(r.expiry_date, today);
      return {
        batchId: r.batch_id,
        productId: r.id,
        productName: productName(r),
        batchNo: r.batch_no,
        expiryDate: r.expiry_date,
        daysToExpiry: days,
        quantityBase: r.quantity,
        baseUnitPlural: r.base_unit_plural,
        units: this.units(r.id).map((u) => ({
          id: u.id,
          label: u.label,
          baseUnitsPerUnit: u.base_units_per_unit,
        })),
        status:
          r.quantity <= 0
            ? 'empty'
            : days < 0
              ? 'expired'
              : days <= NEAR_EXPIRY_DAYS
                ? 'expiring'
                : 'ok',
      };
    });
    return { items, total, today };
  }

  listMovements(input: IpcParsedInput<'listMovements'>): { items: MovementRow[]; total: number } {
    const where: string[] = [];
    const params: string[] = [];
    if (input.productId) {
      where.push('m.product_id = ?');
      params.push(input.productId);
    }
    if (input.batchId) {
      where.push('m.batch_id = ?');
      params.push(input.batchId);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total =
      one<{ n: number }>(
        this.db,
        `SELECT count(*) AS n FROM stock_movements m ${clause}`,
        ...params,
      )?.n ?? 0;
    const rows = all<
      ProductRow & {
        movement_id: number;
        occurred_at: string;
        kind: MovementRow['kind'];
        quantity_base: number;
        balance_after_base: number;
        batch_no: string;
        expiry_date: string;
        unit_label: string;
        unit_quantity: number;
        reason: string | null;
        user_name: string;
        source_id: string;
      }
    >(
      this.db,
      `SELECT p.*, m.id AS movement_id, m.occurred_at, m.kind, m.quantity_base, m.balance_after_base, m.unit_quantity, m.reason,
              m.source_id, b.batch_no, b.expiry_date, u.label AS unit_label, us.display_name AS user_name
         FROM stock_movements m
         JOIN products p ON p.id = m.product_id
         JOIN stock_batches b ON b.id = m.batch_id
         JOIN product_units u ON u.id = m.unit_id
         JOIN users us ON us.id = m.user_id
         ${clause}
        ORDER BY m.id DESC LIMIT ? OFFSET ?`,
      ...params,
      input.limit,
      input.offset,
    );
    return {
      total,
      items: rows.map((r) => ({
        id: r.movement_id,
        occurredAt: r.occurred_at,
        kind: r.kind,
        productId: r.id,
        productName: productName(r),
        batchNo: r.batch_no,
        expiryDate: r.expiry_date,
        quantityBase: r.quantity_base,
        balanceAfterBase: r.balance_after_base,
        baseUnitPlural: r.base_unit_plural,
        unitLabel: r.unit_label,
        unitQuantity: r.unit_quantity,
        reason: r.reason,
        userName: r.user_name,
        sourceId: r.source_id,
      })),
    };
  }

  /** Opening / initial stock count (INV-01). Idempotent on requestId. */
  recordOpeningStock(
    ctx: ActionContext,
    input: IpcParsedInput<'recordOpeningStock'>,
  ): StockChangeResult {
    const hash = payloadHash(input);
    return transaction(this.db, () => {
      const prior = one<{ payload_hash: string; batch_id: string; base_quantity: number }>(
        this.db,
        'SELECT payload_hash, batch_id, base_quantity FROM opening_stock_entries WHERE id = ?',
        input.requestId,
      );
      if (prior) {
        if (prior.payload_hash !== hash)
          throw new AppError('CONFLICT', 'This entry was already recorded with different details.');
        const m = one<{ balance_after_base: number }>(
          this.db,
          'SELECT balance_after_base FROM stock_movements WHERE source_id = ?',
          input.requestId,
        );
        return {
          sourceId: input.requestId,
          batchId: prior.batch_id,
          quantityBase: prior.base_quantity,
          balanceAfterBase: m?.balance_after_base ?? 0,
          alreadyRecorded: true,
        };
      }
      const errors: Record<string, string> = {};
      const product = one<ProductRow>(
        this.db,
        'SELECT * FROM products WHERE id = ?',
        input.productId,
      );
      if (!product) throw notFound('Product');
      const unit = one<UnitRow>(
        this.db,
        'SELECT * FROM product_units WHERE id = ? AND product_id = ? AND is_active = 1',
        input.unitId,
        input.productId,
      );
      if (!unit) errors['unitId'] = 'Choose a unit of this product';
      if (isExpired(input.expiryDate, this.today()) && !input.acknowledgeExpired) {
        errors['expiryDate'] =
          'This batch is expired. Tick "Record expired stock" to count it (it will not be sellable).';
      }
      const known = one<{ expiry_date: string }>(
        this.db,
        'SELECT expiry_date FROM stock_batches WHERE product_id = ? AND batch_no = ?',
        input.productId,
        input.batchNo,
      );
      if (known && known.expiry_date !== input.expiryDate)
        errors['expiryDate'] =
          `Batch ${input.batchNo} is already recorded with expiry ${formatExpiry(known.expiry_date)}`;
      if (Object.keys(errors).length || !unit) throw validationError(errors);

      const base = toBaseUnits(input.quantity, asSellingUnit(unit));
      const found = findOrCreateBatch(
        this.db,
        input.productId,
        input.batchNo,
        input.expiryDate,
        ctx.now,
      );
      if ('conflict' in found)
        throw validationError({ expiryDate: 'Batch has a different expiry' });
      run(
        this.db,
        `INSERT INTO opening_stock_entries (id, product_id, unit_id, quantity, base_quantity, batch_id, unit_cost_paisa, source_note, payload_hash, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.requestId,
        input.productId,
        input.unitId,
        input.quantity,
        base,
        found.batch.id,
        input.unitCostPaisa,
        input.sourceNote,
        hash,
        ctx.now.toISOString(),
        ctx.actor.id,
      );
      const { balanceAfterBase } = appendMovement(this.db, {
        productId: input.productId,
        batchId: found.batch.id,
        kind: 'opening',
        quantityBase: base,
        sourceId: input.requestId,
        unitId: input.unitId,
        unitQuantity: input.quantity,
        reason: input.sourceNote,
        userId: ctx.actor.id,
        at: ctx.now,
      });
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'stock.opening',
        entityType: 'batch',
        entityId: found.batch.id,
        summary: `Opening stock ${productName(product)} batch ${input.batchNo}: +${input.quantity} ${unit.label} (${base} ${product.base_unit_plural}) — ${input.sourceNote}`,
        at: ctx.now,
      });
      return {
        sourceId: input.requestId,
        batchId: found.batch.id,
        quantityBase: base,
        balanceAfterBase,
        alreadyRecorded: false,
      };
    });
  }

  /** Audited stock correction (INV-08): mandatory reason, never below zero, idempotent. */
  postAdjustment(ctx: ActionContext, input: IpcParsedInput<'postAdjustment'>): StockChangeResult {
    const hash = payloadHash(input);
    return transaction(this.db, () => {
      const prior = one<{ payload_hash: string; batch_id: string; quantity_base: number }>(
        this.db,
        'SELECT payload_hash, batch_id, quantity_base FROM stock_adjustments WHERE id = ?',
        input.requestId,
      );
      if (prior) {
        if (prior.payload_hash !== hash)
          throw new AppError(
            'CONFLICT',
            'This adjustment was already recorded with different details.',
          );
        const m = one<{ balance_after_base: number }>(
          this.db,
          'SELECT balance_after_base FROM stock_movements WHERE source_id = ?',
          input.requestId,
        );
        return {
          sourceId: input.requestId,
          batchId: prior.batch_id,
          quantityBase: prior.quantity_base,
          balanceAfterBase: m?.balance_after_base ?? 0,
          alreadyRecorded: true,
        };
      }
      const batch = one<BatchRow>(
        this.db,
        'SELECT * FROM stock_batches WHERE id = ?',
        input.batchId,
      );
      if (!batch) throw notFound('Batch');
      const product = one<ProductRow>(
        this.db,
        'SELECT * FROM products WHERE id = ?',
        batch.product_id,
      )!;
      const unit = one<UnitRow>(
        this.db,
        'SELECT * FROM product_units WHERE id = ? AND product_id = ? AND is_active = 1',
        input.unitId,
        batch.product_id,
      );
      if (!unit) throw validationError({ unitId: 'Choose a unit of this product' });
      const magnitude = toBaseUnits(input.quantity, asSellingUnit(unit));
      const signed = input.direction === 'decrease' ? -magnitude : magnitude;
      const current = batchBalance(this.db, batch.id);
      if (current + signed < 0) {
        throw validationError({
          quantity: `Only ${current} ${product.base_unit_plural} in batch ${batch.batch_no}; cannot remove ${magnitude}.`,
        });
      }
      run(
        this.db,
        `INSERT INTO stock_adjustments (id, product_id, batch_id, unit_id, unit_quantity, quantity_base, reason_code, note, payload_hash, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.requestId,
        batch.product_id,
        batch.id,
        unit.id,
        input.quantity,
        signed,
        input.reasonCode,
        input.note,
        hash,
        ctx.now.toISOString(),
        ctx.actor.id,
      );
      const { balanceAfterBase } = appendMovement(this.db, {
        productId: batch.product_id,
        batchId: batch.id,
        kind: 'adjustment',
        quantityBase: signed,
        sourceId: input.requestId,
        unitId: unit.id,
        unitQuantity: input.quantity,
        reason: `${REASON_LABEL[input.reasonCode] ?? input.reasonCode}: ${input.note}`,
        userId: ctx.actor.id,
        at: ctx.now,
      });
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'stock.adjustment',
        entityType: 'batch',
        entityId: batch.id,
        summary: `Adjusted ${productName(product)} batch ${batch.batch_no}: ${signed > 0 ? '+' : '−'}${input.quantity} ${unit.label} (${current} → ${balanceAfterBase} ${product.base_unit_plural}). ${REASON_LABEL[input.reasonCode]}: ${input.note}`,
        details: {
          reasonCode: input.reasonCode,
          before: current,
          after: balanceAfterBase,
          quantityBase: signed,
        },
        at: ctx.now,
      });
      return {
        sourceId: input.requestId,
        batchId: batch.id,
        quantityBase: signed,
        balanceAfterBase,
        alreadyRecorded: false,
      };
    });
  }

  /** Reconciles the balance projection against the immutable ledger. */
  checkIntegrity() {
    const rows = all<{ batch_id: string; ledger: number; balance: number }>(
      this.db,
      `SELECT b.id AS batch_id, COALESCE((SELECT sum(quantity_base) FROM stock_movements m WHERE m.batch_id = b.id), 0) AS ledger,
              COALESCE(s.quantity_base, 0) AS balance
         FROM stock_batches b LEFT JOIN stock_balances s ON s.batch_id = b.id`,
    );
    return {
      checkedBatches: rows.length,
      mismatches: rows
        .filter((r) => r.ledger !== r.balance)
        .map((r) => ({ batchId: r.batch_id, ledgerBase: r.ledger, balanceBase: r.balance })),
    };
  }

  listAuditLog(input: IpcParsedInput<'listAuditLog'>): { items: AuditRow[]; total: number } {
    const where = input.entityType ? 'WHERE a.entity_type = ?' : '';
    const params = input.entityType ? [input.entityType] : [];
    const total =
      one<{ n: number }>(this.db, `SELECT count(*) AS n FROM audit_log a ${where}`, ...params)?.n ??
      0;
    const rows = all<{
      id: number;
      occurred_at: string;
      user_name: string | null;
      action: string;
      entity_type: string | null;
      entity_id: string | null;
      summary: string;
    }>(
      this.db,
      `SELECT a.*, u.display_name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${where}
        ORDER BY a.id DESC LIMIT ? OFFSET ?`,
      ...params,
      input.limit,
      input.offset,
    );
    return {
      total,
      items: rows.map((r) => ({
        id: r.id,
        occurredAt: r.occurred_at,
        userName: r.user_name,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        summary: r.summary,
      })),
    };
  }
}
