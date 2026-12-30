import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATABASE_FILE_NAME, defaultBackupDir, initLocalDatabase } from '../../db/local-database';
import { SQLITE_MIGRATIONS } from '../../db/migrations';
import { openLocalDatabase } from '../../db/sqlite';
import { makeBackend, productInput, signInAdmin } from '../../test/fixtures';
import type { TestBackend } from '../../test/fixtures';
import {
  BackupService,
  PENDING_RESTORE_FILE,
  runSnapshotInWorker,
  runSnapshotInline,
} from './backup-service';
import { applyPendingRestore } from './restore-apply';
import type { RestorePhase } from './restore-apply';

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanup.splice(0).reverse()) c();
});

/** A pharmacy PC layout: <userData>/data/pharmapro.sqlite and <userData>/backups. */
function pharmacy(opts: { worker?: boolean } = {}) {
  const userData = mkdtempSync(join(tmpdir(), 'pharmapro-m4a-'));
  const dataDir = join(userData, 'data');
  const dbPath = join(dataDir, DATABASE_FILE_NAME);
  const backupDir = defaultBackupDir(dataDir);
  const db = openLocalDatabase(dbPath);
  const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS, {
    db,
    backup: {
      dbPath,
      stateDir: userData,
      backupDir,
      ...(opts.worker ? { runSnapshot: runSnapshotInWorker } : {}),
    },
  });
  cleanup.push(() => {
    try {
      db.close();
    } catch {
      // closed by the test
    }
    rmSync(userData, { recursive: true, force: true });
  });
  return { t, db, userData, dataDir, dbPath, backupDir, backup: t.backend.backup! };
}

async function stock(t: TestBackend) {
  await signInAdmin(t);
  const p = productInput();
  await t.ok('saveProduct', { ...p, rack: 'Cold-01' });
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: p.id,
    unitId: p.unitIds.box,
    quantity: 50,
    batchNo: 'B-1',
    expiryDate: '2028-01-31',
    unitCostPaisa: 20_000,
    sourceNote: 'count',
  });
  return p;
}

const sell = (t: TestBackend, p: ReturnType<typeof productInput>) =>
  t.ok('completeSale', {
    saleId: randomUUID(),
    lines: [{ productId: p.id, unitId: p.unitIds.strip, quantity: 1, unitPricePaisa: 3_200 }],
    payment: { method: 'cash', tenderedPaisa: 5_000 },
    expectedTotalPaisa: 3_200,
  });

const count = (db: ReturnType<typeof openLocalDatabase>, sql: string) =>
  Number(Object.values(db.prepare(sql).get() as object)[0]);

