import type pg from 'pg';
import type { owner as O } from '@pharmapro/contracts';
import { cloudProblems, freshness } from '../sync/reconcile';

/**
 * Owner reports over the M3A projections (`store_*`). Rules:
 * - Read only: every report runs in a READ ONLY, REPEATABLE READ transaction (one snapshot).
 * - Money is integer paisa (bigint); sums never pass through floating point.
 * - Days are the business dates recorded by the checkout PC (Asia/Karachi). Refunds count on the
 *   day they were paid (the return's business date), which can differ from the sale's day.
 * - Stock comes from the cloud-computed `store_batch_balances` (never from desktop totals).
 *   Sellable = batch not expired today (Karachi) AND product active; returned (quarantined) stock is
 *   never part of batch balances; expired and disabled stock are reported separately.
 * - Valuation: weighted average receipt cost per batch (purchase lines and opening stock with a
 *   recorded cost) × quantity on hand, rounded to the paisa per batch. Batches with any receipt
 *   without a cost are counted as "unvalued" rather than guessed.
 */

export const NEAR_EXPIRY_DAYS = 90;
export const VALUATION_METHOD =
  'Weighted average receipt cost per batch (purchases and opening stock with a cost) × quantity on hand, rounded to the paisa per batch.';

export function karachiToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Karachi calendar day → UTC ISO bounds [start, next day start) in the desktop's text format. */
export function karachiDayBoundsUtc(from: string, to: string): [string, string] {
  const start = new Date(`${from}T00:00:00+05:00`).toISOString();
  const end = new Date(new Date(`${to}T00:00:00+05:00`).getTime() + 86_400_000).toISOString();
  return [start, end];
}

const PNAME = (p: string) =>
  `concat_ws(' ', nullif(${p}.brand_name, ''), nullif(${p}.strength, ''), nullif(${p}.dosage_form, ''))`;

/** Receipt cost basis per batch (one row per batch with any receipt). */
const BATCH_COST = `batch_cost AS (
  SELECT batch_id, sum(cost) AS cost, sum(base) AS base, bool_and(cost IS NOT NULL) AS complete
    FROM (SELECT batch_id, line_cost_paisa::numeric AS cost, base_quantity AS base FROM store_purchase_items
          UNION ALL
          SELECT batch_id, (unit_cost_paisa * quantity)::numeric, base_quantity FROM store_opening_stock_entries) x
   GROUP BY batch_id)`;
const VALUE = (qty: string) =>
  `CASE WHEN c.complete AND c.base > 0 THEN round(${qty}::numeric * c.cost / c.base)::bigint END`;

const offset = (page: number, size: number) => (page - 1) * size;

export class OwnerReports {
  constructor(
    private readonly pool: pg.Pool,
    private readonly options: { now?: () => Date; cashierReports?: boolean } = {},
  ) {}

  private today(): string {
    return karachiToday(this.options.now?.() ?? new Date());
  }

  private async read<T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private checked: { at: number; problems: string[] } | null = null;

  /**
   * Freshness plus a live run of the cloud accounting identities (cached for 60 s). If any fails,
   * the data is reported as inconsistent on every page, even before the next reconciliation.
   */
  async status(): Promise<O.DataStatus> {
    if (!this.checked || Date.now() - this.checked.at > 60_000) {
      const inst = await this.pool.query<{ installation_id: string }>(
        'SELECT installation_id FROM sync_installation',
      );
      this.checked = {
        at: Date.now(),
        problems: inst.rows[0] ? await cloudProblems(this.pool, inst.rows[0].installation_id) : [],
      };
    }
    const f = await freshness(this.pool);
    const problems = this.checked.problems;
    return {
      freshness:
        problems.length > 0 && f.status !== 'not_enrolled'
          ? {
              ...f,
              status: 'inconsistent',
              detail:
                'Cloud data failed a consistency check. Reports may be unreliable until it is investigated.',
            }
          : f,
      problems,
      today: this.today(),
    };
  }

  /** Tests: forget the cached consistency check. */
  resetChecks() {
    this.checked = null;
  }

  // -------------------------------------------------------------------------------------------
  // O.Overview and financial reports
  // -------------------------------------------------------------------------------------------

