import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  BACKUP_FILE_PATTERN,
  type BackupEntry,
  type BackupKind,
  type BackupSettings,
  type BackupStatus,
  type IpcParsedInput,
  type RestoreTest,
  type SessionUser,
} from '@pharmapro/contracts';
import { karachiToday } from '@pharmapro/domain';
import { migrate } from '../../db/migrate';
import type { Migration } from '../../db/migrate';
import { one, run } from '../../db/query';
import { openLocalDatabase } from '../../db/sqlite';
import type { LocalDatabase } from '../../db/sqlite';
import { AppError } from '../../errors';
import { writeAudit } from '../audit';
import { InventoryService } from '../inventory';
import { verifyPassword } from '../password';
import { explainFsError, readJson, sha256File, writeJsonAtomic } from './files';
import { snapshotJob } from './snapshot-job';
import type { SnapshotInput, SnapshotResult } from './snapshot-job';

export type Manifest = Omit<BackupEntry, 'intact'> & { format: 1 };

export interface PendingRestore {
  file: string;
  backupPath: string;
  sha256: string;
  stagedAt: string;
  stagedBy: string;
  stagedById: string;
  phase: 'staged' | 'moving' | 'copying';
  replacedDir?: string;
}

export interface RestoreRecord {
  file: string;
  appliedAt: string;
  previousDatabaseKeptAt: string;
  stagedById: string;
}

export const PENDING_RESTORE_FILE = 'restore-pending.json';
export const RESTORE_HISTORY_FILE = 'restore-history.json';

export type SnapshotRunner = (input: SnapshotInput) => Promise<SnapshotResult>;

/** Runs the snapshot job in a worker thread with its own SQLite connection (checkout keeps going). */
export const runSnapshotInWorker: SnapshotRunner = (input) =>
  new Promise((resolve, reject) => {
    const code = `const { parentPort, workerData } = require('node:worker_threads');
const job = (${snapshotJob.toString()});
try { parentPort.postMessage({ ok: true, result: job(require, workerData) }); }
catch (e) { parentPort.postMessage({ ok: false, message: String((e && e.message) || e), code: e && e.code }); }`;
    const worker = new Worker(code, { eval: true, workerData: input });
    worker.once(
      'message',
      (m: { ok: boolean; result?: SnapshotResult; message?: string; code?: string }) => {
        if (m.ok) resolve(m.result!);
        else reject(Object.assign(new Error(m.message), { code: m.code }));
        void worker.terminate();
      },
    );
    worker.once('error', reject);
  });

/** Same job on the calling thread (startup, tests). */
export const runSnapshotInline: SnapshotRunner = (input) =>
  Promise.resolve(snapshotJob(createRequire(import.meta.url), input));

/**
 * The copy taken automatically before a database upgrade (OPS-04), written like any other backup
 * (outside the live folder, credential removed, manifest). Synchronous: it runs at startup before
 * the window opens. Throws if the copy cannot be written, so the upgrade does not run without it.
 */
export function writePreUpgradeBackup(o: {
  dbPath: string;
  backupDir: string;
  fromVersion: number;
  appVersion: string;
  now?: Date;
}): string {
  const at = o.now ?? new Date();
  mkdirSync(o.backupDir, { recursive: true, mode: 0o700 });
  let file = `pharmapro-backup-${stamp(at)}-pre-upgrade-v${o.fromVersion}.sqlite`;
  for (let n = 2; existsSync(join(o.backupDir, file)); n++)
    file = `pharmapro-backup-${stamp(at)}-pre-upgrade-v${o.fromVersion}-${n}.sqlite`;
  const target = join(o.backupDir, file);
  const partial = `${target}.partial`;
  rmSync(partial, { force: true });
  const result = snapshotJob(createRequire(import.meta.url), {
    mode: 'create',
    source: o.dbPath,
    target: partial,
  });
  renameSync(partial, target);
  const manifest: Manifest = {
    format: 1,
    file,
    kind: 'pre-upgrade',
    createdAt: at.toISOString(),
    appVersion: o.appVersion,
    sizeBytes: result.sizeBytes,
    sha256: result.sha256,
    credentialRemoved: result.credentialRemoved,
    summary: result.summary,
    // Older schemas may lack tables the checks expect; the copy is kept either way.
    check: {
      at: at.toISOString(),
      ok: result.ok,
      integrity: result.integrity,
      problems: result.problems,
    },
    restoreTest: null,
    extraCopy: null,
  };
  writeJsonAtomic(`${target}.json`, manifest);
  return target;
}

