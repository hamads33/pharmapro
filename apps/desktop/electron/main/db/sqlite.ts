import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Local SQLite access lives ONLY in the Electron main process (PRD §8).
 *
 * Driver: Node's built-in `node:sqlite` (bundled with Electron's Node 22). It avoids a native
 * addon rebuild per Electron ABI. It is still flagged experimental upstream, so all access goes
 * through this module; swapping to better-sqlite3 later is a local change (docs/ARCHITECTURE.md).
 */
export type LocalDatabase = DatabaseSync;

export function openLocalDatabase(path: string): LocalDatabase {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    applyConnectionPragmas(db);
  } catch (error) {
    // e.g. a damaged file ("not a database"): never leave it open. On Windows an open handle
    // locks the file, so it could not be moved aside or replaced by a restore.
    db.close();
    throw error;
  }
  return db;
}

export function applyConnectionPragmas(db: LocalDatabase): void {
  // WAL keeps readers non-blocking; synchronous=FULL favours durability of completed sales over
  // write speed (a POS writes rarely). Foreign keys are off by default in SQLite.
  // busy_timeout FIRST: switching to WAL needs a lock, and without the timeout a connection that
  // opens while another one is writing fails at once with "database is locked".
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = FULL');
  db.exec('PRAGMA foreign_keys = ON');
}

export function readPragma(db: LocalDatabase, name: 'journal_mode' | 'foreign_keys'): string {
  const row = db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined;
  return String(row ? Object.values(row)[0] : '');
}

export function sqliteVersion(db: LocalDatabase): string {
  const row = db.prepare('SELECT sqlite_version() AS v').get() as { v: string };
  return row.v;
}