  async overview(from: string, to: string): Promise<O.Overview> {
    const today = this.today();
    const body = await this.read(async (db) => {
      const sales = (
        await db.query<{ n: number; gross: number; received: number }>(
          `SELECT count(*)::bigint AS n, coalesce(sum(total_paisa), 0)::bigint AS gross,
                  coalesce((SELECT sum(p.amount_paisa) FROM store_payments p JOIN store_sales s2 ON s2.id = p.sale_id
                             WHERE s2.business_date BETWEEN $1 AND $2 AND p.method = 'cash'), 0)::bigint AS received
             FROM store_sales WHERE business_date BETWEEN $1 AND $2`,
          [from, to],
        )
      ).rows[0]!;
      const rets = (
        await db.query<{ n: number; refunds: number; inv: number; refunded: number; paid: number }>(
          `SELECT count(*)::bigint AS n,
                  count(*) FILTER (WHERE kind = 'refund')::bigint AS refunds,
                  count(*) FILTER (WHERE kind = 'inventory_only')::bigint AS inv,
                  coalesce(sum(refund_paisa), 0)::bigint AS refunded,
                  coalesce((SELECT sum(f.amount_paisa) FROM store_refunds f JOIN store_returns r2 ON r2.id = f.return_id
                             WHERE r2.business_date BETWEEN $1 AND $2 AND f.method = 'cash'), 0)::bigint AS paid
             FROM store_returns WHERE business_date BETWEEN $1 AND $2`,
          [from, to],
        )
      ).rows[0]!;
      const stock = (
        await db.query<O.Overview['stock']>(
          `WITH per_product AS (
             SELECT p.id, p.is_active, p.low_stock_threshold_base AS threshold,
                    coalesce(sum(bb.quantity_base) FILTER (WHERE b.expiry_date >= $1), 0) AS fresh,
                    coalesce(sum(bb.quantity_base) FILTER (WHERE b.expiry_date < $1), 0) AS expired
               FROM store_products p
               LEFT JOIN store_stock_batches b ON b.product_id = p.id
               LEFT JOIN store_batch_balances bb ON bb.batch_id = b.id
              GROUP BY p.id)
           SELECT
             (SELECT count(*) FROM per_product WHERE is_active = 1 AND fresh > 0)::bigint AS "productsWithSellableStock",
             (SELECT count(*) FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
                JOIN store_products p ON p.id = b.product_id
               WHERE bb.quantity_base > 0 AND b.expiry_date >= $1 AND p.is_active = 1)::bigint AS "sellableBatches",
             (SELECT count(*) FROM per_product WHERE is_active = 1 AND fresh > 0 AND threshold IS NOT NULL AND fresh <= threshold)::bigint AS "lowStockProducts",
             (SELECT count(*) FROM per_product WHERE is_active = 1 AND fresh <= 0)::bigint AS "outOfStockProducts",
             (SELECT count(*) FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
               WHERE bb.quantity_base > 0 AND b.expiry_date >= $1 AND b.expiry_date <= ($1::date + $2::int)::text)::bigint AS "expiringBatches",
             (SELECT count(*) FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
               WHERE bb.quantity_base > 0 AND b.expiry_date < $1)::bigint AS "expiredBatchesWithStock",
             (SELECT count(*) FROM store_quarantine_lots l
               WHERE l.quantity_base > coalesce((SELECT sum(d.quantity_base) FROM store_quarantine_dispositions d WHERE d.lot_id = l.id), 0))::bigint AS "quarantineHeldLots"`,
          [today, NEAR_EXPIRY_DAYS],
        )
      ).rows[0]!;
      return {
        sales,
        rets,
        stock,
        valuation: await this.valuation(db, today),
        daily: await this.seriesIn(db, from, to, 'day'),
      };
    });
    return {
      ...(await this.status()),
      range: { from, to },
      sales: { count: body.sales.n, grossPaisa: body.sales.gross },
      returns: {
        count: body.rets.n,
        refundCount: body.rets.refunds,
        inventoryOnlyCount: body.rets.inv,
        refundedPaisa: body.rets.refunded,
      },
      netSalesPaisa: body.sales.gross - body.rets.refunded,
      cash: {
        receivedPaisa: body.sales.received,
        refundedPaisa: body.rets.paid,
        netPaisa: body.sales.received - body.rets.paid,
      },
      stock: body.stock,
      valuation: body.valuation,
      daily: body.daily,
    };
  }

  private async valuation(db: pg.PoolClient, today: string): Promise<O.StockValuation> {
    const r = (
      await db.query<{ sellable: number; expired: number; disabled: number; unvalued: number }>(
        `WITH ${BATCH_COST},
         v AS (SELECT b.expiry_date, p.is_active, bb.quantity_base, ${VALUE('bb.quantity_base')} AS value
                 FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
                 JOIN store_products p ON p.id = b.product_id LEFT JOIN batch_cost c ON c.batch_id = bb.batch_id
                WHERE bb.quantity_base > 0)
         SELECT coalesce(sum(value) FILTER (WHERE expiry_date >= $1 AND is_active = 1), 0)::bigint AS sellable,
                coalesce(sum(value) FILTER (WHERE expiry_date < $1), 0)::bigint AS expired,
                coalesce(sum(value) FILTER (WHERE expiry_date >= $1 AND is_active <> 1), 0)::bigint AS disabled,
                count(*) FILTER (WHERE value IS NULL)::bigint AS unvalued
           FROM v`,
        [today],
      )
    ).rows[0]!;
    return {
      sellablePaisa: r.sellable,
      expiredPaisa: r.expired,
      disabledPaisa: r.disabled,
      unvaluedBatches: r.unvalued,
      method: VALUATION_METHOD,
    };
  }

  private async seriesIn(
    db: pg.PoolClient,
    from: string,
    to: string,
    granularity: 'day' | 'week' | 'month',
  ): Promise<O.SeriesPoint[]> {
    const step = { day: '1 day', week: '1 week', month: '1 month' }[granularity];
    const rows = await db.query<{ bucket: string; n: number; gross: number; refunded: number }>(
      `WITH s AS (SELECT date_trunc($3, business_date::date)::date AS b, count(*) AS n, sum(total_paisa) AS gross
                    FROM store_sales WHERE business_date BETWEEN $1 AND $2 GROUP BY 1),
            r AS (SELECT date_trunc($3, business_date::date)::date AS b, sum(refund_paisa) AS refunded
                    FROM store_returns WHERE business_date BETWEEN $1 AND $2 GROUP BY 1)
       SELECT to_char(g.b, 'YYYY-MM-DD') AS bucket, coalesce(s.n, 0)::bigint AS n,
              coalesce(s.gross, 0)::bigint AS gross, coalesce(r.refunded, 0)::bigint AS refunded
         FROM generate_series(date_trunc($3, $1::date), $2::date, $4::interval) AS g(b)
         LEFT JOIN s ON s.b = g.b::date LEFT JOIN r ON r.b = g.b::date
        ORDER BY g.b`,
      [from, to, granularity, step],
    );
    return rows.rows.map((r) => ({
      bucket: r.bucket,
      salesCount: r.n,
      grossPaisa: r.gross,
      refundedPaisa: r.refunded,
      netPaisa: r.gross - r.refunded,
    }));
  }

  async series(from: string, to: string, granularity: 'day' | 'week' | 'month') {
    return {
      ...(await this.status()),
      points: await this.read((db) => this.seriesIn(db, from, to, granularity)),
    };
  }

