/**
 * M3A performance (opt-in): PERF=1 PERF_DB_DIR=<dir> TEST_DATABASE_URL=… vitest run sync-perf
 *
 * Uses the large database written by catalog-perf (PERF_DB_DIR: ~6,000 medicines, ~15,000 batches,
 * ~23,000 movements, 1,000 sales, ~16,000 audit rows). A copy is turned back into a v5 database
 * (sync tables removed) and upgraded again, which times the initial snapshot exactly as an
 * existing pharmacy would experience it. Then the whole history is uploaded to a real cloud while
 * checkout keeps selling, and memory is sampled. Results go to PERF_OUT (JSON) when set.
 */
import { appendFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../../../api/src/app';
import { loadConfig } from '../../../../api/src/config';
import { SyncService } from '../../../../api/src/sync/service';
import { freshDatabase } from '../../../../api/src/sync/test-db';
import { migrate } from '../db/migrate';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import { openLocalDatabase } from '../db/sqlite';
import { makeBackend } from '../test/fixtures';

const dir = process.env['PERF_DB_DIR'];
const RUN = process.env['PERF'] === '1' && !!dir && !!process.env['TEST_DATABASE_URL'];

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};

describe.skipIf(!RUN)('M3A sync performance with a realistic pharmacy history', () => {
  it('snapshots, uploads and reconciles the full history while checkout stays fast', async () => {
    const source = join(dir!, 'data', 'pharmapro.sqlite');
    expect(existsSync(source)).toBe(true);
    const work = mkdtempSync(join(tmpdir(), 'pharmapro-syncperf-'));
    const file = join(work, 'pharmapro.sqlite');
    const db0 = openLocalDatabase(source);
    db0.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    db0.close();
    const db = openLocalDatabase(file);

    // Back to schema v5 (as an M2B-2 installation), then upgrade: time the snapshot.
    const triggers = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync_%'")
      .all() as Array<{ name: string }>;
    for (const t of triggers) db.exec(`DROP TRIGGER ${t.name}`);
    db.exec(
      // Later migrations (0007 backup settings, 0009 journal archive) are rolled back too.
      "DROP TABLE IF EXISTS sync_journal_archive; DROP TABLE IF EXISTS backup_settings; DROP TABLE sync_journal; DROP TABLE sync_state; DELETE FROM sqlite_sequence WHERE name IN ('sync_journal', 'sync_journal_archive'); DELETE FROM schema_migrations WHERE version >= 6",
    );
    const t0 = performance.now();
    migrate(db, SQLITE_MIGRATIONS);
    const snapshotMs = performance.now() - t0;
    const events = (db.prepare('SELECT count(*) AS n FROM sync_journal').get() as { n: number }).n;

    const cloudDb = await freshDatabase();
    const app = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }), pool: cloudDb.pool });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS, { db });
    try {
      await t.ok('signIn', { username: 'owner', password: 'password-1' });
      const { code } = await new SyncService(cloudDb.pool).createPairingCode();
      await t.ok('enrollSyncDevice', { apiUrl: url, pairingCode: code, deviceName: 'perf' });

      // A product with stock to sell while the upload runs.
      const stock = await t.ok('listProductStock', {
        query: '',
        filter: 'in_stock',
        limit: 500,
      } as never);
      const item = (
        stock as unknown as { items: Array<{ productId: string; eligibleBase: number }> }
      ).items.reduce((best, i) => (i.eligibleBase > best.eligibleBase ? i : best));
      const sellable = db
        .prepare(
          'SELECT product_id, id AS unit_id, price_paisa FROM product_units WHERE product_id = ? AND base_units_per_unit = 1 AND price_paisa IS NOT NULL',
        )
        .get(item.productId) as { product_id: string; unit_id: string; price_paisa: number };
      await t.ok('recordOpeningStock', {
        requestId: randomUUID(),
        productId: sellable.product_id,
        unitId: sellable.unit_id,
        quantity: 100_000,
        batchNo: 'PERF-SELL',
        expiryDate: '2029-12-31',
        unitCostPaisa: 1,
        sourceNote: 'perf',
      });

      let peakRss = 0;
      let peakHeap = 0;
      const sampler = setInterval(() => {
        const m = process.memoryUsage();
        peakRss = Math.max(peakRss, m.rss);
        peakHeap = Math.max(peakHeap, m.heapUsed);
      }, 20);
      const baseRss = process.memoryUsage().rss;

      const saleMs: number[] = [];
      let uploading = true;
      const started = performance.now();
      const upload = (async () => {
        for (let i = 0; i < 1000; i++) {
          const s = await t.ok('syncNow');
          if (process.env['PERF_TRACE'])
            appendFileSync(
              process.env['PERF_TRACE'],
              `run ${i} acked ${s.ackedSeq} latest ${s.latestSeq} ${Math.round(performance.now() - started)} ms sales ${saleMs.length}\n`,
            );
          // Checkout keeps adding a few changes; the backlog is what is measured.
          if (s.pendingEvents === 0 || s.initialSync?.complete) break;
          if (s.phase !== 'idle') throw new Error(`sync stopped: ${s.lastError}`);
        }
        uploading = false;
      })();
      // Checkout during the upload (each sale is one IPC call, timed end to end).
      while (uploading) {
        const s0 = performance.now();
        await t.ok('completeSale', {
          saleId: randomUUID(),
          lines: [
            {
              productId: sellable.product_id,
              unitId: sellable.unit_id,
              quantity: 1,
              unitPricePaisa: sellable.price_paisa,
            },
          ],
          payment: { method: 'cash', tenderedPaisa: sellable.price_paisa },
          expectedTotalPaisa: sellable.price_paisa,
        });
        saleMs.push(performance.now() - s0);
        await new Promise((r) => setTimeout(r, 25));
      }
      await upload;
      const uploadMs = performance.now() - started;
      for (let i = 0; i < 10 && (await t.ok('syncNow')).pendingEvents! > 0; i++);
      clearInterval(sampler);
      const done = await t.ok('syncNow');
      const r0 = performance.now();
      const rec = await t.ok('reconcileSync');
      const reconcileMs = performance.now() - r0;

      const result = {
        snapshot: { events, ms: Math.round(snapshotMs) },
        upload: {
          events: done.ackedSeq,
          ms: Math.round(uploadMs),
          eventsPerSecond: Math.round((done.ackedSeq! / uploadMs) * 1000),
          batches: (
            await cloudDb.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM sync_batches')
          ).rows[0]!.n,
        },
        checkoutDuringUpload: {
          sales: saleMs.length,
          p50: pct(saleMs, 50),
          p95: pct(saleMs, 95),
          max: pct(saleMs, 100),
        },
        memory: {
          rssBaseMB: Math.round(baseRss / 1e6),
          rssPeakMB: Math.round(peakRss / 1e6),
          heapPeakMB: Math.round(peakHeap / 1e6),
        },
        reconcile: { ms: Math.round(reconcileMs), matched: rec.lastReconciliation?.matched },
      };
      console.info(JSON.stringify(result, null, 2));
      if (process.env['PERF_OUT'])
        writeFileSync(process.env['PERF_OUT'], JSON.stringify(result, null, 2));
      expect(done.pendingEvents).toBe(0);
      expect(rec.lastReconciliation?.matched).toBe(true);
      expect(result.checkoutDuringUpload.p95).toBeLessThan(150);
    } finally {
      await app.close();
      await cloudDb.drop();
      db.close();
      rmSync(work, { recursive: true, force: true });
    }
  }, 900_000);
});
