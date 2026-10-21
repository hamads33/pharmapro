import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { postgresSyncMigration, sqliteSyncMigration } from '../scripts/sync-schema';

const root = resolve(import.meta.dirname, '..');
describe('M3A sync migrations are generated from SYNC_TABLES', () => {
  it('the committed SQLite and PostgreSQL migrations match the specification', () => {
    expect(readFileSync(resolve(root, 'database/sqlite/migrations/0006_sync_journal.sql'), 'utf8')).toBe(
      sqliteSyncMigration(),
    );
    expect(readFileSync(resolve(root, 'database/postgres/migrations/0002_sync.sql'), 'utf8')).toBe(
      postgresSyncMigration(),
    );
  });
  it('never syncs credentials', () => {
    const sql = sqliteSyncMigration();
    expect(sql).not.toMatch(/password_hash|failed_attempts|locked_until|username/);
  });
});
