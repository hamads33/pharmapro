import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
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

const setPassphrase = (t: TestBackend, passphrase = PASS) =>
  t.ok('setBackupPassphrase', {
    currentPassword: 'correct horse',
    passphrase,
    confirm: passphrase,
  });

/** Every file under a folder, and whether any of them is (or contains) a plain SQLite database. */
function plaintextIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(
    (f) =>
      statSync(join(dir, f)).isFile() &&
      readFileSync(join(dir, f)).includes(Buffer.from('SQLite format 3')),
  );
}

/**
 * The "USB drive" lives on another device when the machine has one (/dev/shm on Linux), so the
 * honest-redundancy check can report a real second copy; otherwise it is on the same disk.
 */
const USB_BASE = existsSync('/dev/shm') ? '/dev/shm' : tmpdir();
const SEPARATE_DISK = statSync(USB_BASE).dev !== statSync(tmpdir()).dev;
const copyPassed = SEPARATE_DISK ? 'passed' : 'attention';

/** A "USB drive": a separate folder whose parent exists (the drive root). */
function usb() {
  const root = mkdtempSync(join(USB_BASE, 'pharmapro-usb-'));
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
    await setPassphrase(t);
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
    await setPassphrase(t);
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

describe('Q-72 copies leaving the PC are never unencrypted', () => {
  it('missing passphrase: the second copy is refused before the drive is touched; sales and the main backup continue', async () => {
    const { t, backup, backupDir } = pharmacy();
    const p = await withSales(t);
    const u = usb();
    await settings(t, u.dir);
    const entry = await backup.backupNow('manual', null);
    expect(entry.check.ok).toBe(true);
    expect(readdirSync(backupDir)).toContain(entry.file); // primary backup unaffected
    expect(existsSync(u.dir)).toBe(false); // nothing created, nothing written
    expect(readdirSync(u.root)).toEqual([]);
    expect(backup.list()[0]!.extraCopy).toBeNull();
    const st = backup.status();
    expect(st.extra.lastSuccessAt).toBeNull();
    expect(st.extra.lastError).toMatch(/no recovery passphrase is set/);
    expect(st.lastError).toMatch(/Settings › Backup › Recovery passphrase/);
    const r = await t.ok('getReadiness');
    expect(r.items.find((i) => i.id === 'backup_copy')).toMatchObject({
      state: 'attention',
      detail: expect.stringMatching(/Refused: no recovery passphrase/),
    });
    // Scheduled backups behave the same; checkout is never blocked.
    t.setNow('2026-10-22T06:00:00Z');
    await backup.tick();
    expect(backup.list()).toHaveLength(2);
    expect(existsSync(u.dir)).toBe(false);
    const sale = await t.ok('completeSale', {
      saleId: randomUUID(),
      lines: [{ productId: p.id, unitId: p.unitIds.strip, quantity: 1, unitPricePaisa: 3_200 }],
      payment: { method: 'cash', tenderedPaisa: 5_000 },
      expectedTotalPaisa: 3_200,
    });
    expect(sale.totalPaisa).toBe(3_200);
  });

  it('unreadable key (another Windows user): refused, no plaintext fallback, no success shown', async () => {
    const { t, backup, db } = pharmacy();
    await withSales(t);
    const u = usb();
    mkdirSync(u.dir);
    await settings(t, u.dir);
    await setPassphrase(t);
    db.prepare("UPDATE backup_settings SET encryption_key = 'os:not-decryptable-here'").run();
    const entry = await backup.backupNow('manual', null);
    expect(entry.check.ok).toBe(true);
    expect(readdirSync(u.dir)).toEqual([]);
    expect(backup.status().extra).toMatchObject({
      lastSuccessAt: null,
      lastError: expect.stringMatching(/cannot read the backup encryption key/),
    });
  });

  it('disconnected USB: refused with the drive named, nothing written on the PC disk', async () => {
    const { t, backup, userData } = pharmacy();
    await withSales(t);
    const u = usb();
    await settings(t, u.dir);
    await setPassphrase(t);
    rmSync(u.root, { recursive: true, force: true }); // the drive is unplugged
    const entry = await backup.backupNow('manual', null);
    expect(entry.check.ok).toBe(true);
    expect(existsSync(u.root)).toBe(false);
    expect(backup.status().extra.lastError).toMatch(/not available/);
    // Nothing went to the PC's own disk instead (no copy, no partial, outside the backup folder).
    expect(
      readdirSync(userData, { recursive: true, encoding: 'utf8' }).filter((f) =>
        f.includes('.ppbak'),
      ),
    ).toEqual([]);
  });

  it('failed encryption: the partial ciphertext is removed and the status does not claim a copy', async () => {
    const { t, backup } = pharmacy({
      runPortable: async (req) => {
        if (req.mode === 'encrypt') {
          writeFileSync(req.output, randomBytes(4096)); // some bytes were written, then it failed
          return { ok: false, code: 'corrupt', message: 'write error on the drive' };
        }
        return runPortableInline(req);
      },
    });
    await withSales(t);
    const u = usb();
    mkdirSync(u.dir);
    await settings(t, u.dir);
    await setPassphrase(t);
    await backup.backupNow('manual', null);
    expect(readdirSync(u.dir)).toEqual([]);
    expect(backup.list()[0]!.extraCopy).toBeNull();
    expect(backup.status().extra).toMatchObject({
      lastSuccessAt: null,
      lastError: expect.stringMatching(/did not verify .*write error/),
    });
    const r = await t.ok('getReadiness');
    expect(r.items.find((i) => i.id === 'backup_copy')!.state).toBe('attention');
  });

  it('interrupted copy: leftovers of a killed copy are removed by the next run; no file on the drive is ever plaintext', async () => {
    let calls = 0;
    const seen: string[] = [];
    const { t, backup } = pharmacy({
      runPortable: async (req) => {
        calls++;
        const r = await runPortableInline(req);
        // Look at the drive while the copy is in progress (after encryption, before rename).
        if (req.mode === 'encrypt') seen.push(...plaintextIn(join(req.output, '..')));
        if (calls === 1) throw Object.assign(new Error('the process was killed'), { code: 'EIO' });
        return r;
      },
    });
    await withSales(t);
    const u = usb();
    mkdirSync(u.dir);
    await settings(t, u.dir);
    await setPassphrase(t);
    await backup.backupNow('manual', null); // killed mid-copy
    expect(readdirSync(u.dir)).toEqual([]); // its partial was cleaned up
    // A partial left by a hard power cut (the app had no chance to clean up):
    writeFileSync(join(u.dir, 'pharmapro-backup-2026-10-20T050000Z-manual.ppbak.partial'), 'x');
    t.setNow('2026-10-21T06:00:00Z');
    const entry = await backup.backupNow('manual', null);
    expect(readdirSync(u.dir)).toEqual([entry.file.replace('.sqlite', '.ppbak')]);
    expect(seen).toEqual([]);
    expect(plaintextIn(u.dir)).toEqual([]);
  });

  it('successful encrypted copy is the only thing on the drive, readiness passes, and it recovers on another PC', async () => {
    const { t, backup } = pharmacy();
    await withSales(t, 2);
    const u = usb();
    mkdirSync(u.dir);
    await settings(t, u.dir);
    await setPassphrase(t);
    const entry = await backup.backupNow('manual', null);
    const files = readdirSync(u.dir);
    expect(files).toEqual([entry.file.replace('.sqlite', '.ppbak')]);
    expect(plaintextIn(u.dir)).toEqual([]);
    expect(backup.list()[0]!.extraCopy).toBe(join(u.dir, files[0]!));
    const r = await t.ok('getReadiness');
    expect(r.items.find((i) => i.id === 'backup_copy')).toMatchObject({ state: copyPassed });
    // Another PC (no database, no key): import with the passphrase.
    const pc = mkdtempSync(join(tmpdir(), 'pharmapro-otherpc-'));
    cleanup.push(() => rmSync(pc, { recursive: true, force: true }));
    const dataDir = join(pc, 'data');
    const other = new BackupService({
      db: null,
      dbPath: join(dataDir, DATABASE_FILE_NAME),
      stateDir: pc,
      backupDir: defaultBackupDir(dataDir),
      migrations: SQLITE_MIGRATIONS,
      appVersion: 't',
      runSnapshot: runSnapshotInline,
      runPortable: runPortableInline,
    });
    const st = await other.importEncrypted(join(u.dir, files[0]!), PASS);
    expect(st.backups[0]).toMatchObject({ kind: 'imported', sha256: entry.sha256, intact: true });
    expect((await other.testRestore(st.backups[0]!.file)).ok).toBe(true);
  });

  it('old plaintext copies and successes are never shown as protected; existing backups stay usable', async () => {
    const { t, backup, db, backupDir } = pharmacy();
    await withSales(t);
    const u = usb();
    mkdirSync(u.dir);
    await settings(t, u.dir);
    // State left by a version before Q-72: a plain copy on the drive and a recorded "success".
    const old = await backup.backupNow('manual', null); // refused now (no passphrase)
    writeFileSync(join(u.dir, old.file), readFileSync(join(backupDir, old.file)));
    db.prepare(
      "UPDATE backup_settings SET extra_last_success_at = '2026-10-20T05:00:00.000Z', extra_last_error = NULL",
    ).run();
    expect(backup.status().extra.plainCopies).toBe(1);
    let r = await t.ok('getReadiness');
    expect(r.items.find((i) => i.id === 'backup_copy')!.state).not.toBe('passed');
    expect(r.items.find((i) => i.id === 'backup_plain_copies')).toMatchObject({
      state: 'attention',
    });
    // Passphrase set, but no encrypted copy yet: the old plaintext success does not count.
    t.setNow('2026-10-21T05:30:00Z');
    await setPassphrase(t);
    r = await t.ok('getReadiness');
    expect(r.items.find((i) => i.id === 'backup_copy')!.state).toBe('incomplete');
    // The existing local (plain) backup is untouched and still passes its restore test;
    // the old drive copy is left for the owner to delete (never silently removed).
    expect((await backup.testRestore(old.file)).ok).toBe(true);
    t.setNow('2026-10-21T06:00:00Z');
    await backup.backupNow('manual', null);
    expect(existsSync(join(u.dir, old.file))).toBe(true);
    r = await t.ok('getReadiness');
    expect(r.items.find((i) => i.id === 'backup_copy')!.state).toBe(copyPassed);
    expect(r.items.find((i) => i.id === 'backup_plain_copies')).toBeDefined();
  });
});