  async sales(input: {
    from: string;
    to: string;
    q: string;
    page: number;
    pageSize: number;
  }): Promise<O.Page<O.SaleRow> & { totals: { count: number; grossPaisa: number } }> {
    return this.read(async (db) => {
      const where = `s.business_date BETWEEN $1 AND $2 AND ($3 = '' OR s.receipt_no ILIKE '%' || $3 || '%')`;
      const params = [input.from, input.to, input.q.replace(/[%_\\]/g, (c) => `\\${c}`)];
      const totals = (
        await db.query<{ n: number; gross: number }>(
          `SELECT count(*)::bigint AS n, coalesce(sum(total_paisa), 0)::bigint AS gross FROM store_sales s WHERE ${where}`,
          params,
        )
      ).rows[0]!;
      const rows = await db.query(
        `SELECT s.id, s.receipt_no, s.business_date, s.completed_at, s.line_count, s.total_paisa,
                ${this.options.cashierReports ? 'u.display_name' : 'NULL'} AS cashier_name,
                coalesce(r.refunded, 0)::bigint AS refunded, coalesce(r.n, 0)::bigint AS returns
           FROM store_sales s
           LEFT JOIN store_users u ON u.id = s.cashier_id
           LEFT JOIN LATERAL (SELECT sum(refund_paisa) AS refunded, count(*) AS n FROM store_returns WHERE sale_id = s.id) r ON true
          WHERE ${where}
          ORDER BY s.business_date DESC, s.receipt_seq DESC
          LIMIT $4 OFFSET $5`,
        [...params, input.pageSize, offset(input.page, input.pageSize)],
      );
      return {
        items: rows.rows.map((r) => this.saleRow(r)),
        total: totals.n,
        page: input.page,
        pageSize: input.pageSize,
        totals: { count: totals.n, grossPaisa: totals.gross },
      };
    });
  }

  private saleRow(r: Record<string, unknown>): O.SaleRow {
    return {
      id: r['id'] as string,
      receiptNo: r['receipt_no'] as string,
      businessDate: r['business_date'] as string,
      completedAt: r['completed_at'] as string,
      lineCount: r['line_count'] as number,
      totalPaisa: r['total_paisa'] as number,
      refundedPaisa: r['refunded'] as number,
      returnCount: r['returns'] as number,
      cashierName: (r['cashier_name'] as string | null) ?? null,
    };
  }

  async sale(id: string): Promise<O.SaleDetail | null> {
    return this.read(async (db) => {
      const s = await db.query(
        `SELECT s.*, ${this.options.cashierReports ? 'u.display_name' : 'NULL'} AS cashier_name,
                coalesce((SELECT sum(refund_paisa) FROM store_returns WHERE sale_id = s.id), 0)::bigint AS refunded,
                (SELECT count(*) FROM store_returns WHERE sale_id = s.id)::bigint AS returns
           FROM store_sales s LEFT JOIN store_users u ON u.id = s.cashier_id WHERE s.id = $1`,
        [id],
      );
      const row = s.rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      const lines = await db.query(
        `SELECT i.*, coalesce((SELECT sum(ri.quantity) FROM store_return_items ri WHERE ri.sale_item_id = i.id), 0)::bigint AS returned
           FROM store_sale_items i WHERE i.sale_id = $1 ORDER BY i.line_no`,
        [id],
      );
      const allocs = await db.query(
        'SELECT sale_item_id, batch_no, expiry_date, quantity_base FROM store_sale_allocations WHERE sale_id = $1 ORDER BY expiry_date, batch_no',
        [id],
      );
      const codes = await db.query(
        'SELECT sale_item_id, serial FROM store_sale_item_codes WHERE sale_id = $1 ORDER BY serial',
        [id],
      );
      const pays = await db.query(
        'SELECT * FROM store_payments WHERE sale_id = $1 ORDER BY received_at',
        [id],
      );
      const rets = await db.query(
        'SELECT id, return_no, business_date, kind, refund_paisa FROM store_returns WHERE sale_id = $1 ORDER BY return_seq',
        [id],
      );
      return {
        ...this.saleRow(row),
        subtotalPaisa: row['subtotal_paisa'] as number,
        tenderedPaisa: row['tendered_paisa'] as number,
        changePaisa: row['change_paisa'] as number,
        lines: lines.rows.map((l: Record<string, unknown>) => ({
          lineNo: l['line_no'] as number,
          productId: l['product_id'] as string,
          productName: [l['brand_name'], l['strength'], l['dosage_form']].filter(Boolean).join(' '),
          unitLabel: l['unit_label'] as string,
          quantity: l['quantity'] as number,
          baseQuantity: l['base_quantity'] as number,
          baseUnitPlural: l['base_unit_plural'] as string,
          unitPricePaisa: l['unit_price_paisa'] as number,
          lineTotalPaisa: l['line_total_paisa'] as number,
          returnedQuantity: l['returned'] as number,
          batches: allocs.rows
            .filter((a: Record<string, unknown>) => a['sale_item_id'] === l['id'])
            .map((a: Record<string, unknown>) => ({
              batchNo: a['batch_no'] as string,
              expiryDate: a['expiry_date'] as string,
              quantityBase: a['quantity_base'] as number,
            })),
          serials: codes.rows
            .filter((c: Record<string, unknown>) => c['sale_item_id'] === l['id'])
            .map((c: Record<string, unknown>) => c['serial'] as string),
        })),
        payments: pays.rows.map((p: Record<string, unknown>) => ({
          method: p['method'] as string,
          amountPaisa: p['amount_paisa'] as number,
          tenderedPaisa: p['tendered_paisa'] as number,
          changePaisa: p['change_paisa'] as number,
          receivedAt: p['received_at'] as string,
        })),
        returns: rets.rows.map((r: Record<string, unknown>) => ({
          id: r['id'] as string,
          returnNo: r['return_no'] as string,
          businessDate: r['business_date'] as string,
          kind: r['kind'] as string,
          refundPaisa: r['refund_paisa'] as number,
        })),
      };
    });
  }

