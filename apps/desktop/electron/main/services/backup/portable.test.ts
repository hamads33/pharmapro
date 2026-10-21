import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DATABASE_FILE_NAME, defaultBackupDir, initLocalDatabase } from '../../db/local-database';
import { SQLITE_MIGRATIONS } from '../../db/migrations';
import { openLocalDatabase } from '../../db/sqlite';
import { makeBackend, productInput, signInAdmin } from '../../test/fixtures';
import type { TestBackend } from '../../test/fixtures';
import { InsecureDevSecretStore } from '../cloud/secret-store';
import type { SecretStore } from '../cloud/secret-store';
import { BackupService, runPortableInline, runSnapshotInline } from './backup-service';
import type { BackupServiceOptions } from './backup-service';
import { portableJob } from './portable-crypto';
import { applyPendingRestore } from './restore-apply';

/**
 * Q-68 (verified second copy, honest redundancy) and Q-69 (portable encrypted backups) with real
 * file-backed SQLite. The scrypt cost is the production cost (N = 2^17).
 */
const PASS = 'blue mango river 42';
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanup.splice(0).reverse()) c();
});

function pharmacy(extra: Partial<BackupServiceOptions> = {}) {
  const userData = mkdtempSync(join(tmpdir(), 'pharmapro-m4b-'));
  const dataDir = join(userData, 'data');
  const dbPath = join(dataDir, DATABASE_FILE_NAME);
  const backupDir = defaultBackupDir(dataDir);
  const db = openLocalDatabase(dbPath);
  const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS, {
    db,
    backup: { dbPath, stateDir: userData, backupDir, ...extra },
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

async function withSales(t: TestBackend, n = 3): Promise<ReturnType<typeof productInput>> {
  await signInAdmin(t);
  const p = productInput();
  await t.ok('saveProduct', p);
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: p.id,
    unitId: p.unitIds.box,
    quantity: 20,
    batchNo: 'B-1',
    expiryDate: '2028-01-31',
    unitCostPaisa: 20_000,
    sourceNote: 'count',
  });
  for (let i = 0; i < n; i++)
    await t.ok('completeSale', {
      saleId: randomUUID(),
      lines: [{ productId: p.id, unitId: p.unitIds.strip, quantity: 1, unitPricePaisa: 3_200 }],
      payment: { method: 'cash', tenderedPaisa: 5_000 },
      expectedTotalPaisa: 3_200,
    });
  return p;
}

const settings = (t: TestBackend, extraDirectory: string) =>
  t.ok('saveBackupSettings', {
    enabled: true,
    intervalHours: 24,
    keepCount: 14,
    maxTotalMb: 5120,
    extraDirectory,
  });