describe('local backups (real file-backed SQLite)', () => {
  it('takes a consistent backup in a worker thread WHILE sales are being completed, outside the live folder', async () => {
    const { t, db, backup, backupDir, dataDir } = pharmacy({ worker: true });
    const p = await stock(t);
    for (let i = 0; i < 20; i++) await sell(t, p);
    const before = count(db, 'SELECT count(*) FROM sales');
    // Start the backup and keep selling while the worker copies.
    const running = backup.backupNow('manual', t.backend.sessions.current());
    let sold = 0;
    for (let i = 0; i < 30; i++) {
      await sell(t, p);
      sold++;
    }
    const entry = await running;
    const after = count(db, 'SELECT count(*) FROM sales');
    expect(after).toBe(before + sold);
    expect(entry.check.ok).toBe(true);
    expect(entry.summary!.sales).toBeGreaterThanOrEqual(before);
    expect(entry.summary!.sales).toBeLessThanOrEqual(after);
    // A committed-state copy: payments equal totals and stock equals movements inside the copy.
    expect(entry.summary!.paymentsPaisa).toBe(entry.summary!.salesTotalPaisa);
    expect(readdirSync(backupDir)).toEqual(
      expect.arrayContaining([entry.file, `${entry.file}.json`]),
    );
    expect(readdirSync(dataDir).some((f) => f.startsWith('pharmapro-backup'))).toBe(false);
    expect(entry.summary!.schemaVersion).toBe(SQLITE_MIGRATIONS.length);
    // Checkout kept working and the live ledger is intact.
    expect((await t.ok('checkStockIntegrity')).mismatches).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')(
    'keeps unencrypted backups private to the user: folder 0700 (tightened if it already existed), files 0600',
    async () => {
      const { t, backup, backupDir } = pharmacy();
      mkdirSync(backupDir, { recursive: true });
      chmodSync(backupDir, 0o755); // e.g. created by hand or by an older version
      await stock(t);
      const entry = await backup.backupNow('manual', t.backend.sessions.current());
      const mode = (p: string) => statSync(p).mode & 0o777;
      expect(mode(backupDir)).toBe(0o700);
      expect(mode(join(backupDir, entry.file))).toBe(0o600);
      expect(mode(join(backupDir, `${entry.file}.json`))).toBe(0o600);
    },
  );

  it('never keeps the sync credential (or its bytes) in a backup', async () => {
    const { t, db, backup, backupDir } = pharmacy();
    await stock(t);
    const secret = `dev:${Buffer.from('device-secret-token-XYZ123').toString('base64')}`;
    db.prepare('UPDATE sync_state SET credential = ?, pending_credential = ? WHERE id = 1').run(
      secret,
      secret,
    );
    const entry = await backup.backupNow('manual', null);
    expect(entry.credentialRemoved).toBe(true);
    const raw = readFileSync(join(backupDir, entry.file));
    expect(raw.includes(Buffer.from(secret))).toBe(false);
    expect(raw.includes(Buffer.from('device-secret-token-XYZ123'))).toBe(false);
    const copy = openLocalDatabase(join(backupDir, entry.file));
    expect(copy.prepare('SELECT credential, pending_credential FROM sync_state').get()).toEqual({
      credential: null,
      pending_credential: null,
    });
    copy.close();
    // The live database still has it.
    expect(db.prepare('SELECT credential FROM sync_state').get()).toEqual({ credential: secret });
  });

  it('restore-tests a backup in a separate temporary folder and records the result', async () => {
    const { t, backup } = pharmacy();
    const p = await stock(t);
    await sell(t, p);
    const entry = await backup.backupNow('manual', null);
    const result = await backup.testRestore(entry.file);
    expect(result).toMatchObject({
      ok: true,
      problems: [],
      schemaVersionAfter: SQLITE_MIGRATIONS.length,
    });
    expect(backup.list()[0]!.restoreTest?.ok).toBe(true);
  });

  it('detects a damaged backup (checksum and SQLite integrity) and refuses to restore it', async () => {
    const { t, backup, backupDir } = pharmacy();
    await stock(t);
    const entry = await backup.backupNow('manual', null);
    const file = join(backupDir, entry.file);
    const bytes = readFileSync(file);
    for (let i = 8192; i < 8192 + 64; i++) bytes[i] = 0xff ^ bytes[i]!; // corrupt page 3
    writeFileSync(file, bytes);
    const result = await backup.testRestore(entry.file);
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toMatch(/checksum differs/);
    await expect(
      backup.stageRestore({
        file: entry.file,
        username: 'owner',
        password: 'correct horse',
        confirm: 'RESTORE',
      }),
    ).rejects.toThrow(/failed its restore test/);
    // A truncated file is reported as not intact without reading it.
    writeFileSync(file, bytes.subarray(0, 4096));
    expect(backup.list()[0]!.intact).toBe(false);
  });

  it('discards a copy that fails its checks and reports an actionable error', async () => {
    const { t, backup, backupDir } = pharmacy();
    await stock(t);
    const broken = new BackupService({
      db: t.db,
      dbPath: ':unused:',
      stateDir: backupDir,
      backupDir,
      migrations: SQLITE_MIGRATIONS,
      appVersion: 't',
      runSnapshot: async (input) => {
        writeFileSync(input.target, 'x');
        return {
          ok: false,
          sizeBytes: 1,
          sha256: '0',
          integrity: ['*** in database main *** Page 7: btreeInitPage() returns error code 11'],
          problems: [],
          credentialRemoved: true,
          summary: null,
        };
      },
    });
    await expect(broken.backupNow('manual', null)).rejects.toThrow(
      /failed its check and was discarded/,
    );
    expect(
      existsSync(backupDir) ? readdirSync(backupDir).filter((f) => f.endsWith('.sqlite')) : [],
    ).toEqual([]);
    expect(broken.status().lastError).toMatch(/failed its check/);
    // Backup folder unusable (a file where the folder should be).
    const blocked = new BackupService({
      db: t.db,
      dbPath: join(backupDir, '..', 'data', DATABASE_FILE_NAME),
      stateDir: backupDir,
      backupDir: join(backupDir, 'not-a-folder', 'x'),
      migrations: SQLITE_MIGRATIONS,
      appVersion: 't',
      runSnapshot: runSnapshotInline,
    });
    writeFileSync(join(backupDir, 'not-a-folder'), 'file');
    await expect(blocked.backupNow('manual', null)).rejects.toThrow(
      /not available|not allowed|could not be written/,
    );
    expect(backup.status().backups).toHaveLength(0);
  });

  it('keeps only the configured number of backups, never the newest checked one, and only its own files', async () => {
    const { t, backup, backupDir } = pharmacy();
    await stock(t);
    await t.ok('saveBackupSettings', {
      enabled: true,
      intervalHours: 24,
      keepCount: 2,
      maxTotalMb: 50,
      extraDirectory: '',
    });
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(join(backupDir, 'my-notes.txt'), 'keep me');
    for (let i = 0; i < 4; i++) {
      t.setNow(`2026-10-2${1 + i}T05:00:00Z`);
      await backup.backupNow('scheduled', null);
    }
    const kept = backup.list();
    expect(kept.map((b) => b.createdAt)).toEqual([
      '2026-10-24T05:00:00.000Z',
      '2026-10-23T05:00:00.000Z',
    ]);
    expect(readdirSync(backupDir)).toContain('my-notes.txt');
    expect(readdirSync(backupDir).filter((f) => f.endsWith('.sqlite'))).toHaveLength(2);
  });

  it('schedules automatic backups by interval and copies them to an extra folder', async () => {
    const { t, backup, userData } = pharmacy();
    await stock(t);
    const extra = join(userData, 'usb');
    await t.ok('saveBackupSettings', {
      enabled: true,
      intervalHours: 6,
      keepCount: 14,
      maxTotalMb: 5120,
      extraDirectory: extra,
    });
    await t.ok('setBackupPassphrase', {
      currentPassword: 'correct horse',
      passphrase: 'blue mango river 42',
      confirm: 'blue mango river 42',
    });
    expect(backup.isDue()).toBe(true);
    await backup.tick();
    expect(backup.list()).toHaveLength(1);
    // Q-72: the copy on the extra folder is always the encrypted .ppbak, never a plain .sqlite.
    expect(readdirSync(extra).filter((f) => f.endsWith('.sqlite'))).toHaveLength(0);
    expect(readdirSync(extra).filter((f) => f.endsWith('.ppbak'))).toHaveLength(1);
    expect(backup.list()[0]!.extraCopy).toBe(
      join(extra, backup.list()[0]!.file.replace('.sqlite', '.ppbak')),
    );
    t.setNow('2026-10-21T10:59:00Z');
    expect(backup.isDue()).toBe(false);
    t.setNow('2026-10-21T11:00:00Z');
    expect(backup.isDue()).toBe(true);
    // Unavailable extra folder: the main backup still succeeds, with a warning.
    await t.ok('saveBackupSettings', {
      enabled: true,
      intervalHours: 6,
      keepCount: 14,
      maxTotalMb: 5120,
      extraDirectory: join(userData, 'usb', DATABASE_FILE_NAME.replace('.sqlite', ''), 'a'),
    });
    writeFileSync(join(userData, 'usb', 'pharmapro'), 'a file, not a folder');
    await backup.tick();
    expect(backup.list()).toHaveLength(2);
    expect(backup.status().lastError).toMatch(/extra copy failed/);
  });

  it('only administrators may back up, change settings or test; status is readable without signing in', async () => {
    const { t } = pharmacy();
    await stock(t);
    await t.ok('createUser', {
      username: 'cashier1',
      displayName: 'Cashier',
      role: 'cashier',
      password: 'cashier pass 1',
      confirmPassword: 'cashier pass 1',
    });
    await t.ok('signOut');
    expect((await t.call('getBackupStatus')).ok).toBe(true);
    expect((await t.call('runBackupNow')).ok).toBe(false);
    await t.ok('signIn', { username: 'cashier1', password: 'cashier pass 1' });
    const r = await t.call('runBackupNow');
    expect(r.ok === false && r.error.code).toBe('FORBIDDEN');
    expect(
      (
        await t.call('saveBackupSettings', {
          enabled: false,
          intervalHours: 1,
          keepCount: 2,
          maxTotalMb: 50,
          extraDirectory: '',
        })
      ).ok,
    ).toBe(false);
    expect((await t.call('getReadiness')).ok).toBe(false);
    // Paths are never accepted as backup names.
    const bad = await t.call('stageRestore', {
      file: '../data/pharmapro.sqlite',
      username: 'owner',
      password: 'x',
      confirm: 'RESTORE',
    });
    expect(bad.ok === false && bad.error.code).toBe('VALIDATION');
  });
});

describe('restoring a backup (staged, applied at the next start)', () => {
  async function prepared() {
    const env = pharmacy();
    const p = await stock(env.t);
    for (let i = 0; i < 5; i++) await sell(env.t, p);
    const entry = await env.backup.backupNow('manual', null);
    // Later sales that the backup does not contain.
    for (let i = 0; i < 3; i++) await sell(env.t, p);
    return { ...env, p, entry };
  }

  it('requires an administrator from the backup and RESTORE; wrong attempts lock for 5 minutes', async () => {
    const { backup, entry, userData } = await prepared();
    for (let i = 0; i < 5; i++)
      await expect(
        backup.stageRestore({
          file: entry.file,
          username: 'owner',
          password: 'wrong',
          confirm: 'RESTORE',
        }),
      ).rejects.toThrow(/administrator/);
    await expect(
      backup.stageRestore({
        file: entry.file,
        username: 'owner',
        password: 'correct horse',
        confirm: 'RESTORE',
      }),
    ).rejects.toThrow(/Too many wrong attempts/);
    expect(existsSync(join(userData, PENDING_RESTORE_FILE))).toBe(false);
  });

  it('applies at startup: keeps the replaced database (with its WAL), restores exactly the backup, removes the credential', async () => {
    const { t, p, db, backup, entry, userData, dataDir, dbPath } = await prepared();
    const liveSales0 = count(db, 'SELECT count(*) FROM sales');
    const status = await backup.stageRestore({
      file: entry.file,
      username: 'owner',
      password: 'correct horse',
      confirm: 'RESTORE',
    });
    expect(status.pendingRestore).toMatchObject({ file: entry.file, stagedBy: 'Owner' });
    // Nothing changes while the app runs.
    expect(count(db, 'SELECT count(*) FROM sales')).toBe(liveSales0);
    await sell(t, p); // still selling until the app is closed
    const liveSales = liveSales0 + 1;
    db.close(); // the app quits (its last sales may still be only in the -wal file)
    const applied = applyPendingRestore({
      stateDir: userData,
      dataDir,
      dbFileName: DATABASE_FILE_NAME,
    });
    expect(applied.state).toBe('applied');
    if (applied.state !== 'applied') return;
    // The previous database (with its WAL/SHM) is kept, complete.
    const old = openLocalDatabase(join(applied.record.previousDatabaseKeptAt, DATABASE_FILE_NAME));
    expect(count(old, 'SELECT count(*) FROM sales')).toBe(liveSales);
    old.close();
    const handle = initLocalDatabase(dataDir, SQLITE_MIGRATIONS);
    expect(handle.status().state).toBe('ready');
    const restored = handle.db!;
    expect(restored.prepare('SELECT rack FROM product_racks WHERE product_id=?').get(p.id)).toEqual(
      { rack: 'Cold-01' },
    );
    expect(count(restored, 'SELECT count(*) FROM sales')).toBe(entry.summary!.sales);
    expect(count(restored, 'SELECT coalesce(sum(total_paisa), 0) FROM sales')).toBe(
      entry.summary!.salesTotalPaisa,
    );
    expect(
      count(
        restored,
        `SELECT count(*) FROM stock_batches b LEFT JOIN stock_balances s ON s.batch_id = b.id
          WHERE coalesce(s.quantity_base, 0) <> coalesce((SELECT sum(quantity_base) FROM stock_movements m WHERE m.batch_id = b.id), 0)`,
      ),
    ).toBe(0);
    expect(restored.prepare('SELECT credential FROM sync_state').get()).toEqual({
      credential: null,
    });
    handle.close();
    expect(existsSync(join(userData, PENDING_RESTORE_FILE))).toBe(false);
    expect(existsSync(dbPath)).toBe(true);
  });

  it('khata survives backup and restore: balances, partial payments, return credits, immutable ledger', async () => {
    const env = pharmacy();
    const { t, backup, db, userData, dataDir } = env;
    const p = await stock(t);
    const customer = await t.ok('saveCustomer', {
      id: randomUUID(),
      name: 'Bashir Ahmed',
      phone: null,
      notes: null,
      creditLimitPaisa: 50_000,
    });
    // 2 strips (6,400): 1,000 cash now + 5,400 on khata.
    const sale = await t.ok('completeSale', {
      saleId: randomUUID(),
      lines: [{ productId: p.id, unitId: p.unitIds.strip, quantity: 2, unitPricePaisa: 3_200 }],
      payment: {
        method: 'cash',
        tenderedPaisa: 1_000,
        customerId: customer.id,
        onAccountPaisa: 5_400,
      },
      expectedTotalPaisa: 6_400,
    });
    await t.ok('receiveCustomerPayment', {
      requestId: randomUUID(),
      customerId: customer.id,
      amountPaisa: 2_000,
      note: null,
    });
    const item = (await t.ok('getSaleForReturn', { saleId: sale.id })).lines[0]!.saleItemId;
    await t.ok('completeReturn', {
      returnId: randomUUID(),
      saleId: sale.id,
      kind: 'refund',
      reason: 'changed_mind',
      reasonNote: 'One strip not needed',
      lines: [
        {
          saleItemId: item,
          quantity: 1,
          condition: 'sealed_intact',
          stockAction: 'quarantine',
          serialCodeIds: [],
        },
      ],
      expectedRefundPaisa: 3_200,
      authorization: { mode: 'self' },
      confirmed: true,
    });
    // 5,400 - 2,000 - 3,200 = 200 owed.
    expect(
      (await t.ok('getCustomerStatement', { customerId: customer.id })).customer.balancePaisa,
    ).toBe(200);
    const entry = await backup.backupNow('manual', null);
    // Later activity that the backup does not contain.
    await t.ok('receiveCustomerPayment', {
      requestId: randomUUID(),
      customerId: customer.id,
      amountPaisa: 200,
      note: null,
    });
    await backup.stageRestore({
      file: entry.file,
      username: 'owner',
      password: 'correct horse',
      confirm: 'RESTORE',
    });
    db.close();
    expect(
      applyPendingRestore({ stateDir: userData, dataDir, dbFileName: DATABASE_FILE_NAME }).state,
    ).toBe('applied');
    const handle = initLocalDatabase(dataDir, SQLITE_MIGRATIONS);
    const r = handle.db!;
    // The balance is exactly as at backup time, derived from the ledger.
    expect(
      count(
        r,
        `SELECT sum(amount_paisa) FROM customer_ledger WHERE customer_id = '${customer.id}'`,
      ),
    ).toBe(200);
    expect(count(r, 'SELECT count(*) FROM customer_ledger')).toBe(3); // sale, payment, return
    // Accounting invariants: payments equal each sale total; cash vs account split; refund to account.
    expect(
      count(
        r,
        `SELECT count(*) FROM sales s WHERE s.total_paisa <> (SELECT sum(amount_paisa) FROM payments p WHERE p.sale_id = s.id)`,
      ),
    ).toBe(0);
    expect(
      count(
        r,
        `SELECT amount_paisa FROM payments WHERE sale_id = '${sale.id}' AND method = 'account'`,
      ),
    ).toBe(5_400);
    expect(
      count(
        r,
        `SELECT amount_paisa FROM payments WHERE sale_id = '${sale.id}' AND method = 'cash'`,
      ),
    ).toBe(1_000);
    expect(
      count(r, "SELECT count(*) FROM refunds WHERE method = 'account' AND amount_paisa = 3200"),
    ).toBe(1);
    // Ledger, payments and refunds stay immutable after a restore.
    expect(() => r.prepare('UPDATE customer_ledger SET amount_paisa = 1').run()).toThrow(
      /immutable/,
    );
    expect(() => r.prepare('DELETE FROM payments').run()).toThrow(/immutable/);
    expect(() => r.prepare('DELETE FROM refunds').run()).toThrow(/immutable/);
    handle.close();
  });

  it.each<RestorePhase>(['verify', 'move', 'copy', 'finish'])(
    'an interruption at "%s" resumes at the next start and loses nothing',
    async (phase) => {
      const { backup, entry, db, userData, dataDir, dbPath } = await prepared();
      const liveSales = count(db, 'SELECT count(*) FROM sales');
      await backup.stageRestore({
        file: entry.file,
        username: 'owner',
        password: 'correct horse',
        confirm: 'RESTORE',
      });
      db.close();
      let crashes = 0;
      const crash = (p: RestorePhase) => {
        if (p === phase && crashes++ === 0)
          throw Object.assign(new Error(`power cut at ${p}`), { failpoint: true });
      };
      expect(() =>
        applyPendingRestore({
          stateDir: userData,
          dataDir,
          dbFileName: DATABASE_FILE_NAME,
          failpoint: crash,
        }),
      ).toThrow(/power cut/);
      // Next start.
      const second = applyPendingRestore({
        stateDir: userData,
        dataDir,
        dbFileName: DATABASE_FILE_NAME,
        failpoint: crash,
      });
      expect(second.state).toBe('applied');
      if (second.state !== 'applied') return;
      const restored = openLocalDatabase(dbPath);
      expect(count(restored, 'SELECT count(*) FROM sales')).toBe(entry.summary!.sales);
      restored.close();
      const old = openLocalDatabase(join(second.record.previousDatabaseKeptAt, DATABASE_FILE_NAME));
      expect(count(old, 'SELECT count(*) FROM sales')).toBe(liveSales);
      old.close();
      expect(readdirSync(dataDir).some((f) => f.endsWith('.restoring'))).toBe(false);
    },
  );

  it('does not restore a backup that changed after it was chosen; the current database stays', async () => {
    const { backup, entry, db, userData, dataDir, backupDir, dbPath } = await prepared();
    const liveSales = count(db, 'SELECT count(*) FROM sales');
    await backup.stageRestore({
      file: entry.file,
      username: 'owner',
      password: 'correct horse',
      confirm: 'RESTORE',
    });
    db.close();
    writeFileSync(join(backupDir, entry.file), 'tampered');
    const r = applyPendingRestore({ stateDir: userData, dataDir, dbFileName: DATABASE_FILE_NAME });
    expect(r).toMatchObject({ state: 'blocked', message: expect.stringMatching(/NOT restored/) });
    const live = openLocalDatabase(dbPath);
    expect(count(live, 'SELECT count(*) FROM sales')).toBe(liveSales);
    live.close();
    // The next start opens the current database normally.
    expect(
      applyPendingRestore({ stateDir: userData, dataDir, dbFileName: DATABASE_FILE_NAME }).state,
    ).toBe('none');
  });

  it('a staged restore can be cancelled before the restart', async () => {
    const { backup, entry, userData } = await prepared();
    await backup.stageRestore({
      file: entry.file,
      username: 'owner',
      password: 'correct horse',
      confirm: 'RESTORE',
    });
    expect(backup.cancelStagedRestore().pendingRestore).toBeNull();
    expect(existsSync(join(userData, PENDING_RESTORE_FILE))).toBe(false);
  });
});

describe('disaster recovery: damaged live database', () => {
  it('a corrupted database is refused (not migrated or overwritten); a backup restores it', async () => {
    const env = pharmacy();
    const p = await stock(env.t);
    for (let i = 0; i < 4; i++) await sell(env.t, p);
    const entry = await env.backup.backupNow('manual', null);
    env.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    env.db.close();
    // Damage the live file in the middle (simulated disk fault).
    const bytes = readFileSync(env.dbPath);
    for (let i = 4096 * 3; i < 4096 * 3 + 2000; i++) bytes[i] = 0;
    writeFileSync(env.dbPath, bytes);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handle = initLocalDatabase(env.dataDir, SQLITE_MIGRATIONS);
    logged.mockRestore();
    expect(handle.db).toBeNull();
    const st = handle.status();
    expect(st.state === 'error' && st.message).toMatch(/damaged/);
    // With no usable database nobody can sign in: the backup's own administrator authorises.
    const service = new BackupService({
      db: null,
      dbPath: env.dbPath,
      stateDir: env.userData,
      backupDir: env.backupDir,
      migrations: SQLITE_MIGRATIONS,
      appVersion: 't',
      runSnapshot: runSnapshotInline,
    });
    expect(service.status().note).toMatch(/could not be opened/);
    expect(service.status().backups.map((b) => b.file)).toContain(entry.file);
    await expect(service.backupNow('manual', null)).rejects.toThrow(/not available/);
    await service.stageRestore({
      file: entry.file,
      username: 'owner',
      password: 'correct horse',
      confirm: 'RESTORE',
    });
    expect(
      applyPendingRestore({
        stateDir: env.userData,
        dataDir: env.dataDir,
        dbFileName: DATABASE_FILE_NAME,
      }).state,
    ).toBe('applied');
    const restored = initLocalDatabase(env.dataDir, SQLITE_MIGRATIONS);
    expect(restored.status().state).toBe('ready');
    expect(count(restored.db!, 'SELECT count(*) FROM sales')).toBe(4);
    restored.close();
  });

  it('a database restored under another Windows user or PC must be paired again (no credential travels)', async () => {
    const env = pharmacy();
    await stock(env.t);
    env.db
      .prepare(
        "UPDATE sync_state SET api_url = 'https://cloud.example', device_id = ?, credential = 'os:AAAA' WHERE id = 1",
      )
      .run(randomUUID());
    const entry = await env.backup.backupNow('manual', null);
    const copy = openLocalDatabase(join(env.backupDir, entry.file));
    const t2 = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS, { db: copy });
    expect(await t2.ok('getSyncStatus')).toMatchObject({
      phase: 'not_configured',
      connection: null,
    });
    copy.close();
  });
});
it('restores offline product thumbnails, custom types and the single opening ledger entry', async () => {
  const { t, db, backup, userData, dataDir } = pharmacy();
  await signInAdmin(t);
  const p = productInput();
  const product = await t.ok('saveProduct', {
    ...p,
    retailType: { key: 'other-custom', label: 'Local craft' },
    photoPixels: Buffer.alloc(65536, 155).toString('base64'),
    opening: {
      unitId: p.unitIds.box,
      quantity: 2,
      unitCostPaisa: 25000,
      batchNo: 'A1',
      expiryDate: '2028-12-31',
    },
  });
  expect(product.photo?.startsWith('data:image/png;base64,')).toBe(true);
  const entry = await backup.backupNow('manual', null);
  await t.ok('saveProduct', { ...p, photoPixels: null });
  expect((await t.ok('getProduct', { id: p.id })).photo).toBeUndefined();
  await backup.stageRestore({
    file: entry.file,
    username: 'owner',
    password: 'correct horse',
    confirm: 'RESTORE',
  });
  db.close();
  expect(
    applyPendingRestore({ stateDir: userData, dataDir, dbFileName: DATABASE_FILE_NAME }).state,
  ).toBe('applied');
  const handle = initLocalDatabase(dataDir, SQLITE_MIGRATIONS);
  try {
    expect(
      handle.db!.prepare('SELECT value FROM app_meta WHERE key=?').get('product-image:' + p.id),
    ).toMatchObject({ value: product.photo });
    expect(
      handle
        .db!.prepare("SELECT json_extract(value,'$.label') label FROM app_meta WHERE key=?")
        .get('retail-type:' + p.id),
    ).toMatchObject({ label: 'Local craft' });
    expect(
      handle.db!.prepare('SELECT sum(quantity_base) qty,count(*) n FROM stock_movements').get(),
    ).toMatchObject({ qty: 200, n: 1 });
  } finally {
    handle.close();
  }
});
