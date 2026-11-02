/** Diagnostic (opt-in: IMPORT_SPLIT=1): row-save time vs commit (disk flush) time by batch size. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { initLocalDatabase } from '../db/local-database';
import { transaction } from '../db/query';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import { CatalogService } from '../services/catalog';
import { loadTestCatalog, testCatalogProduct } from '../services/test-catalog';

describe.skipIf(process.env['IMPORT_SPLIT'] !== '1')('import split', () => {
  it('measures', () => {
    const file = loadTestCatalog(join(__dirname, '../../../test-data/drap-catalog.json'))!;
    for (const [B, sync] of [[500, '']] as const) {
      const dir = mkdtempSync(join(tmpdir(), 'pp-split-'));
      const h = initLocalDatabase(dir, SQLITE_MIGRATIONS);
      const db = h.db!;
      if (sync) db.exec(`PRAGMA synchronous=${sync}`);
      if (process.env['CACHE']) db.exec(`PRAGMA cache_size=${process.env['CACHE']}`);
      db.exec(
        "INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at) VALUES ('00000000-0000-4000-8000-0000000000aa','owner','Owner','admin','x','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')",
      );
      const ctx = {
        actor: {
          id: '00000000-0000-4000-8000-0000000000aa',
          username: 'owner',
          displayName: 'Owner',
          role: 'admin' as const,
        },
        now: new Date(),
      };
      const cat = new CatalogService(db, () => '2026-11-02');
      const N = 20000;
      let lap = performance.now();
      let save = 0,
        commit = 0;
      const errs = new Map<string, number>();
      const t0 = performance.now();
      for (let i = 0; i < N; i += B) {
        let a = 0,
          b = 0;
        const c0 = performance.now();
        transaction(db, () => {
          a = performance.now();
          for (const row of file.rows.slice(i, i + B)) {
            try {
              cat.saveProduct(ctx, testCatalogProduct(row));
            } catch (e) {
              errs.set(String(e).slice(0, 90), (errs.get(String(e).slice(0, 90)) ?? 0) + 1);
            }
          }
          b = performance.now();
        });
        void c0;
        commit += performance.now() - b;
        if ((i + B) % 4000 === 0) {
          console.log(
            JSON.stringify({ upTo: i + B, lastChunkMs: Math.round(performance.now() - lap) }),
          );
          lap = performance.now();
        }
        save += b - a;
      }
      console.log(
        JSON.stringify({
          B,
          sync: sync || 'FULL',
          totalMs: Math.round(performance.now() - t0),
          saveMs: Math.round(save),
          commitMs: Math.round(commit),
          perRowSaveMs: +(save / N).toFixed(2),
        }),
      );
      console.log(
        JSON.stringify({
          products: (db.prepare('SELECT count(*) AS n FROM products').get() as { n: number }).n,
          errs: [...errs].slice(0, 5),
        }),
      );
      h.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
