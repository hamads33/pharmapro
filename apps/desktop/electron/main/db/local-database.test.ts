import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATABASE_FILE_NAME, defaultBackupDir, initLocalDatabase } from './local-database';
import { loadMigrations } from './migrate';
import { SQLITE_MIGRATIONS } from './migrations';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pharmapro-db-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('initLocalDatabase', () => {
  it('creates the database file, applies migrations and reports WAL + foreign keys', () => {
    const dir = join(tempDir(), 'nested', 'data');
    const handle = initLocalDatabase(dir, SQLITE_MIGRATIONS);
    const status = handle.status();
    handle.close();
    expect(status.state).toBe('ready');
    if (status.state !== 'ready') return;
    expect(status.path).toBe(join(dir, DATABASE_FILE_NAME));
    expect(status.schemaVersion).toBe(SQLITE_MIGRATIONS.length);
    expect(status.journalMode).toBe('wal');
    expect(status.foreignKeys).toBe(true);
    expect(readdirSync(dir)).toContain(DATABASE_FILE_NAME);
  });

  it('survives restart without re-applying migrations', () => {
    const dir = tempDir();
    initLocalDatabase(dir, SQLITE_MIGRATIONS).close();
    const handle = initLocalDatabase(dir, SQLITE_MIGRATIONS);
    const status = handle.status();
    handle.close();
    expect(status.state === 'ready' && status.appliedMigrations).toHaveLength(
      SQLITE_MIGRATIONS.length,
    );
  });

  it('snapshots the database before upgrading an existing schema', () => {
    const dir = join(tempDir(), 'data');
    initLocalDatabase(dir, SQLITE_MIGRATIONS).close();
    const next = loadMigrations({
      ...Object.fromEntries(
        SQLITE_MIGRATIONS.map((m) => [
          `/m/${String(m.version).padStart(4, '0')}_${m.name}.sql`,
          m.sql,
        ]),
      ),
      [`/m/${String(SQLITE_MIGRATIONS.length + 1).padStart(4, '0')}_next.sql`]:
        'CREATE TABLE later (id INTEGER) STRICT;',
    });
    const handle = initLocalDatabase(dir, next);
    handle.close();
    // Written to the backup folder beside (not inside) the live database folder, with a manifest.
    const backups = readdirSync(defaultBackupDir(dir));
    const copy = backups.find((f) =>
      f.endsWith(`-pre-upgrade-v${SQLITE_MIGRATIONS.length}.sqlite`),
    );
    expect(copy).toBeDefined();
    expect(backups).toContain(`${copy}.json`);
    expect(readdirSync(dir).some((f) => f.includes('pre-upgrade'))).toBe(false);
  });

  it('returns a plain-language error instead of throwing when the file is not a database', () => {
    const dir = tempDir();
    writeFileSync(join(dir, DATABASE_FILE_NAME), 'this is not sqlite '.repeat(100));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handle = initLocalDatabase(dir, SQLITE_MIGRATIONS);
    const status = handle.status();
    expect(handle.db).toBeNull();
    expect(logged).toHaveBeenCalled(); // full error goes to the log, not the UI
    logged.mockRestore();
    expect(status).toMatchObject({ state: 'error', path: join(dir, DATABASE_FILE_NAME) });
    if (status.state === 'error') expect(status.message).not.toMatch(/at .*\.ts:\d+/);
  });
});