/** A "USB drive": a separate folder whose parent exists (the drive root). */
function usb() {
  const root = mkdtempSync(join(tmpdir(), 'pharmapro-usb-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  return { root, dir: join(root, 'PharmaPro backups') };
}

describe('Q-69 portable encrypted backups', () => {
  it('setting the passphrase needs the administrator password; the passphrase itself is never stored', async () => {
    const { t, db } = pharmacy();
    await withSales(t, 0);
    const wrong = await t.call('setBackupPassphrase', {
      currentPassword: 'nope',
      passphrase: PASS,
      confirm: PASS,
    });
    expect(wrong.ok).toBe(false);
    const short = await t.call('setBackupPassphrase', {
      currentPassword: 'correct horse',
      passphrase: 'short',
      confirm: 'short',
    });
    expect(short.ok === false && short.error.fieldErrors?.['passphrase']).toBeTruthy();
    const ok = await t.ok('setBackupPassphrase', {
      currentPassword: 'correct horse',
      passphrase: PASS,
      confirm: PASS,
    });
    expect(ok.encryption.enabled).toBe(true);
    const row = JSON.stringify(db.prepare('SELECT * FROM backup_settings').get());
    expect(row).not.toContain(PASS);
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all())).not.toContain(PASS);
  });

  it('the extra copy is encrypted, verified by reading it back, and has no plaintext beside it; the local copy never holds the key', async () => {
    const { t, backup, backupDir } = pharmacy();
    await withSales(t);
    const u = usb();
    mkdirSync(u.dir);
    await settings(t, u.dir);
    await t.ok('setBackupPassphrase', {
      currentPassword: 'correct horse',
      passphrase: PASS,
      confirm: PASS,
    });
    const entry = await backup.backupNow('manual', null);
    const files = readdirSync(u.dir);
    expect(files).toEqual([entry.file.replace('.sqlite', '.ppbak')]);
    const raw = readFileSync(join(u.dir, files[0]!));
    expect(raw.subarray(0, 5).toString('latin1')).toBe('PPBAK');
    expect(raw.includes(Buffer.from('SQLite format 3'))).toBe(false);
    expect(raw.includes(Buffer.from('Paramol'))).toBe(false);
    expect(backup.status().extra).toMatchObject({
      lastError: null,
      lastSuccessAt: expect.any(String),
    });
    // The main (local) copy never contains the stored encryption key.
    const copy = openLocalDatabase(join(backupDir, entry.file));
    expect(copy.prepare('SELECT encryption_key FROM backup_settings').get()).toEqual({
      encryption_key: null,
    });
    copy.close();
  });

  it('recovers on a completely new computer with only the file and the passphrase; a wrong passphrase is refused clearly', async () => {
    const shop = pharmacy();
    await withSales(shop.t, 4);
    const u = usb();
    mkdirSync(u.dir);
    await settings(shop.t, u.dir);
    await shop.t.ok('setBackupPassphrase', {
      currentPassword: 'correct horse',
      passphrase: PASS,
      confirm: PASS,
    });
    const entry = await shop.backup.backupNow('manual', null);
    const portable = join(u.dir, readdirSync(u.dir)[0]!);

    // New PC: no database at all, a different "Windows user" (no secret store key), no settings.
    const pc = mkdtempSync(join(tmpdir(), 'pharmapro-newpc-'));
    cleanup.push(() => rmSync(pc, { recursive: true, force: true }));
    const dataDir = join(pc, 'data');
    const fresh = new BackupService({
      db: null,
      dbPath: join(dataDir, DATABASE_FILE_NAME),
      stateDir: pc,
      backupDir: defaultBackupDir(dataDir),
      migrations: SQLITE_MIGRATIONS,
      appVersion: 't',
      runSnapshot: runSnapshotInline,
      runPortable: runPortableInline,
    });
    await expect(fresh.importEncrypted(portable, 'wrong passphrase!')).rejects.toThrow(
      /not correct/,
    );
    expect(readdirSync(defaultBackupDir(dataDir)).filter((f) => !f.startsWith('.'))).toEqual([]); // nothing left behind
    const st = await fresh.importEncrypted(portable, PASS);
    expect(st.backups).toHaveLength(1);
    expect(st.backups[0]).toMatchObject({ kind: 'imported', sha256: entry.sha256, intact: true });
    // Importing the same file again does not duplicate it.
    expect((await fresh.importEncrypted(portable, PASS)).backups).toHaveLength(1);
    await fresh.stageRestore({
      file: st.backups[0]!.file,
      username: 'owner',
      password: 'correct horse',
      confirm: 'RESTORE',
    });
    expect(
      applyPendingRestore({ stateDir: pc, dataDir, dbFileName: DATABASE_FILE_NAME }).state,
    ).toBe('applied');
    const handle = initLocalDatabase(dataDir, SQLITE_MIGRATIONS);
    const db = handle.db!;
    const n = (sql: string) => Number(Object.values(db.prepare(sql).get() as object)[0]);
    expect(n('SELECT count(*) FROM sales')).toBe(4);
    expect(n('SELECT coalesce(sum(amount_paisa), 0) FROM payments')).toBe(
      n('SELECT coalesce(sum(total_paisa), 0) FROM sales'),
    );
    expect(
      n(`SELECT count(*) FROM stock_batches b LEFT JOIN stock_balances s ON s.batch_id = b.id
          WHERE coalesce(s.quantity_base, 0) <> coalesce((SELECT sum(quantity_base) FROM stock_movements m WHERE m.batch_id = b.id), 0)`),
    ).toBe(0);
    expect(db.prepare('SELECT credential FROM sync_state').get()).toEqual({ credential: null });
    expect(db.prepare('SELECT encryption_key FROM backup_settings').get()).toEqual({
      encryption_key: null,
    });
    handle.close();
  });

  it('detects tampering, reordering, truncation and files that are not backups', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pharmapro-ppbak-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const req = createRequire(import.meta.url);
    const src = join(dir, 'plain.bin');
    writeFileSync(src, randomBytes(3 * 1_048_576 + 12_345)); // several chunks
    const salt = randomBytes(16).toString('base64');
    const kdf = { alg: 'scrypt' as const, N: 1 << 14, r: 8, p: 1, salt };

    const master = scryptSync(PASS, Buffer.from(salt, 'base64'), 32, {
      N: 1 << 14,
      r: 8,
      p: 1,
    }).toString('base64');
    const enc = join(dir, 'b.ppbak');
    const e = portableJob(req, {
      mode: 'encrypt',
      input: src,
      output: enc,
      manifest: { a: 1 },
      masterKey: master,
      kdf,
      createdAt: 'x',
      appVersion: 't',
    });
    expect(e.ok).toBe(true);
    const out = join(dir, 'out.bin');
    const d = portableJob(req, { mode: 'decrypt', input: enc, output: out, passphrase: PASS });
    expect(d.ok && d.sha256).toBe(createHash('sha256').update(readFileSync(src)).digest('hex'));
    expect(readFileSync(out).equals(readFileSync(src))).toBe(true);
    const bytes = readFileSync(enc);
    const variant = (name: string, b: Buffer) => {
      const f = join(dir, `${name}.ppbak`);
      writeFileSync(f, b);
      return portableJob(req, {
        mode: 'decrypt',
        input: f,
        output: join(dir, `${name}.out`),
        passphrase: PASS,
      });
    };
    const flipped = Buffer.from(bytes);
    flipped[bytes.length - 2_000_000] = flipped[bytes.length - 2_000_000]! ^ 0x01;
    expect(variant('flip', flipped)).toMatchObject({ ok: false, code: 'corrupt' });
    const chunkLen = 4 + (1 << 20) + 16;
    const headerEnd = 12 + bytes.readUInt32BE(8);
    expect(variant('cut', bytes.subarray(0, headerEnd + 2 * chunkLen))).toMatchObject({
      ok: false,
      code: 'corrupt',
    });
    const swapped = Buffer.concat([
      bytes.subarray(0, headerEnd),
      bytes.subarray(headerEnd + chunkLen, headerEnd + 2 * chunkLen),
      bytes.subarray(headerEnd, headerEnd + chunkLen),
      bytes.subarray(headerEnd + 2 * chunkLen),
    ]);
    expect(variant('swap', swapped)).toMatchObject({ ok: false, code: 'corrupt' });
    const header = Buffer.from(bytes);
    header[20] = header[20]! ^ 0x01; // inside the header JSON
    expect(variant('header', header).ok).toBe(false);
    expect(variant('plain', readFileSync(src))).toMatchObject({ ok: false, code: 'not_a_backup' });
    expect(
      portableJob(req, {
        mode: 'decrypt',
        input: enc,
        output: join(dir, 'w.out'),
        passphrase: 'wrong',
      }),
    ).toMatchObject({
      ok: false,
      code: 'wrong_passphrase',
    });
  });

  it('fails closed: an unreadable key or an interrupted encryption never leaves a plaintext or partial copy', async () => {
    const broken: SecretStore = {
      kind: 'os',
      protect: (s) => new InsecureDevSecretStore().protect(s),
      reveal: () => {
        throw new Error('DPAPI: wrong user');
      },
    };
    const { t, backup } = pharmacy({ secrets: broken });
    await withSales(t);
    const u = usb();
    mkdirSync(u.dir);
    await settings(t, u.dir);
    await t.ok('setBackupPassphrase', {
      currentPassword: 'correct horse',
      passphrase: PASS,
      confirm: PASS,
    });
    const entry = await backup.backupNow('manual', null);
    expect(entry.check.ok).toBe(true); // the main backup is fine
    expect(readdirSync(u.dir)).toEqual([]); // and no unencrypted copy was written instead
    expect(backup.status().extra.lastError).toMatch(/cannot read the backup encryption key/);

    const crashing = pharmacy({
      runPortable: async () => {
        throw Object.assign(new Error('power cut'), { code: 'EIO' });
      },
    });
    await withSales(crashing.t);
    const u2 = usb();
    mkdirSync(u2.dir);
    await settings(crashing.t, u2.dir);
    await crashing.t.ok('setBackupPassphrase', {
      currentPassword: 'correct horse',
      passphrase: PASS,
      confirm: PASS,
    });
    await crashing.backup.backupNow('manual', null);
    expect(readdirSync(u2.dir)).toEqual([]);
    expect(crashing.backup.status().extra.lastError).toMatch(/extra copy failed/);
  });
});

