import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DATABASE_FILE_NAME, defaultBackupDir } from '../db/local-database';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import { openLocalDatabase } from '../db/sqlite';
import { InsecureDevSecretStore } from '../services/cloud/secret-store';
import {
  BackupService,
  runPortableInWorker,
  runSnapshotInWorker,
} from '../services/backup/backup-service';
import { makeBackend, pinClockHighWater } from '../test/fixtures';

/**
 * M4B backup benchmark on the realistic 6,000-medicine database produced by catalog-perf
 * (opt-in: PERF=1 PERF_DB_DIR=<dir with data/pharmapro.sqlite>). Times a worker-thread backup,
 * the encrypted second copy and the restore test, and checkout latency WHILE the backup runs.
 */
const dir = process.env['PERF_DB_DIR'];
const RUN = process.env['PERF'] === '1' && !!dir;
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};

describe.skipIf(!RUN)('M4B backup performance on a realistic pharmacy database', () => {
  it(
    'backs up, encrypts and restore-tests while checkout stays fast',
    { timeout: 600_000 },
    async () => {
      const source = join(dir!, 'data', DATABASE_FILE_NAME);
      expect(existsSync(source)).toBe(true);
      const root = mkdtempSync(join(tmpdir(), 'pharmapro-backupperf-'));
      const usbRoot = existsSync('/dev/shm') ? '/dev/shm' : tmpdir();
      const usb = mkdtempSync(join(usbRoot, 'pharmapro-usb-'));
      try {
        const dataDir = join(root, 'data');
        const dbPath = join(dataDir, DATABASE_FILE_NAME);
        const src = openLocalDatabase(source);
        openLocalDatabase(dbPath).close();
        rmSync(dbPath);
        src.exec(`VACUUM INTO '${dbPath.replace(/'/g, "''")}'`);
        src.close();
        const db = openLocalDatabase(dbPath);
        const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS, { db });
        pinClockHighWater(db, '2026-10-21T05:00:00Z');
        const backup = new BackupService({
          db,
          dbPath,
          stateDir: root,
          backupDir: defaultBackupDir(dataDir),
          migrations: SQLITE_MIGRATIONS,
          appVersion: 'perf',
          now: () => new Date('2026-10-21T05:00:00Z'),
          runSnapshot: runSnapshotInWorker,
          runPortable: runPortableInWorker,
          secrets: new InsecureDevSecretStore(),
        });
        const admin = db
          .prepare("SELECT id, username FROM users WHERE role = 'admin' LIMIT 1")
          .get() as { id: string; username: string };
        await t.ok('signIn', { username: admin.username, password: 'password-1' });
        db.prepare('UPDATE backup_settings SET extra_directory = ? WHERE id = 1').run(usb);
        // Set the passphrase directly through the service (no session needed here).
        await backup.setPassphrase(
          { id: admin.id, username: admin.username, displayName: 'perf', role: 'admin' },
          'perf recovery passphrase',
        );
        const product = db
          .prepare(
            `SELECT u.product_id AS productId, u.id AS unitId, u.price_paisa AS price FROM product_units u
              JOIN products p ON p.id = u.product_id AND p.is_active = 1
             WHERE u.is_sellable = 1 AND u.is_active = 1 AND u.price_paisa > 0
               AND (SELECT coalesce(sum(b.quantity_base), 0) FROM stock_balances b JOIN stock_batches sb ON sb.id = b.batch_id
                     WHERE b.product_id = u.product_id AND sb.expiry_date > '2027-01-01') >= u.base_units_per_unit * 50
             LIMIT 1`,
          )
          .get() as { productId: string; unitId: string; price: number } | undefined;
        expect(product, 'a sellable product with stock').toBeDefined();
        expect(t.backend.sessions.current(), 'signed in').not.toBeNull();
        const during: number[] = [];
        const t0 = performance.now();
        const running = backup.backupNow('manual', null);
        let done = false;
        void running.finally(() => (done = true));
        while (!done) {
          const s = performance.now();
          const r = await t.call('completeSale', {
            saleId: randomUUID(),
            lines: [
              {
                productId: product!.productId,
                unitId: product!.unitId,
                quantity: 1,
                unitPricePaisa: product!.price,
              },
            ],
            payment: { method: 'cash', tenderedPaisa: product!.price },
            expectedTotalPaisa: product!.price,
          });
          expect(r.ok, JSON.stringify(r)).toBe(true);
          during.push(performance.now() - s);
          await new Promise((r) => setTimeout(r, 20));
        }
        const entry = await running;
        const backupMs = performance.now() - t0;
        const t1 = performance.now();
        const test = await backup.testRestore(entry.file);
        const restoreTestMs = performance.now() - t1;
        const result = {
          dbMB: Math.round((entry.sizeBytes / 1_048_576) * 10) / 10,
          backupWithEncryptedCopyMs: Math.round(backupMs),
          restoreTestMs: Math.round(restoreTestMs),
          restoreTestOk: test.ok,
          extra: backup.status().extra,
          salesDuringBackup: during.length,
          checkoutDuringBackupP50: pct(during, 50),
          checkoutDuringBackupP95: pct(during, 95),
          checkoutDuringBackupMax: during.length ? Math.round(Math.max(...during)) : null,
        };
        console.info(JSON.stringify(result, null, 2));
        expect(entry.check.ok).toBe(true);
        expect(test.ok).toBe(true);
        db.close();
      } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(usb, { recursive: true, force: true });
      }
    },
  );
});