  async topMedicines(
    from: string,
    to: string,
    by: 'revenue' | 'quantity',
    limit: number,
  ): Promise<O.TopMedicine[]> {
    return this.read(async (db) => {
      const r = await db.query(
        `WITH sold AS (
           SELECT i.product_id, sum(i.base_quantity)::bigint AS sold, sum(i.line_total_paisa)::bigint AS revenue,
                  count(DISTINCT i.sale_id)::bigint AS sales, max(i.base_unit_plural) AS plural,
                  max(concat_ws(' ', i.brand_name, i.strength, i.dosage_form)) AS snap_name
             FROM store_sale_items i JOIN store_sales s ON s.id = i.sale_id
            WHERE s.business_date BETWEEN $1 AND $2 GROUP BY i.product_id),
         ret AS (
           SELECT ri.product_id, sum(ri.base_quantity)::bigint AS returned
             FROM store_return_items ri JOIN store_returns r ON r.id = ri.return_id
            WHERE r.business_date BETWEEN $1 AND $2 GROUP BY ri.product_id)
         SELECT sold.*, coalesce(ret.returned, 0)::bigint AS returned, ${PNAME('p')} AS name, p.base_unit_plural AS current_plural
           FROM sold LEFT JOIN ret ON ret.product_id = sold.product_id LEFT JOIN store_products p ON p.id = sold.product_id
          ORDER BY ${by === 'revenue' ? 'sold.revenue' : 'sold.sold'} DESC, sold.product_id
          LIMIT $3`,
        [from, to, limit],
      );
      return r.rows.map((x: Record<string, unknown>) => ({
        productId: x['product_id'] as string,
        productName: ((x['name'] as string | null) || (x['snap_name'] as string)) ?? '',
        baseUnitPlural: (x['current_plural'] as string | null) ?? (x['plural'] as string) ?? '',
        soldBase: x['sold'] as number,
        revenuePaisa: x['revenue'] as number,
        returnedBase: x['returned'] as number,
        saleCount: x['sales'] as number,
      }));
    });
  }

  /** Only when the owner approved cashier identities in the cloud (Q-50). */
  async cashiers(from: string, to: string): Promise<O.CashierRow[]> {
    return this.read(async (db) => {
      const r = await db.query(
        `SELECT s.cashier_id, coalesce(u.display_name, 'Unknown user') AS name, count(*)::bigint AS n,
                sum(s.total_paisa)::bigint AS gross
           FROM store_sales s LEFT JOIN store_users u ON u.id = s.cashier_id
          WHERE s.business_date BETWEEN $1 AND $2 GROUP BY s.cashier_id, u.display_name ORDER BY gross DESC`,
        [from, to],
      );
      return r.rows.map((x: Record<string, unknown>) => ({
        cashierId: x['cashier_id'] as string,
        cashierName: x['name'] as string,
        salesCount: x['n'] as number,
        grossPaisa: x['gross'] as number,
      }));
    });
  }

  // -------------------------------------------------------------------------------------------
  // Inventory
  // -------------------------------------------------------------------------------------------

  private productStockSql(where: string) {
    return `WITH ${BATCH_COST},
      stock AS (
        SELECT b.product_id,
               sum(bb.quantity_base) AS on_hand,
               sum(bb.quantity_base) FILTER (WHERE b.expiry_date >= $1) AS fresh,
               sum(bb.quantity_base) FILTER (WHERE b.expiry_date < $1) AS expired,
               min(b.expiry_date) FILTER (WHERE b.expiry_date >= $1 AND bb.quantity_base > 0) AS nearest,
               sum(${VALUE('bb.quantity_base')}) FILTER (WHERE b.expiry_date >= $1 AND bb.quantity_base > 0) AS value,
               bool_or(bb.quantity_base > 0 AND b.expiry_date >= $1 AND (c.complete IS NOT TRUE OR c.base = 0)) AS unvalued
          FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
          LEFT JOIN batch_cost c ON c.batch_id = bb.batch_id
         GROUP BY b.product_id),
      held AS (
        SELECT l.product_id, sum(l.quantity_base - coalesce(d.decided, 0)) AS held
          FROM store_quarantine_lots l
          LEFT JOIN (SELECT lot_id, sum(quantity_base) AS decided FROM store_quarantine_dispositions GROUP BY lot_id) d ON d.lot_id = l.id
         GROUP BY l.product_id),
      rows AS (
        SELECT p.id, ${PNAME('p')} AS name, p.generic_name, p.is_active, p.base_unit_plural, p.low_stock_threshold_base,
               p.sku, p.manufacturer,
               coalesce(s.on_hand, 0)::bigint AS on_hand,
               (CASE WHEN p.is_active = 1 THEN coalesce(s.fresh, 0) ELSE 0 END)::bigint AS sellable,
               coalesce(s.expired, 0)::bigint AS expired,
               coalesce(h.held, 0)::bigint AS held,
               s.nearest,
               CASE WHEN p.is_active = 1 AND NOT coalesce(s.unvalued, false) THEN coalesce(s.value, 0)::bigint END AS value,
               CASE WHEN p.is_active <> 1 THEN 'disabled'
                    WHEN coalesce(s.fresh, 0) <= 0 THEN CASE WHEN coalesce(s.expired, 0) > 0 THEN 'expired_only' ELSE 'out' END
                    WHEN p.low_stock_threshold_base IS NOT NULL AND s.fresh <= p.low_stock_threshold_base THEN 'low'
                    ELSE 'ok' END AS status
          FROM store_products p LEFT JOIN stock s ON s.product_id = p.id LEFT JOIN held h ON h.product_id = p.id
         ${where})`;
  }