export interface BackupServiceOptions {
  db: LocalDatabase | null;
  /** The live database file. */
  dbPath: string;
  /** Holds restore-pending.json and restore-history.json (the app's user-data folder). */
  stateDir: string;
  /** Where backups go: OUTSIDE the live database folder. */
  backupDir: string;
  migrations: Migration[];
  appVersion: string;
  now?: () => Date;
  runSnapshot?: SnapshotRunner;
  /** Called after a restore was staged and the person asks to restart. */
  relaunch?: () => void;
  log?: (message: string, error?: unknown) => void;
}

const DEFAULT_SETTINGS: BackupSettings = {
  enabled: true,
  intervalHours: 24,
  keepCount: 14,
  maxTotalMb: 5120,
  extraDirectory: null,
};
const KEEP_SPECIAL = 3; // pre-upgrade and pre-restore copies kept per kind
const STAGE_MAX_FAILURES = 5;
const STAGE_LOCK_MS = 5 * 60_000;

interface SettingsRow {
  enabled: number;
  interval_hours: number;
  keep_count: number;
  max_total_mb: number;
  extra_directory: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
}

const safeRm = (path: string) => {
  try {
    rmSync(path, { force: true });
  } catch {
    // the folder itself is unusable; nothing was written there
  }
};

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/**
 * Local backups (OPS-01/OPS-02). Backups are consistent copies taken by SQLite itself in a worker
 * thread, written beside a manifest outside the live database folder, checked inside the copy,
 * and can be restore-tested in a separate temporary folder. The live database is NEVER replaced
 * while the app runs: a restore is staged by an administrator and applied at the next start
 * (restore-apply.ts), keeping the replaced database.
 */
export class BackupService {
  private readonly now: () => Date;
  private readonly runSnapshot: SnapshotRunner;
  private readonly log: (message: string, error?: unknown) => void;
  private busy: Promise<unknown> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stageFailures = 0;
  private stageLockedUntil = 0;

  constructor(private readonly o: BackupServiceOptions) {
    this.now = o.now ?? (() => new Date());
    this.runSnapshot = o.runSnapshot ?? runSnapshotInWorker;
    this.log = o.log ?? ((m, e) => console.warn(`[backup] ${m}`, e ?? ''));
  }

  get directory(): string {
    return this.o.backupDir;
  }

  // ---------------------------------------------------------------------------------------------
  // Settings and status
  // ---------------------------------------------------------------------------------------------

  private row(): SettingsRow | null {
    if (!this.o.db) return null;
    try {
      return one<SettingsRow>(this.o.db, 'SELECT * FROM backup_settings WHERE id = 1') ?? null;
    } catch {
      return null;
    }
  }

  settings(): BackupSettings {
    const r = this.row();
    if (!r) return DEFAULT_SETTINGS;
    return {
      enabled: r.enabled === 1,
      intervalHours: r.interval_hours,
      keepCount: r.keep_count,
      maxTotalMb: r.max_total_mb,
      extraDirectory: r.extra_directory,
    };
  }

  saveSettings(actor: SessionUser, input: IpcParsedInput<'saveBackupSettings'>): BackupStatus {
    const db = this.needDb();
    if (input.extraDirectory) {
      const extra = input.extraDirectory;
      if (!/^([a-zA-Z]:[\\/]|\\\\|\/)/.test(extra))
        throw new AppError('VALIDATION', 'Enter a full folder path', {
          extraDirectory: 'Enter a full folder path, e.g. E:\\PharmaPro backups',
        });
      if (extra.startsWith(this.o.backupDir) || this.o.dbPath.startsWith(extra))
        throw new AppError('VALIDATION', 'Choose a different folder', {
          extraDirectory: 'Choose a folder outside the database and the main backup folder',
        });
    }
    const at = this.now();
    run(
      db,
      `UPDATE backup_settings SET enabled = ?, interval_hours = ?, keep_count = ?, max_total_mb = ?,
         extra_directory = ?, updated_at = ?, updated_by = ? WHERE id = 1`,
      input.enabled ? 1 : 0,
      input.intervalHours,
      input.keepCount,
      input.maxTotalMb,
      input.extraDirectory,
      at.toISOString(),
      actor.id,
    );
    writeAudit(db, {
      userId: actor.id,
      action: 'backup.settings_changed',
      entityType: 'backup',
      summary: `Changed backup settings: every ${input.intervalHours} h, keep ${input.keepCount}${input.enabled ? '' : ' (automatic backups OFF)'}`,
      details: input,
      at,
    });
    return this.status();
  }