describe('Q-68 second copy: honest redundancy', () => {
  it('a missing USB drive is reported, the folder is not created on the PC, sales and the main backup are unaffected', async () => {
    const { t, backup } = pharmacy();
    const p = await withSales(t);
    const missing = join(tmpdir(), `no-such-drive-${randomUUID()}`, 'PharmaPro backups');
    await settings(t, missing);
    const entry = await backup.backupNow('manual', null);
    expect(entry.check.ok).toBe(true);
    expect(existsSync(missing)).toBe(false);
    expect(backup.status().extra.lastError).toMatch(/not available/);
    // Checkout keeps working.
    const sale = await t.ok('completeSale', {
      saleId: randomUUID(),
      lines: [{ productId: p.id, unitId: p.unitIds.strip, quantity: 1, unitPricePaisa: 3_200 }],
      payment: { method: 'cash', tenderedPaisa: 5_000 },
      expectedTotalPaisa: 3_200,
    });
    expect(sale.totalPaisa).toBe(3_200);
  });

  it('a folder on the same disk is copied but never reported as redundancy', async () => {
    const { t, backup, userData } = pharmacy();
    await withSales(t);
    await settings(t, join(userData, 'second-copy-same-disk'));
    await backup.backupNow('manual', null);
    const st = backup.status();
    expect(st.extra.sameDevice).toBe(true);
    expect(st.lastError).toMatch(/same disk/);
    const r = await t.ok('getReadiness');
    expect(r.items.find((i) => i.id === 'backup_copy')).toMatchObject({ state: 'attention' });
  });

  it('refuses to start a copy that would not fit, with a clear message', async () => {
    const full = pharmacy({ freeBytes: () => 1_000 });
    await withSales(full.t);
    await expect(full.backup.backupNow('manual', null)).rejects.toThrow(/Not enough free space/);
    expect(full.backup.status().lastError).toMatch(/Not enough free space/);
    expect(full.backup.list()).toEqual([]);
  });
});