  private productRow(r: Record<string, unknown>): O.ProductStock {
    return {
      productId: r['id'] as string,
      productName: r['name'] as string,
      genericName: (r['generic_name'] as string | null) ?? null,
      isActive: r['is_active'] === 1,
      baseUnitPlural: r['base_unit_plural'] as string,
      onHandBase: r['on_hand'] as number,
      sellableBase: r['sellable'] as number,
      expiredBase: r['expired'] as number,
      quarantineBase: r['held'] as number,
      lowStockThresholdBase: (r['low_stock_threshold_base'] as number | null) ?? null,
      nearestSellableExpiry: (r['nearest'] as string | null) ?? null,
      status: r['status'] as O.ProductStock['status'],
      sellableValuePaisa: (r['value'] as number | null) ?? null,
    };
  }

  async products(input: {
    q: string;
    filter: string;
    page: number;
    pageSize: number;
  }): Promise<O.Page<O.ProductStock>> {
    const today = this.today();
    return this.read(async (db) => {
      const filter: Record<string, string> = {
        all: 'true',
        in_stock: 'sellable > 0',
        low: "status = 'low'",
        out: "status = 'out'",
        expired_only: "status = 'expired_only'",
        disabled: "status = 'disabled'",
      };
      const r = await db.query(
        `${this.productStockSql(
          `WHERE ($2 = '' OR lower(p.brand_name) LIKE '%' || lower($2) || '%' OR lower(coalesce(p.generic_name, '')) LIKE '%' || lower($2) || '%')`,
        )}
         SELECT *, count(*) OVER () AS total FROM rows WHERE ${filter[input.filter] ?? 'true'}
          ORDER BY (status = 'disabled'), lower(name), id LIMIT $3 OFFSET $4`,
        [
          today,
          input.q.replace(/[%_\\]/g, (c) => `\\${c}`),
          input.pageSize,
          offset(input.page, input.pageSize),
        ],
      );
      return {
        items: r.rows.map((x: Record<string, unknown>) => this.productRow(x)),
        total: (r.rows[0]?.['total'] as number | undefined) ?? 0,
        page: input.page,
        pageSize: input.pageSize,
      };
    });
  }

  private batchSql(where: string) {
    return `WITH ${BATCH_COST}
      SELECT b.id, b.product_id, ${PNAME('p')} AS name, p.base_unit_plural, b.batch_no, b.expiry_date,
             ($1::date - b.expiry_date::date) * -1 AS days, coalesce(bb.quantity_base, 0)::bigint AS on_hand,
             CASE WHEN c.complete AND c.base > 0 THEN round(c.cost / c.base, 2)::text END AS cost_per_base,
             ${VALUE('coalesce(bb.quantity_base, 0)')} AS value, count(*) OVER () AS total
        FROM store_stock_batches b JOIN store_products p ON p.id = b.product_id
        LEFT JOIN store_batch_balances bb ON bb.batch_id = b.id
        LEFT JOIN batch_cost c ON c.batch_id = b.id
       ${where}`;
  }

  private batchRow(r: Record<string, unknown>, today: string): O.BatchRow {
    const onHand = r['on_hand'] as number;
    const expiry = r['expiry_date'] as string;
    const days = r['days'] as number;
    return {
      batchId: r['id'] as string,
      productId: r['product_id'] as string,
      productName: r['name'] as string,
      baseUnitPlural: r['base_unit_plural'] as string,
      batchNo: r['batch_no'] as string,
      expiryDate: expiry,
      daysToExpiry: days,
      onHandBase: onHand,
      status:
        onHand <= 0
          ? 'empty'
          : expiry < today
            ? 'expired'
            : days <= NEAR_EXPIRY_DAYS
              ? 'expiring'
              : 'ok',
      costPerBasePaisa: r['cost_per_base'] === null ? null : Number(r['cost_per_base']),
      valuePaisa: onHand > 0 ? ((r['value'] as number | null) ?? null) : 0,
    };
  }

  async batches(input: {
    q: string;
    filter: string;
    page: number;
    pageSize: number;
  }): Promise<O.Page<O.BatchRow>> {
    const today = this.today();
    return this.read(async (db) => {
      const filter =
        input.filter === 'expired'
          ? 'b.expiry_date < $1::text'
          : input.filter === 'expiring'
            ? `b.expiry_date >= $1::text AND b.expiry_date <= ($1::date + ${NEAR_EXPIRY_DAYS})::text`
            : 'true';
      const r = await db.query(
        `${this.batchSql(
          `WHERE coalesce(bb.quantity_base, 0) > 0 AND ${filter}
             AND ($2 = '' OR lower(p.brand_name) LIKE '%' || lower($2) || '%' OR lower(b.batch_no) LIKE '%' || lower($2) || '%')`,
        )}
        ORDER BY b.expiry_date, lower(p.brand_name), b.batch_no LIMIT $3 OFFSET $4`,
        [
          today,
          input.q.replace(/[%_\\]/g, (c) => `\\${c}`),
          input.pageSize,
          offset(input.page, input.pageSize),
        ],
      );
      return {
        items: r.rows.map((x: Record<string, unknown>) => this.batchRow(x, today)),
        total: (r.rows[0]?.['total'] as number | undefined) ?? 0,
        page: input.page,
        pageSize: input.pageSize,
      };
    });
  }

