import { dirname, join } from 'node:path';
import type { LocalDatabaseStatus } from '@pharmapro/contracts';
import { listAppliedMigrations, migrate, MigrationError } from './migrate';
import type { Migration } from './migrate';
import { openLocalDatabase, readPragma, sqliteVersion } from './sqlite';
import type { LocalDatabase } from './sqlite';
import { writePreUpgradeBackup } from '../services/backup/backup-service';

export const DATABASE_FILE_NAME = 'pharmapro.sqlite';

export interface LocalDatabaseHandle {
  db: LocalDatabase | null;
  status: () => LocalDatabaseStatus;
  close: () => void;
}

/**
 * Opens (creating if needed) the workstation database under `dataDir`, runs migrations and
 * reports a plain-language status. Never throws: a failure becomes an `error` status so the
 * app can still start and explain the problem (OPS-03, UX-11).
 */
/** Default backup folder: beside, never inside, the live database folder. */
export const defaultBackupDir = (dataDir: string) => join(dirname(dataDir), 'backups');

class DamagedDatabaseError extends Error {}

export function initLocalDatabase(
  dataDir: string,
  migrations: Migration[],
  options: { backupDir?: string; appVersion?: string } = {},
): LocalDatabaseHandle {
  const path = join(dataDir, DATABASE_FILE_NAME);
  const backupDir = options.backupDir ?? defaultBackupDir(dataDir);
  let db: LocalDatabase | null = null;
  try {
    db = openLocalDatabase(path);
    // A damaged file is refused before anything (including a migration) writes to it.
    const check = db.prepare('PRAGMA quick_check').all() as Array<Record<string, unknown>>;
    const findings = check.map((r) => String(Object.values(r)[0]));
    if (findings.length !== 1 || findings[0] !== 'ok')
      throw new DamagedDatabaseError(findings.slice(0, 3).join('; '));
    migrate(db, migrations, {
      // Consistent copy via SQLite itself, not a raw file copy (OPS-01, OPS-04).
      beforeUpgrade: (from) => {
        try {
          writePreUpgradeBackup({
            dbPath: path,
            backupDir,
            fromVersion: from,
            appVersion: options.appVersion ?? 'unknown',
          });
        } catch (e) {
          console.error('[db] pre-upgrade backup failed:', e);
          throw new MigrationError(
            `The safety copy before the upgrade could not be written to ${backupDir} (check free disk space), so the upgrade was not started. Your data is unchanged.`,
          );
        }
      },
    });
  } catch (error) {
    const message =
      error instanceof MigrationError
        ? `Local database could not be upgraded. ${error.message}`
        : error instanceof DamagedDatabaseError ||
            /malformed|not a database|corrupt/i.test(String((error as Error).message))
          ? 'The database file on this computer is damaged. Restore the latest backup (shown below), or contact support. Nothing was changed.'
          : 'Local database could not be opened. Check disk space and folder permissions.';
    console.error('[db] initialisation failed:', error);
    try {
      db?.close();
    } catch {
      // ignore: already failing
    }
    return { db: null, status: () => ({ state: 'error', path, message }), close: () => {} };
  }

  const ready = db;
  return {
    db: ready,
    status: () => {
      const applied = listAppliedMigrations(ready);
      return {
        state: 'ready',
        path,
        schemaVersion: applied.at(-1)?.version ?? 0,
        appliedMigrations: applied.map(({ version, name, appliedAt }) => ({
          version,
          name,
          appliedAt,
        })),
        journalMode: readPragma(ready, 'journal_mode'),
        foreignKeys: readPragma(ready, 'foreign_keys') === '1',
        sqliteVersion: sqliteVersion(ready),
      };
    },
    close: () => ready.close(),
  };
}
