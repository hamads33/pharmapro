import type {
  ReorderList,
  ReorderSuggestion,
  ReportPeriod,
  ReportsOverview,
} from '@pharmapro/contracts';
import { all, one } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';

/**
 * Local reports (redesign): figures computed only from this branch's saved records (sales,
 * returns, stock). Dates are business dates (Pakistan time). Nothing is estimated: a period
 * without sales shows zeros, and the cloud is never consulted.
 */
const DAY = 86_400_000;
const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export class ReportsService {
  constructor(
    private readonly db: LocalDatabase,
    private readonly today: () => string,
  ) {}

  /**
   * Inclusive [from, to] business-date range: a preset period ending today, or a custom range
   * (its end is never later than today).
   */
  static range(
    period: ReportPeriod,
    today: string,
    custom?: { from: string | null; to: string | null },
  ): { from: string; to: string; days: number } {
    switch (period) {
      case 'custom': {
        const to = custom?.to && custom.to < today ? custom.to : today;
        const from = custom?.from && custom.from <= to ? custom.from : to;
        return { from, to, days: Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1 };
      }
      case 'today':
        return { from: today, to: today, days: 1 };
      case 'week':
        return { from: addDays(today, -6), to: today, days: 7 };
      case 'month':
        return { from: addDays(today, -29), to: today, days: 30 };
      case 'year':
        return { from: `${today.slice(0, 4)}-01-01`, to: today, days: 0 };
    }
  }

  private totals(from: string, to: string) {
    return one<{ n: number; total: number }>(
      this.db,
      'SELECT count(*) AS n, coalesce(sum(total_paisa), 0) AS total FROM sales WHERE business_date BETWEEN ? AND ?',
      from,
      to,
    )!;
  }

  overview(
    input: ReportPeriod | { period: ReportPeriod; from?: string | null; to?: string | null },
  ): ReportsOverview {
    const q = typeof input === 'string' ? { period: input } : input;
    const period = q.period;
    const today = this.today();
    const { from, to } = ReportsService.range(period, today, {
      from: q.from ?? null,
      to: q.to ?? null,
    });
    const span = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(from, -span);
    const cur = this.totals(from, to);
    const prev = this.totals(prevFrom, prevTo);
    const refunds = one<{ n: number; total: number }>(
      this.db,
      'SELECT count(*) AS n, coalesce(sum(refund_paisa), 0) AS total FROM returns WHERE business_date BETWEEN ? AND ?',
      from,
      to,
    )!;

    // Chart: days (last 14 for "today", the period's days otherwise) or months for a year.
    const series: ReportsOverview['series'] = [];
    // Months for a year or a custom range longer than about two months; days otherwise.
    if (period === 'year' || (period === 'custom' && span > 62)) {
      const byMonth = new Map(
        all<{ m: string; total: number; n: number }>(
          this.db,
          `SELECT substr(business_date, 1, 7) AS m, sum(total_paisa) AS total, count(*) AS n FROM sales
            WHERE business_date BETWEEN ? AND ? GROUP BY m`,
          from,
          to,
        ).map((r) => [r.m, r]),
      );
      const refundByMonth = new Map(
        all<{ m: string; total: number }>(
          this.db,
          `SELECT substr(business_date, 1, 7) AS m, sum(refund_paisa) AS total FROM returns
            WHERE business_date BETWEEN ? AND ? GROUP BY m`,
          from,
          to,
        ).map((r) => [r.m, r.total]),
      );
      const months: string[] = [];
      if (period === 'year')
        for (let i = 0; i < 12; i++)
          months.push(`${today.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`);
      else
        for (let y = Number(from.slice(0, 4)), mo = Number(from.slice(5, 7)); ;) {
          const m = `${y}-${String(mo).padStart(2, '0')}`;
          months.push(m);
          if (m >= to.slice(0, 7)) break;
          mo += 1;
          if (mo > 12) {
            mo = 1;
            y += 1;
          }
        }
      for (const m of months) {
        const label = MONTHS[Number(m.slice(5, 7)) - 1]!;
        series.push({
          label: period === 'year' ? label : `${label} ${m.slice(2, 4)}`,
          date: `${m}-01`,
          revenuePaisa: byMonth.get(m)?.total ?? 0,
          refundsPaisa: refundByMonth.get(m) ?? 0,
          salesCount: byMonth.get(m)?.n ?? 0,
        });
      }
    } else {
      // "Today" shows the last 14 days for context; other ranges show exactly their days.
      const end = period === 'today' ? today : to;
      const days = period === 'today' ? 14 : span;
      const start = addDays(end, -(days - 1));
      const byDay = new Map(
        all<{ d: string; total: number; n: number }>(
          this.db,
          `SELECT business_date AS d, sum(total_paisa) AS total, count(*) AS n FROM sales
            WHERE business_date BETWEEN ? AND ? GROUP BY d`,
          start,
          end,
        ).map((r) => [r.d, r]),
      );
      const refundByDay = new Map(
        all<{ d: string; total: number }>(
          this.db,
          `SELECT business_date AS d, sum(refund_paisa) AS total FROM returns
            WHERE business_date BETWEEN ? AND ? GROUP BY d`,
          start,
          end,
        ).map((r) => [r.d, r.total]),
      );
      for (let i = 0; i < days; i++) {
        const d = addDays(start, i);
        series.push({
          label: `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`,
          date: d,
          revenuePaisa: byDay.get(d)?.total ?? 0,
          refundsPaisa: refundByDay.get(d) ?? 0,
          salesCount: byDay.get(d)?.n ?? 0,
        });
      }
    }

    const topProducts = all<{
      product_id: string;
      name: string;
      generic_name: string | null;
      qty: number;
      plural: string;
      revenue: number;
    }>(
      this.db,
      `SELECT i.product_id, i.brand_name || ' ' || i.strength AS name, max(i.generic_name) AS generic_name,
              sum(i.base_quantity) AS qty, max(i.base_unit_plural) AS plural, sum(i.line_total_paisa) AS revenue
         FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE s.business_date BETWEEN ? AND ?
        GROUP BY i.product_id ORDER BY revenue DESC LIMIT 8`,
      from,
      to,
    ).map((r) => ({
      productId: r.product_id,
      name: r.name.trim(),
      genericName: r.generic_name,
      quantityBase: r.qty,
      basePlural: r.plural,
      revenuePaisa: r.revenue,
      onHandBase:
        one<{ n: number }>(
          this.db,
          'SELECT coalesce(sum(quantity_base), 0) AS n FROM stock_balances WHERE product_id = ?',
          r.product_id,
        )?.n ?? 0,
    }));

    const recent = all<{
      id: string;
      receipt_no: string;
      display_name: string;
      total_paisa: number;
      completed_at: string;
      line_count: number;
      returned: number;
    }>(
      this.db,
      `SELECT s.id, s.receipt_no, u.display_name, s.total_paisa, s.completed_at, s.line_count,
              EXISTS (SELECT 1 FROM returns r WHERE r.sale_id = s.id) AS returned
         FROM sales s JOIN users u ON u.id = s.cashier_id ORDER BY s.completed_at DESC LIMIT 6`,
    ).map((r) => ({
      saleId: r.id,
      receiptNo: r.receipt_no,
      cashierName: r.display_name,
      totalPaisa: r.total_paisa,
      completedAt: r.completed_at,
      lineCount: r.line_count,
      returned: r.returned === 1,
    }));

    const soon = addDays(today, 90);
    const stock = {
      activeProducts: one<{ n: number }>(
        this.db,
        'SELECT count(*) AS n FROM products WHERE is_active = 1',
      )!.n,
      lowStock: one<{ n: number }>(
        this.db,
        `SELECT count(*) AS n FROM products p
          WHERE p.is_active = 1 AND p.low_stock_threshold_base IS NOT NULL
            AND (SELECT coalesce(sum(quantity_base), 0) FROM stock_balances b WHERE b.product_id = p.id) <= p.low_stock_threshold_base`,
      )!.n,
      nearExpiryBatches: one<{ n: number }>(
        this.db,
        `SELECT count(*) AS n FROM stock_batches s JOIN stock_balances b ON b.batch_id = s.id
          WHERE b.quantity_base > 0 AND s.expiry_date >= ? AND s.expiry_date <= ?`,
        today,
        soon,
      )!.n,
      expiredBatches: one<{ n: number }>(
        this.db,
        `SELECT count(*) AS n FROM stock_batches s JOIN stock_balances b ON b.batch_id = s.id
          WHERE b.quantity_base > 0 AND s.expiry_date < ?`,
        today,
      )!.n,
    };

    const byCashier = all<{ name: string; n: number; total: number }>(
      this.db,
      `SELECT u.display_name AS name, count(*) AS n, sum(s.total_paisa) AS total
         FROM sales s JOIN users u ON u.id = s.cashier_id WHERE s.business_date BETWEEN ? AND ?
        GROUP BY s.cashier_id ORDER BY total DESC`,
      from,
      to,
    ).map((r) => ({ name: r.name, salesCount: r.n, revenuePaisa: r.total }));

    return {
      period,
      from,
      to,
      salesCount: cur.n,
      revenuePaisa: cur.total,
      previousRevenuePaisa: prev.total,
      previousSalesCount: prev.n,
      returnsCount: refunds.n,
      refundsPaisa: refunds.total,
      averageBillPaisa: cur.n ? Math.round(cur.total / cur.n) : 0,
      series,
      topProducts,
      recent,
      stock,
      byCashier,
    };
  }

  /**
   * What to buy next. A medicine is listed when it is out of stock, at or below its reorder
   * level, or would run out within 14 days at the last 30 days' rate. The suggested quantity
   * covers 30 days of sales (and at least twice the reorder level) minus what is on hand.
   */
  reorder(): ReorderList {
    const today = this.today();
    const from = addDays(today, -29);
    const rows = all<{
      id: string;
      name: string;
      generic: string | null;
      plural: string;
      threshold: number | null;
      on_hand: number;
      sold: number;
    }>(
      this.db,
      `SELECT p.id, trim(p.brand_name || ' ' || p.strength || ' ' || p.dosage_form) AS name,
              p.generic_name AS generic, p.base_unit_plural AS plural, p.low_stock_threshold_base AS threshold,
              (SELECT coalesce(sum(b.quantity_base), 0) FROM stock_balances b WHERE b.product_id = p.id) AS on_hand,
              (SELECT coalesce(sum(i.base_quantity), 0) FROM sale_items i JOIN sales s ON s.id = i.sale_id
                WHERE i.product_id = p.id AND s.business_date BETWEEN ? AND ?) AS sold
         FROM products p WHERE p.is_active = 1`,
      from,
      today,
    );
    const items: ReorderSuggestion[] = [];
    for (const r of rows) {
      const daily = r.sold / 30;
      const cover = daily > 0 ? Math.round((r.on_hand / daily) * 10) / 10 : null;
      const below = r.threshold !== null && r.on_hand <= r.threshold;
      const runningLow = cover !== null && cover < 14;
      const out = r.on_hand <= 0 && (r.sold > 0 || r.threshold !== null);
      if (!out && !below && !runningLow) continue;
      const target = Math.max(Math.ceil(daily * 30), (r.threshold ?? 0) * 2, 1);
      const suggested = Math.max(1, target - Math.max(0, r.on_hand));
      const last = one<{ supplier: string; cost: number; qty: number }>(
        this.db,
        `SELECT s.name AS supplier, i.line_cost_paisa AS cost, i.base_quantity AS qty
           FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id JOIN suppliers s ON s.id = p.supplier_id
          WHERE i.product_id = ? ORDER BY p.invoice_date DESC, p.posted_at DESC LIMIT 1`,
        r.id,
      );
      const perBase = last ? last.cost / last.qty : null;
      items.push({
        productId: r.id,
        name: r.name,
        genericName: r.generic,
        basePlural: r.plural,
        onHandBase: r.on_hand,
        thresholdBase: r.threshold,
        soldLast30Base: r.sold,
        daysOfCover: cover,
        suggestedBase: suggested,
        reason: out ? 'out_of_stock' : below ? 'below_threshold' : 'running_low',
        lastSupplier: last?.supplier ?? null,
        lastCostPerBasePaisa: perBase === null ? null : Math.round(perBase * 100) / 100,
        estimatedCostPaisa: perBase === null ? null : Math.round(perBase * suggested),
      });
    }
    const rank = { out_of_stock: 0, below_threshold: 1, running_low: 2 } as const;
    items.sort(
      (a, b) =>
        (a.lastSupplier ?? '\uffff').localeCompare(b.lastSupplier ?? '\uffff') ||
        rank[a.reason] - rank[b.reason] ||
        a.name.localeCompare(b.name),
    );
    return {
      items,
      estimatedTotalPaisa: items.reduce((n, i) => n + (i.estimatedCostPaisa ?? 0), 0),
    };
  }
}
