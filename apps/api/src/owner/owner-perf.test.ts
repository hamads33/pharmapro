import { describe, expect, it } from 'vitest';
import { SyncService } from '../sync/service';
import { freshDatabase } from '../sync/test-db';
import { buildFixture, ingestFixture } from './fixture';
import { OwnerReports, karachiToday } from './reports';

/**
 * M3B owner-report benchmark on a large synchronized history (opt-in: PERF=1 + TEST_DATABASE_URL).
 * Sizes via PERF_PRODUCTS / PERF_DAYS / PERF_SALES_PER_DAY. Prints p50/p95 per endpoint.
 */
const RUN = process.env['PERF'] === '1' && !!process.env['TEST_DATABASE_URL'];
const products = Number(process.env['PERF_PRODUCTS'] ?? 3000);
const days = Number(process.env['PERF_DAYS'] ?? 365);
const salesPerDay = Number(process.env['PERF_SALES_PER_DAY'] ?? 150);

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};

describe.skipIf(!RUN)('M3B owner reports on a large history', () => {
  it('answers every report within budget', { timeout: 3_600_000 }, async () => {
    const db = await freshDatabase();
    try {
      const today = karachiToday();
      let t = performance.now();
      const fx = buildFixture({ products, days, salesPerDay, endDate: today, seed: 11 });
      await ingestFixture(new SyncService(db.pool), fx.rows);
      await db.pool.query('ANALYZE');
      const ingestS = Math.round((performance.now() - t) / 100) / 10;
      const counts = (
        await db.pool.query<Record<string, number>>(
          `SELECT (SELECT count(*) FROM store_sales)::int AS sales,
                  (SELECT count(*) FROM store_sale_items)::int AS sale_items,
                  (SELECT count(*) FROM store_stock_movements)::int AS movements,
                  (SELECT count(*) FROM store_stock_batches)::int AS batches,
                  (SELECT count(*) FROM store_returns)::int AS returns`,
        )
      ).rows[0]!;

      const r = new OwnerReports(db.pool);
      const yearAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 364 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const monthAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const anySale = (await db.pool.query<{ id: string }>('SELECT id FROM store_sales LIMIT 1'))
        .rows[0]!.id;
      const anyProduct = (
        await db.pool.query<{ id: string }>('SELECT id FROM store_products LIMIT 1')
      ).rows[0]!.id;
      const cases: Array<[string, () => Promise<unknown>]> = [
        ['overview 30 days', () => r.overview(monthAgo, today)],
        ['overview 12 months', () => r.overview(yearAgo, today)],
        ['series daily 12 months', () => r.series(yearAgo, today, 'day')],
        ['series monthly 12 months', () => r.series(yearAgo, today, 'month')],
        [
          'sales page 1, 12 months',
          () => r.sales({ from: yearAgo, to: today, q: '', page: 1, pageSize: 25 }),
        ],
        [
          'sales last page, 12 months',
          () =>
            r.sales({
              from: yearAgo,
              to: today,
              q: '',
              page: Math.ceil(counts['sales']! / 25),
              pageSize: 25,
            }),
        ],
        [
          'sales receipt search',
          () => r.sales({ from: yearAgo, to: today, q: '00042', page: 1, pageSize: 25 }),
        ],
        ['sale detail', () => r.sale(anySale)],
        ['top medicines 12 months', () => r.topMedicines(yearAgo, today, 'revenue', 15)],
        ['products all', () => r.products({ q: '', filter: 'all', page: 1, pageSize: 25 })],
        ['products low stock', () => r.products({ q: '', filter: 'low', page: 1, pageSize: 25 })],
        ['products search', () => r.products({ q: 'amlo', filter: 'all', page: 1, pageSize: 25 })],
        ['product detail', () => r.product(anyProduct)],
        ['batches expiring', () => r.batches({ q: '', filter: 'expiring', page: 1, pageSize: 25 })],
        [
          'movements 30 days',
          () => r.movements({ from: monthAgo, to: today, kind: 'all', page: 1, pageSize: 25 }),
        ],
        [
          'purchases 12 months',
          () => r.purchases({ from: yearAgo, to: today, q: '', page: 1, pageSize: 25 }),
        ],
        [
          'returns 12 months',
          () => r.returns({ from: yearAgo, to: today, q: '', page: 1, pageSize: 25 }),
        ],
        ['quarantine held', () => r.quarantine({ filter: 'held', page: 1, pageSize: 25 })],
        ['sync overview', () => r.sync()],
      ];
      const results: Array<{ report: string; p50: number; p95: number }> = [];
      for (const [name, fn] of cases) {
        await fn(); // warm
        const xs: number[] = [];
        for (let i = 0; i < 10; i++) {
          t = performance.now();
          await fn();
          xs.push(performance.now() - t);
        }
        results.push({ report: name, p50: pct(xs, 50), p95: pct(xs, 95) });
      }
      console.info(JSON.stringify({ products, days, salesPerDay, ingestS, counts }, null, 1));
      console.info(
        results.map((x) => `${x.report.padEnd(30)} p50 ${x.p50} ms  p95 ${x.p95} ms`).join('\n'),
      );
      // Budget for an owner screen on a modest cloud server: every report under 1.5 s at p95.
      for (const x of results) expect(x.p95, x.report).toBeLessThan(1500);
    } finally {
      await db.drop();
    }
  });
});