  async product(id: string): Promise<O.ProductDetail | null> {
    const today = this.today();
    return this.read(async (db) => {
      const p = await db.query(`${this.productStockSql('WHERE p.id = $2')} SELECT * FROM rows`, [
        today,
        id,
      ]);
      if (!p.rows[0]) return null;
      const units = await db.query(
        'SELECT label, base_units_per_unit, price_paisa, is_sellable, is_active FROM store_product_units WHERE product_id = $1 ORDER BY base_units_per_unit DESC',
        [id],
      );
      const codes = await db.query(
        'SELECT code FROM store_product_barcodes WHERE product_id = $1 ORDER BY code',
        [id],
      );
      const batches = await db.query(
        `${this.batchSql('WHERE b.product_id = $2')} ORDER BY b.expiry_date, b.batch_no`,
        [today, id],
      );
      return {
        product: {
          ...this.productRow(p.rows[0] as Record<string, unknown>),
          sku: (p.rows[0]['sku'] as string | null) ?? null,
          manufacturer: (p.rows[0]['manufacturer'] as string | null) ?? null,
        },
        units: units.rows.map((u: Record<string, unknown>) => ({
          label: u['label'] as string,
          baseUnitsPerUnit: u['base_units_per_unit'] as number,
          pricePaisa: (u['price_paisa'] as number | null) ?? null,
          isSellable: u['is_sellable'] === 1,
          isActive: u['is_active'] === 1,
        })),
        barcodes: codes.rows.map((c: Record<string, unknown>) => c['code'] as string),
        batches: batches.rows.map((x: Record<string, unknown>) => this.batchRow(x, today)),
        quarantine: await this.quarantineIn(db, 'WHERE l.product_id = $1', [id], 200, 0).then(
          (x) => x.items,
        ),
      };
    });
  }

