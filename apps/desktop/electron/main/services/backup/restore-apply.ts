import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fsyncFile, readJson, sha256File, writeJsonAtomic } from './files';
import { PENDING_RESTORE_FILE, RESTORE_HISTORY_FILE } from './backup-service';
import type { PendingRestore, RestoreRecord } from './backup-service';

export type RestorePhase = 'verify' | 'move' | 'copy' | 'finish';

export interface ApplyRestoreOptions {
  /** App user-data folder (holds restore-pending.json). */
  stateDir: string;
  /** Live database folder. */
  dataDir: string;
  dbFileName: string;
  now?: () => Date;
  /** Test hook: throw here to simulate a crash or power cut between steps. */
  failpoint?: (phase: RestorePhase) => void;
}

export type ApplyRestoreResult =
  | { state: 'none' }
  | { state: 'applied'; record: RestoreRecord }
  /** The database must NOT be opened (it could be missing mid-restore); the app shows `message`. */
  | { state: 'blocked'; message: string };

/**
 * Applies a restore an administrator staged, BEFORE the database is opened (never while the app
 * runs). Every step is recorded in restore-pending.json first, so an interruption (crash, power
 * cut, killed process) resumes at the next start without losing anything:
 *
 *   staged  → the backup is re-verified against its checksum
 *   moving  → the live database and its -wal/-shm companions are MOVED (not deleted) into
 *             replaced-databases/<time>/ — together, so that copy stays consistent
 *   copying → the backup is copied to <db>.restoring, flushed, checked, then renamed into place
 *   done    → recorded in restore-history.json; restore-pending.json removed
 *
 * If anything is wrong the live database is left (or put back) where it was, or the app refuses
 * to open any database until someone looks; it never creates a fresh empty database instead.
 */
export function applyPendingRestore(o: ApplyRestoreOptions): ApplyRestoreResult {
  const now = o.now ?? (() => new Date());
  const pendingPath = join(o.stateDir, PENDING_RESTORE_FILE);
  const pending = readJson<PendingRestore>(pendingPath);
  if (!pending) {
    if (existsSync(pendingPath))
      return {
        state: 'blocked',
        message: `A restore was started but its record (${pendingPath}) is unreadable. Nothing was opened. Contact support.`,
      };
    return { state: 'none' };
  }
  const live = join(o.dataDir, o.dbFileName);
  const restoring = `${live}.restoring`;
  const fail = (phase: RestorePhase) => o.failpoint?.(phase);
  const save = (p: PendingRestore) => writeJsonAtomic(pendingPath, p);

  try {
    let p = pending;
    if (p.phase === 'staged') {
      fail('verify');
      if (!existsSync(p.backupPath) || sha256File(p.backupPath) !== p.sha256) {
        // Nothing has been touched yet: keep using the current database.
        renameSync(pendingPath, join(o.stateDir, `restore-cancelled-${Date.now()}.json`));
        return {
          state: 'blocked',
          message: `The chosen backup ${p.file} is missing or has changed since it was chosen, so it was NOT restored. Close and reopen Behtreen POS to continue with the current database.`,
        };
      }
      const replacedDir = join(
        o.stateDir,
        'replaced-databases',
        now().toISOString().replace(/[:.]/g, '-'),
      );
      p = { ...p, phase: 'moving', replacedDir };
      save(p);
    }
    if (p.phase === 'moving') {
      mkdirSync(p.replacedDir!, { recursive: true });
      for (const suffix of ['', '-wal', '-shm']) {
        fail('move');
        const from = `${live}${suffix}`;
        if (existsSync(from)) renameSync(from, join(p.replacedDir!, `${o.dbFileName}${suffix}`));
      }
      p = { ...p, phase: 'copying' };
      save(p);
    }
    if (p.phase === 'copying') {
      if (!existsSync(live)) {
        // A brand-new computer has no data folder yet.
        mkdirSync(o.dataDir, { recursive: true });
        rmSync(restoring, { force: true });
        copyFileSync(p.backupPath, restoring);
        fail('copy');
        fsyncFile(restoring);
        if (sha256File(restoring) !== p.sha256) {
          rmSync(restoring, { force: true });
          return {
            state: 'blocked',
            message: `The backup could not be copied correctly (checksum differs). The previous database is safe in ${p.replacedDir}. Contact support.`,
          };
        }
        renameSync(restoring, live);
      } else if (sha256File(live) !== p.sha256) {
        // Only possible if someone put a file there by hand during the restore.
        return {
          state: 'blocked',
          message: `An unexpected database file appeared during the restore. Nothing was opened. The previous database is in ${p.replacedDir}. Contact support.`,
        };
      }
      fail('finish');
      const record: RestoreRecord = {
        file: p.file,
        appliedAt: now().toISOString(),
        previousDatabaseKeptAt: p.replacedDir!,
        stagedById: p.stagedById,
      };
      const historyPath = join(o.stateDir, RESTORE_HISTORY_FILE);
      const history = readJson<RestoreRecord[]>(historyPath) ?? [];
      writeJsonAtomic(historyPath, [...history, record]);
      rmSync(pendingPath, { force: true });
      return { state: 'applied', record };
    }
    return {
      state: 'blocked',
      message: 'Unknown restore state. Nothing was opened. Contact support.',
    };
  } catch (error) {
    if ((error as { failpoint?: boolean }).failpoint) throw error; // simulated crash (tests)
    return {
      state: 'blocked',
      message: `The restore could not finish (${(error as Error).message}). Nothing was deleted; restart Behtreen POS to try again or contact support.`,
    };
  }
}