  list(): BackupEntry[] {
    if (!existsSync(this.o.backupDir)) return [];
    const out: BackupEntry[] = [];
    for (const name of readdirSync(this.o.backupDir)) {
      if (!BACKUP_FILE_PATTERN.test(name)) continue;
      const m = readJson<Manifest>(join(this.o.backupDir, `${name}.json`));
      if (!m) continue; // a copy that never finished: no manifest, never listed or restored
      let size = -1;
      try {
        size = statSync(join(this.o.backupDir, name)).size;
      } catch {
        // deleted outside the app
      }
      const entry: Partial<Manifest> = { ...m };
      delete entry.format;
      out.push({ ...(entry as Omit<Manifest, 'format'>), intact: size === m.sizeBytes });
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  status(): BackupStatus {
    const r = this.row();
    const settings = this.settings();
    const backups = this.list();
    const pending = readJson<PendingRestore>(join(this.o.stateDir, PENDING_RESTORE_FILE));
    const history = readJson<RestoreRecord[]>(join(this.o.stateDir, RESTORE_HISTORY_FILE)) ?? [];
    const last = history.at(-1) ?? null;
    const lastSuccess = r?.last_success_at ?? null;
    return {
      directory: this.o.backupDir,
      settings,
      running: this.busy !== null,
      lastAttemptAt: r?.last_attempt_at ?? null,
      lastSuccessAt: lastSuccess,
      lastError: r?.last_error ?? null,
      nextDueAt:
        this.o.db && settings.enabled
          ? lastSuccess
            ? new Date(Date.parse(lastSuccess) + settings.intervalHours * 3_600_000).toISOString()
            : this.now().toISOString()
          : null,
      totalBytes: backups.reduce((s, b) => s + Math.max(0, b.sizeBytes), 0),
      backups,
      pendingRestore: pending
        ? { file: pending.file, stagedAt: pending.stagedAt, stagedBy: pending.stagedBy }
        : null,
      lastRestore: last
        ? {
            file: last.file,
            appliedAt: last.appliedAt,
            previousDatabaseKeptAt: last.previousDatabaseKeptAt,
          }
        : null,
      note: this.o.db
        ? null
        : 'The database on this computer could not be opened, so no new backup can be taken. You can restore one of the backups below.',
    };
  }

  private needDb(): LocalDatabase {
    if (!this.o.db)
      throw new AppError(
        'UNAVAILABLE',
        'The local database is not available. See Settings › Diagnostics.',
      );
    return this.o.db;
  }

  // ---------------------------------------------------------------------------------------------
  // Taking a backup
  // ---------------------------------------------------------------------------------------------

  /** One backup/test at a time; a second request waits for the first. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.busy ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tracked = next.then(
      () => undefined,
      () => undefined,
    );
    void tracked.finally(() => {
      if (this.busy === tracked) this.busy = null;
    });
    this.busy = tracked;
    return next;
  }

  async backupNow(kind: BackupKind, actor: SessionUser | null): Promise<BackupEntry> {
    return this.exclusive(() => this.create(kind, actor));
  }

  private async create(kind: BackupKind, actor: SessionUser | null): Promise<BackupEntry> {
    const db = this.needDb();
    const at = this.now();
    run(db, 'UPDATE backup_settings SET last_attempt_at = ? WHERE id = 1', at.toISOString());
    let base = `pharmapro-backup-${stamp(at)}-${kind}`;
    for (let n = 2; existsSync(join(this.o.backupDir, `${base}.sqlite`)); n++)
      base = `pharmapro-backup-${stamp(at)}-${kind}-${n}`;
    const file = `${base}.sqlite`;
    const target = join(this.o.backupDir, file);
    const partial = `${target}.partial`;
    try {
      try {
        mkdirSync(this.o.backupDir, { recursive: true, mode: 0o700 });
        if (existsSync(partial)) unlinkSync(partial);
      } catch (e) {
        throw new AppError('BLOCKED', explainFsError(e, 'the backup folder').message);
      }
      let result: SnapshotResult;
      try {
        result = await this.runSnapshot({ mode: 'create', source: this.o.dbPath, target: partial });
      } catch (e) {
        const fsErr = (e as { code?: string }).code;
        throw new AppError(
          'BLOCKED',
          fsErr
            ? explainFsError(e, 'the backup folder').message
            : 'SQLite could not copy the database. Check the disk, then try again.',
        );
      }
      if (!result.ok) {
        rmSync(partial, { force: true });
        throw new AppError(
          'BLOCKED',
          `The copy failed its check and was discarded: ${[...result.integrity.filter((i) => i !== 'ok'), ...result.problems].slice(0, 3).join('; ')}. Run Settings › Diagnostics › Check stock ledger.`,
        );
      }
      renameSync(partial, target);
      const manifest: Manifest = {
        format: 1,
        file,
        kind,
        createdAt: at.toISOString(),
        appVersion: this.o.appVersion,
        sizeBytes: result.sizeBytes,
        sha256: result.sha256,
        credentialRemoved: result.credentialRemoved,
        summary: result.summary,
        check: {
          at: this.now().toISOString(),
          ok: true,
          integrity: result.integrity,
          problems: [],
        },
        restoreTest: null,
        extraCopy: null,
      };
      writeJsonAtomic(`${target}.json`, manifest);
      let extraWarning: string | null = null;
      const extra = this.settings().extraDirectory;
      if (extra) {
        try {
          mkdirSync(extra, { recursive: true });
          const copy = join(extra, file);
          copyFileSync(target, `${copy}.partial`);
          if (sha256File(`${copy}.partial`) !== result.sha256)
            throw Object.assign(new Error('copy differs'), { code: 'EIO' });
          renameSync(`${copy}.partial`, copy);
          manifest.extraCopy = copy;
          writeJsonAtomic(`${copy}.json`, manifest);
          writeJsonAtomic(`${target}.json`, manifest);
        } catch (e) {
          extraWarning = `Backup saved, but the extra copy failed: ${explainFsError(e, extra).message}`;
          this.log('extra copy failed', e);
        }
      }
      run(
        db,
        `UPDATE backup_settings SET last_success_at = ?, last_success_file = ?, last_error = ?,
           last_error_code = ?, consecutive_failures = 0 WHERE id = 1`,
        at.toISOString(),
        file,
        extraWarning,
        extraWarning ? 'extra_copy_failed' : null,
      );
      if (actor || kind !== 'scheduled')
        writeAudit(db, {
          userId: actor?.id ?? null,
          action: 'backup.created',
          entityType: 'backup',
          entityId: file,
          summary: `Backed up the database (${kind}, ${(result.sizeBytes / 1_048_576).toFixed(1)} MB)`,
          details: { file, sha256: result.sha256, schemaVersion: result.summary?.schemaVersion },
          at: this.now(),
        });
      this.prune();
      return { ...manifest, intact: true };
    } catch (error) {
      safeRm(partial);
      const message =
        error instanceof AppError
          ? error.message
          : 'The backup failed. Nothing on this computer was changed.';
      if (!(error instanceof AppError)) this.log('backup failed', error);
      try {
        run(
          db,
          `UPDATE backup_settings SET last_error = ?, last_error_code = 'failed',
             consecutive_failures = consecutive_failures + 1 WHERE id = 1`,
          message,
        );
      } catch {
        // the database itself may be the problem; the error is still returned
      }
      throw error instanceof AppError ? error : new AppError('BLOCKED', message);
    }
  }

  /** Keeps the configured number and size; never deletes the newest checked or restore-tested copy. */
  prune(): string[] {
    const s = this.settings();
    const pendingFile = readJson<PendingRestore>(join(this.o.stateDir, PENDING_RESTORE_FILE))?.file;
    const all = this.list(); // newest first
    const protectedFiles = new Set<string>();
    const newestChecked = all.find(
      (b) => b.intact && b.check.ok && (b.kind === 'scheduled' || b.kind === 'manual'),
    );
    const newestTested = all.find((b) => b.intact && b.restoreTest?.ok);
    for (const b of [newestChecked, newestTested]) if (b) protectedFiles.add(b.file);
    if (pendingFile) protectedFiles.add(pendingFile);
    const doomed: string[] = [];
    const regular = all.filter((b) => b.kind === 'scheduled' || b.kind === 'manual');
    regular.slice(s.keepCount).forEach((b) => doomed.push(b.file));
    let total = regular.slice(0, s.keepCount).reduce((t, b) => t + b.sizeBytes, 0);
    for (const b of [...regular.slice(0, s.keepCount)].reverse()) {
      if (total <= s.maxTotalMb * 1_048_576) break;
      if (protectedFiles.has(b.file)) continue;
      doomed.push(b.file);
      total -= b.sizeBytes;
    }
    for (const kind of ['pre-upgrade', 'pre-restore'] as const)
      all
        .filter((b) => b.kind === kind)
        .slice(KEEP_SPECIAL)
        .forEach((b) => doomed.push(b.file));
    const removed: string[] = [];
    for (const f of doomed) {
      if (protectedFiles.has(f)) continue;
      try {
        rmSync(join(this.o.backupDir, f), { force: true });
        rmSync(join(this.o.backupDir, `${f}.json`), { force: true });
        removed.push(f);
      } catch (e) {
        this.log(`could not remove old backup ${f}`, e);
      }
    }
    return removed;
  }

  // ---------------------------------------------------------------------------------------------
  // Restore test (separate temporary folder; the live database is never touched)
  // ---------------------------------------------------------------------------------------------

  private manifestOf(file: string): Manifest {
    const m = readJson<Manifest>(join(this.o.backupDir, `${file}.json`));
    if (!m || !existsSync(join(this.o.backupDir, file)))
      throw new AppError('NOT_FOUND', 'That backup is no longer in the backup folder.');
    return m;
  }

  async testRestore(file: string): Promise<RestoreTest> {
    return this.exclusive(async () => (await this.restoreTestOf(file)).result);
  }

  /**
   * Copies the backup into a new temporary folder, checks it is byte-identical to its manifest,
   * opens it like the app would (upgrading an older copy with the current migrations), reconciles
   * the stock ledger and compares the totals with the manifest. Optionally checks administrator
   * credentials against the restored copy before the temporary copy is deleted.
   */
  private async restoreTestOf(
    file: string,
    credentials?: { username: string; password: string },
  ): Promise<{ result: RestoreTest; admin: { id: string; name: string } | null }> {
    const m = this.manifestOf(file);
    const tmp = mkdtempSync(join(tmpdir(), 'pharmapro-restore-test-'));
    const problems: string[] = [];
    let schemaVersionAfter = 0;
    let admin: { id: string; name: string } | null = null;
    try {
      const copy = join(tmp, 'pharmapro.sqlite');
      copyFileSync(join(this.o.backupDir, file), copy);
      if (sha256File(copy) !== m.sha256)
        problems.push(
          'The backup file has changed or is damaged since it was made (checksum differs).',
        );
      else {
        const inspect = await this.runSnapshot({ mode: 'inspect', target: copy });
        if (!inspect.ok)
          problems.push(...inspect.integrity.filter((i) => i !== 'ok'), ...inspect.problems);
        else {
          let db: LocalDatabase | null = null;
          try {
            db = openLocalDatabase(copy);
            migrate(db, this.o.migrations);
            schemaVersionAfter =
              one<{ v: number }>(db, 'SELECT max(version) AS v FROM schema_migrations')?.v ?? 0;
            const ledger = new InventoryService(db, () =>
              karachiToday(this.now()),
            ).checkIntegrity();
            if (ledger.mismatches.length > 0)
              problems.push(
                `${ledger.mismatches.length} batches do not match the stock ledger after restore`,
              );
            const after = await this.runSnapshot({ mode: 'inspect', target: copy });
            problems.push(...after.problems);
            const before = m.summary;
            const now = after.summary;
            if (before && now) {
              for (const key of [
                'sales',
                'salesTotalPaisa',
                'paymentsPaisa',
                'returns',
                'refundsPaisa',
                'movements',
                'stockOnHandBase',
                'products',
                'batches',
                'latestSeq',
              ] as const)
                if (before[key] !== now[key])
                  problems.push(
                    `After restore ${key} is ${now[key]}, the backup recorded ${before[key]}`,
                  );
            }
            if (credentials) {
              const user = one<{ id: string; display_name: string; password_hash: string }>(
                db,
                "SELECT id, display_name, password_hash FROM users WHERE username = ? AND role = 'admin' AND is_active = 1",
                credentials.username,
              );
              if (user && (await verifyPassword(credentials.password, user.password_hash)))
                admin = { id: user.id, name: user.display_name };
            }
          } catch (e) {
            problems.push(`The backup could not be opened and upgraded: ${(e as Error).message}`);
          } finally {
            db?.close();
          }
        }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    const result: RestoreTest = {
      at: this.now().toISOString(),
      ok: problems.length === 0,
      schemaVersionAfter,
      problems,
    };
    writeJsonAtomic(join(this.o.backupDir, `${file}.json`), { ...m, restoreTest: result });
    return { result, admin };
  }

  // ---------------------------------------------------------------------------------------------
  // Staging a restore (applied at the next start by restore-apply.ts)
  // ---------------------------------------------------------------------------------------------

  async stageRestore(input: IpcParsedInput<'stageRestore'>): Promise<BackupStatus> {
    if (this.now().getTime() < this.stageLockedUntil)
      throw new AppError(
        'RATE_LIMITED',
        'Too many wrong attempts. Wait 5 minutes, then try again.',
      );
    return this.exclusive(async () => {
      const m = this.manifestOf(input.file);
      const { result, admin } = await this.restoreTestOf(input.file, input);
      if (!result.ok)
        throw new AppError(
          'BLOCKED',
          `This backup failed its restore test: ${result.problems.slice(0, 2).join('; ')}`,
        );
      if (!admin) {
        this.stageFailures++;
        if (this.stageFailures >= STAGE_MAX_FAILURES) {
          this.stageFailures = 0;
          this.stageLockedUntil = this.now().getTime() + STAGE_LOCK_MS;
        }
        throw new AppError(
          'VALIDATION',
          'Enter the user name and password of an administrator as they were when this backup was made.',
          { password: 'Not an active administrator in this backup' },
        );
      }
      this.stageFailures = 0;
      const at = this.now();
      const pending: PendingRestore = {
        file: input.file,
        backupPath: join(this.o.backupDir, input.file),
        sha256: m.sha256,
        stagedAt: at.toISOString(),
        stagedBy: admin.name,
        stagedById: admin.id,
        phase: 'staged',
      };
      writeJsonAtomic(join(this.o.stateDir, PENDING_RESTORE_FILE), pending);
      if (this.o.db)
        try {
          const known = one<{ id: string }>(
            this.o.db,
            'SELECT id FROM users WHERE id = ?',
            admin.id,
          );
          writeAudit(this.o.db, {
            userId: known ? admin.id : null,
            action: 'backup.restore_staged',
            entityType: 'backup',
            entityId: input.file,
            summary: `Chose to restore the backup ${input.file} at the next start (${admin.name})`,
            at,
          });
        } catch (e) {
          this.log('could not audit staged restore', e);
        }
      return this.status();
    });
  }

  cancelStagedRestore(): BackupStatus {
    const path = join(this.o.stateDir, PENDING_RESTORE_FILE);
    const pending = readJson<PendingRestore>(path);
    if (pending && pending.phase !== 'staged')
      throw new AppError(
        'CONFLICT',
        'The restore has already started; restart the app to finish it.',
      );
    rmSync(path, { force: true });
    return this.status();
  }

  restartToApply(): void {
    if (!readJson<PendingRestore>(join(this.o.stateDir, PENDING_RESTORE_FILE)))
      throw new AppError('CONFLICT', 'No restore is waiting.');
    if (!this.o.relaunch)
      throw new AppError('UNAVAILABLE', 'Close and reopen PharmaPro to finish the restore.');
    this.o.relaunch();
  }

  // ---------------------------------------------------------------------------------------------
  // Schedule
  // ---------------------------------------------------------------------------------------------

  isDue(): boolean {
    const s = this.settings();
    if (!this.o.db || !s.enabled || this.busy) return false;
    const last = this.row()?.last_success_at;
    return !last || this.now().getTime() - Date.parse(last) >= s.intervalHours * 3_600_000;
  }

  /** Runs a scheduled backup if one is due. Failures are recorded and shown, never thrown. */
  async tick(): Promise<void> {
    if (!this.isDue()) return;
    try {
      await this.backupNow('scheduled', null);
    } catch (e) {
      this.log('scheduled backup failed', e);
    }
  }

  start(firstDelayMs = 120_000, everyMs = 5 * 60_000): void {
    if (this.timer || !this.o.db) return;
    setTimeout(() => void this.tick(), firstDelayMs).unref?.();
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