  async movements(input: {
    from: string;
    to: string;
    productId?: string | undefined;
    kind: string;
    page: number;
    pageSize: number;
  }): Promise<O.Page<O.MovementRow>> {
    const [start, end] = karachiDayBoundsUtc(input.from, input.to);
    return this.read(async (db) => {
      const r = await db.query(
        `SELECT m.id, m.occurred_at, m.product_id, ${PNAME('p')} AS name, b.batch_no, m.kind, m.quantity_base,
                m.balance_after_base, p.base_unit_plural,
                coalesce(CASE WHEN a.id IS NOT NULL THEN a.reason_code || ': ' || a.note END, m.reason) AS reason,
                u.display_name AS user_name, count(*) OVER () AS total
           FROM store_stock_movements m
           JOIN store_products p ON p.id = m.product_id
           JOIN store_stock_batches b ON b.id = m.batch_id
           LEFT JOIN store_stock_adjustments a ON a.id = m.source_id AND m.kind = 'adjustment'
           LEFT JOIN store_users u ON u.id = m.user_id
          WHERE m.occurred_at >= $1 AND m.occurred_at < $2
            AND ($3::text IS NULL OR m.product_id = $3) AND ($4 = 'all' OR m.kind = $4)
          ORDER BY m.occurred_at DESC, m.id DESC LIMIT $5 OFFSET $6`,
        [
          start,
          end,
          input.productId ?? null,
          input.kind,
          input.pageSize,
          offset(input.page, input.pageSize),
        ],
      );
      return {
        items: r.rows.map((x: Record<string, unknown>) => ({
          id: x['id'] as number,
          occurredAt: x['occurred_at'] as string,
          productId: x['product_id'] as string,
          productName: x['name'] as string,
          batchNo: x['batch_no'] as string,
          kind: x['kind'] as string,
          quantityBase: x['quantity_base'] as number,
          balanceAfterBase: x['balance_after_base'] as number,
          baseUnitPlural: x['base_unit_plural'] as string,
          reason: (x['reason'] as string | null) ?? null,
          userName: this.options.cashierReports
            ? ((x['user_name'] as string | null) ?? null)
            : null,
        })),
        total: (r.rows[0]?.['total'] as number | undefined) ?? 0,
        page: input.page,
        pageSize: input.pageSize,
      };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Purchases and suppliers
  // -------------------------------------------------------------------------------------------

  async purchases(input: {
    from: string;
    to: string;
    q: string;
    page: number;
    pageSize: number;
  }): Promise<O.Page<O.PurchaseRow> & { totalCostPaisa: number }> {
    return this.read(async (db) => {
      const r = await db.query(
        `SELECT pu.id, s.name AS supplier, pu.supplier_invoice_no, pu.invoice_date, pu.posted_at, pu.total_cost_paisa,
                (SELECT count(*) FROM store_purchase_items i WHERE i.purchase_id = pu.id)::bigint AS lines,
                count(*) OVER () AS total, sum(pu.total_cost_paisa) OVER ()::bigint AS total_cost
           FROM store_purchases pu LEFT JOIN store_suppliers s ON s.id = pu.supplier_id
          WHERE pu.invoice_date BETWEEN $1 AND $2
            AND ($3 = '' OR lower(coalesce(s.name, '')) LIKE '%' || lower($3) || '%' OR lower(pu.supplier_invoice_no) LIKE '%' || lower($3) || '%')
          ORDER BY pu.invoice_date DESC, pu.posted_at DESC LIMIT $4 OFFSET $5`,
        [
          input.from,
          input.to,
          input.q.replace(/[%_\\]/g, (c) => `\\${c}`),
          input.pageSize,
          offset(input.page, input.pageSize),
        ],
      );
      return {
        items: r.rows.map((x: Record<string, unknown>) => this.purchaseRow(x)),
        total: (r.rows[0]?.['total'] as number | undefined) ?? 0,
        totalCostPaisa: (r.rows[0]?.['total_cost'] as number | undefined) ?? 0,
        page: input.page,
        pageSize: input.pageSize,
      };
    });
  }

  private purchaseRow(x: Record<string, unknown>): O.PurchaseRow {
    return {
      id: x['id'] as string,
      supplierName: (x['supplier'] as string | null) ?? 'Unknown supplier',
      supplierInvoiceNo: x['supplier_invoice_no'] as string,
      invoiceDate: x['invoice_date'] as string,
      postedAt: x['posted_at'] as string,
      totalCostPaisa: x['total_cost_paisa'] as number,
      lineCount: x['lines'] as number,
    };
  }

  async purchase(id: string): Promise<O.PurchaseDetail | null> {
    return this.read(async (db) => {
      const h = await db.query(
        `SELECT pu.*, s.name AS supplier, (SELECT count(*) FROM store_purchase_items i WHERE i.purchase_id = pu.id)::bigint AS lines
           FROM store_purchases pu LEFT JOIN store_suppliers s ON s.id = pu.supplier_id WHERE pu.id = $1`,
        [id],
      );
      if (!h.rows[0]) return null;
      const lines = await db.query(
        `SELECT i.*, ${PNAME('p')} AS name, p.base_unit_plural, u.label, b.batch_no, b.expiry_date
           FROM store_purchase_items i LEFT JOIN store_products p ON p.id = i.product_id
           LEFT JOIN store_product_units u ON u.id = i.unit_id LEFT JOIN store_stock_batches b ON b.id = i.batch_id
          WHERE i.purchase_id = $1 ORDER BY i.line_no`,
        [id],
      );
      return {
        ...this.purchaseRow(h.rows[0] as Record<string, unknown>),
        notes: (h.rows[0]['notes'] as string | null) ?? null,
        lines: lines.rows.map((l: Record<string, unknown>) => ({
          lineNo: l['line_no'] as number,
          productName: (l['name'] as string | null) ?? 'Unknown medicine',
          unitLabel: (l['label'] as string | null) ?? null,
          quantity: l['quantity'] as number,
          baseQuantity: l['base_quantity'] as number,
          baseUnitPlural: (l['base_unit_plural'] as string | null) ?? '',
          unitCostPaisa: l['unit_cost_paisa'] as number,
          lineCostPaisa: l['line_cost_paisa'] as number,
          batchNo: (l['batch_no'] as string | null) ?? '',
          expiryDate: (l['expiry_date'] as string | null) ?? '',
        })),
      };
    });
  }

  async suppliers(): Promise<O.SupplierRow[]> {
    return this.read(async (db) => {
      const r = await db.query(
        `SELECT s.id, s.name, s.phone, s.is_active, count(pu.id)::bigint AS n, coalesce(sum(pu.total_cost_paisa), 0)::bigint AS total,
                max(pu.posted_at) AS last
           FROM store_suppliers s LEFT JOIN store_purchases pu ON pu.supplier_id = s.id
          GROUP BY s.id ORDER BY lower(s.name) LIMIT 500`,
      );
      return r.rows.map((x: Record<string, unknown>) => ({
        id: x['id'] as string,
        name: x['name'] as string,
        phone: (x['phone'] as string | null) ?? null,
        isActive: x['is_active'] === 1,
        purchaseCount: x['n'] as number,
        totalCostPaisa: x['total'] as number,
        lastPurchaseAt: (x['last'] as string | null) ?? null,
      }));
    });
  }

  // -------------------------------------------------------------------------------------------
  // Returns and returned stock
  // -------------------------------------------------------------------------------------------

  async returns(input: {
    from: string;
    to: string;
    q: string;
    page: number;
    pageSize: number;
  }): Promise<O.Page<O.ReturnRow> & { refundedPaisa: number }> {
    return this.read(async (db) => {
      const r = await db.query(
        `SELECT r.*, s.receipt_no, count(*) OVER () AS total, sum(r.refund_paisa) OVER ()::bigint AS refunded_total
           FROM store_returns r LEFT JOIN store_sales s ON s.id = r.sale_id
          WHERE r.business_date BETWEEN $1 AND $2
            AND ($3 = '' OR r.return_no ILIKE '%' || $3 || '%' OR coalesce(s.receipt_no, '') ILIKE '%' || $3 || '%')
          ORDER BY r.business_date DESC, r.return_seq DESC LIMIT $4 OFFSET $5`,
        [
          input.from,
          input.to,
          input.q.replace(/[%_\\]/g, (c) => `\\${c}`),
          input.pageSize,
          offset(input.page, input.pageSize),
        ],
      );
      return {
        items: r.rows.map((x: Record<string, unknown>) => this.returnRow(x)),
        total: (r.rows[0]?.['total'] as number | undefined) ?? 0,
        refundedPaisa: (r.rows[0]?.['refunded_total'] as number | undefined) ?? 0,
        page: input.page,
        pageSize: input.pageSize,
      };
    });
  }

  private returnRow(x: Record<string, unknown>): O.ReturnRow {
    return {
      id: x['id'] as string,
      returnNo: x['return_no'] as string,
      businessDate: x['business_date'] as string,
      createdAt: x['created_at'] as string,
      originalReceiptNo: (x['receipt_no'] as string | null) ?? '(not synced)',
      saleId: x['sale_id'] as string,
      kind: x['kind'] as O.ReturnRow['kind'],
      reasonCode: x['reason_code'] as string,
      reasonNote: x['reason_note'] as string,
      refundPaisa: x['refund_paisa'] as number,
      lineCount: x['line_count'] as number,
    };
  }

  async return(id: string): Promise<O.ReturnDetail | null> {
    return this.read(async (db) => {
      const h = await db.query(
        'SELECT r.*, s.receipt_no FROM store_returns r LEFT JOIN store_sales s ON s.id = r.sale_id WHERE r.id = $1',
        [id],
      );
      if (!h.rows[0]) return null;
      const items = await db.query(
        'SELECT * FROM store_return_items WHERE return_id = $1 ORDER BY line_no',
        [id],
      );
      const allocs = await db.query(
        'SELECT return_item_id, batch_no, expiry_date, quantity_base FROM store_return_allocations WHERE return_id = $1 ORDER BY expiry_date, batch_no',
        [id],
      );
      return {
        ...this.returnRow(h.rows[0] as Record<string, unknown>),
        lines: items.rows.map((i: Record<string, unknown>) => ({
          lineNo: i['line_no'] as number,
          productName: [i['brand_name'], i['strength'], i['dosage_form']].filter(Boolean).join(' '),
          unitLabel: i['unit_label'] as string,
          quantity: i['quantity'] as number,
          baseQuantity: i['base_quantity'] as number,
          baseUnitPlural: i['base_unit_plural'] as string,
          unitPricePaisa: i['unit_price_paisa'] as number,
          refundPaisa: i['refund_paisa'] as number,
          condition: i['condition'] as string,
          stockAction: i['stock_action'] as string,
          batches: allocs.rows
            .filter((a: Record<string, unknown>) => a['return_item_id'] === i['id'])
            .map((a: Record<string, unknown>) => ({
              batchNo: a['batch_no'] as string,
              expiryDate: a['expiry_date'] as string,
              quantityBase: a['quantity_base'] as number,
            })),
        })),
        quarantine: (await this.quarantineIn(db, 'WHERE l.return_id = $1', [id], 200, 0)).items,
      };
    });
  }

  private async quarantineIn(
    db: pg.PoolClient,
    where: string,
    params: unknown[],
    limit: number,
    skip: number,
  ): Promise<{ items: O.QuarantineRow[]; total: number }> {
    const n = params.length;
    const r = await db.query(
      `SELECT l.*, r.return_no, ${PNAME('p')} AS name, p.base_unit_plural, b.batch_no, b.expiry_date,
              l.quantity_base - coalesce((SELECT sum(d.quantity_base) FROM store_quarantine_dispositions d WHERE d.lot_id = l.id), 0) AS held,
              coalesce((SELECT json_agg(json_build_object('decision', d.decision, 'quantityBase', d.quantity_base, 'note', d.note,
                        'decidedAt', d.decided_at) ORDER BY d.decided_at) FROM store_quarantine_dispositions d WHERE d.lot_id = l.id), '[]') AS dispositions,
              count(*) OVER () AS total
         FROM store_quarantine_lots l
         LEFT JOIN store_returns r ON r.id = l.return_id
         LEFT JOIN store_products p ON p.id = l.product_id
         LEFT JOIN store_stock_batches b ON b.id = l.batch_id
        ${where}
        ORDER BY l.created_at DESC, l.id LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...params, limit, skip],
    );
    return {
      total: (r.rows[0]?.['total'] as number | undefined) ?? 0,
      items: r.rows.map((x: Record<string, unknown>) => ({
        lotId: x['id'] as string,
        returnId: x['return_id'] as string,
        returnNo: (x['return_no'] as string | null) ?? '',
        productName: (x['name'] as string | null) ?? 'Unknown medicine',
        baseUnitPlural: (x['base_unit_plural'] as string | null) ?? '',
        batchNo: (x['batch_no'] as string | null) ?? '',
        expiryDate: (x['expiry_date'] as string | null) ?? '',
        quantityBase: x['quantity_base'] as number,
        heldBase: Number(x['held']),
        condition: x['condition'] as string,
        serialized: x['serialized'] === 1,
        createdAt: x['created_at'] as string,
        dispositions: (x['dispositions'] as O.QuarantineRow['dispositions']).map((d) => ({
          ...d,
          quantityBase: Number(d.quantityBase),
        })),
      })),
    };
  }

  async quarantine(input: {
    filter: 'held' | 'all';
    page: number;
    pageSize: number;
  }): Promise<O.Page<O.QuarantineRow>> {
    return this.read(async (db) => {
      const where =
        input.filter === 'held'
          ? 'WHERE l.quantity_base > coalesce((SELECT sum(d.quantity_base) FROM store_quarantine_dispositions d WHERE d.lot_id = l.id), 0)'
          : '';
      const r = await this.quarantineIn(
        db,
        where,
        [],
        input.pageSize,
        offset(input.page, input.pageSize),
      );
      return { ...r, page: input.page, pageSize: input.pageSize };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Sync and data health
  // -------------------------------------------------------------------------------------------

  async sync(): Promise<O.SyncOverview> {
    const status = await this.status();
    return this.read(async (db) => {
      const inst = (
        await db.query<{
          accepted_through_seq: number;
          snapshot_through_seq: number;
          last_batch_at: Date | null;
        }>(
          'SELECT accepted_through_seq, snapshot_through_seq, last_batch_at FROM sync_installation',
        )
      ).rows[0];
      const dev = (
        await db.query<{
          name: string;
          status: string;
          enrolled_at: Date;
          last_seen_at: Date | null;
        }>(
          'SELECT name, status, enrolled_at, last_seen_at FROM sync_devices ORDER BY enrolled_at DESC LIMIT 1',
        )
      ).rows[0];
      const rec = (
        await db.query<{
          checked_at: Date;
          matched: boolean;
          through_seq: number;
          differences: NonNullable<O.SyncOverview['lastReconciliation']>['differences'];
          cloud_problems: string[];
        }>(
          'SELECT checked_at, matched, through_seq, differences, cloud_problems FROM sync_reconciliations ORDER BY id DESC LIMIT 1',
        )
      ).rows[0];
      const counts = (
        await db.query<{ issues: number; rejected: number }>(
          'SELECT (SELECT count(*) FROM sync_integrity_issues)::bigint AS issues, (SELECT count(*) FROM sync_rejected_events)::bigint AS rejected',
        )
      ).rows[0]!;
      return {
        ...status,
        device: dev
          ? {
              name: dev.name,
              status: dev.status,
              enrolledAt: dev.enrolled_at.toISOString(),
              lastSeenAt: dev.last_seen_at?.toISOString() ?? null,
            }
          : null,
        acceptedThroughSeq: inst?.accepted_through_seq ?? 0,
        snapshotThroughSeq: inst?.snapshot_through_seq ?? 0,
        lastBatchAt: inst?.last_batch_at?.toISOString() ?? null,
        lastReconciliation: rec
          ? {
              checkedAt: rec.checked_at.toISOString(),
              matched: rec.matched,
              throughSeq: rec.through_seq,
              differences: rec.differences,
              cloudProblems: rec.cloud_problems,
            }
          : null,
        integrityIssues: counts.issues,
        rejectedEvents: counts.rejected,
      };
    });
  }
}
