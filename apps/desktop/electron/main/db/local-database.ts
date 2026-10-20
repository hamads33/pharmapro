import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { LocalDatabaseStatus } from '@pharmapro/contracts';
import { listAppliedMigrations, migrate, MigrationError } from './migrate';
import type { Migration } from './migrate';
import { openLocalDatabase, readPragma, sqliteVersion } from './sqlite';
import type { LocalDatabase } from './sqlite';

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
export function initLocalDatabase(dataDir: string, migrations: Migration[]): LocalDatabaseHandle {
  const path = join(dataDir, DATABASE_FILE_NAME);
  let db: LocalDatabase | null = null;
  try {
    db = openLocalDatabase(path);
    const opened = db;
    migrate(opened, migrations, {
      beforeUpgrade: (from) => {
        // Consistent snapshot via SQLite itself, not a raw file copy (OPS-01).
        const snapshot = join(dataDir, `pharmapro.pre-upgrade-v${from}-${Date.now()}.sqlite`);
        if (!existsSync(snapshot)) opened.exec(`VACUUM INTO '${snapshot.replaceAll("'", "''")}'`);
      },
    });
  } catch (error) {
    const message =
      error instanceof MigrationError
        ? `Local database could not be upgraded. ${error.message}`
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
