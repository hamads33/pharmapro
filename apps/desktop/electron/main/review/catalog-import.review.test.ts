/**
 * Benchmark (opt-in: IMPORT_BENCH=1): the full DRAP catalogue import (test-data edition) into a
 * FILE-backed database with production pragmas, through the real CatalogService. Prints total
 * time, rows/s, phase split (parse vs save) and checks correctness (counts, duplicate rules).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { initLocalDatabase } from '../db/local-database';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import { CatalogService } from '../services/catalog';
import { importTestCatalog, loadTestCatalog, testCatalogProduct } from '../services/test-catalog';

const RUN = process.env['IMPORT_BENCH'] === '1';
const FILE = join(__dirname, '../../../test-data/drap-catalog.json');

describe.skipIf(!RUN)('DRAP catalogue import benchmark', () => {
  it('imports the full catalogue', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pp-import-'));
    try {
      const handle = initLocalDatabase(dir, SQLITE_MIGRATIONS);
      const db = handle.db!;
      db.exec(
        "INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at) VALUES ('00000000-0000-4000-8000-0000000000aa', 'owner', 'Owner', 'admin', 'x', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
      );
      const ctx = {
        actor: {
          id: '00000000-0000-4000-8000-0000000000aa',
          username: 'owner',
          displayName: 'Owner',
          role: 'admin' as const,
        },
        now: new Date('2026-11-02T05:00:00Z'),
      };
      const t0 = performance.now();
      const file = loadTestCatalog(FILE)!;
      const tLoad = performance.now() - t0;
      const t1 = performance.now();
      for (const r of file.rows) testCatalogProduct(r);
      const tParse = performance.now() - t1;
      const catalog = new CatalogService(db, () => '2026-11-02');
      const t2 = performance.now();
      const r = await importTestCatalog(db, catalog, ctx, file);
      const tImport = performance.now() - t2;
      const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
      const out = {
        rows: file.rows.length,
        imported: r.imported,
        skipped: r.skipped,
        loadMs: Math.round(tLoad),
        parseOnlyMs: Math.round(tParse),
        importMs: Math.round(tImport),
        rowsPerSecond: Math.round((r.imported / tImport) * 1000),
        products: n('SELECT count(*) AS n FROM products'),
        journal: n('SELECT count(*) AS n FROM sync_journal'),
        audit: n('SELECT count(*) AS n FROM audit_log'),
        rssMb: Math.round(process.memoryUsage().rss / 1e6),
      };
      console.table(out);
      expect(r.imported + r.skipped).toBe(file.rows.length);
      expect(out.products).toBe(r.imported);
      handle.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
