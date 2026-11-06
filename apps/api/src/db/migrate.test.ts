import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  defaultMigrationsDir,
  loadPgMigrations,
  migratePostgres,
  PgMigrationError,
} from './migrate';
import { createPool } from './pool';
import type { Pool } from './pool';

describe('loadPgMigrations', () => {
  it('loads the real repository migrations in order', () => {
    const list = loadPgMigrations(defaultMigrationsDir());
    expect(list[0]).toMatchObject({ version: 1, name: 'foundation' });
  });

  it('rejects gaps and invalid names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pgmig-'));
    try {
      writeFileSync(join(dir, '0002_x.sql'), 'SELECT 1');
      expect(() => loadPgMigrations(dir)).toThrow(PgMigrationError);
      writeFileSync(join(dir, 'bad.sql'), 'SELECT 1');
      expect(() => loadPgMigrations(dir)).toThrow(/Invalid migration file name/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Runs only with a disposable database: TEST_DATABASE_URL=postgres://.../pharmapro_test
const testDb = process.env['TEST_DATABASE_URL'];
describe.skipIf(!testDb)('migratePostgres (real PostgreSQL)', () => {
  let pool: Pool;
  const schema = `m0_test_${process.pid}`;

  beforeAll(async () => {
    pool = createPool(
      `${testDb}${testDb?.includes('?') ? '&' : '?'}options=-c%20search_path%3D${schema}`,
    );
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}`);
  });
  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.end();
  });

  it('applies the real migrations, then is a no-op on repeat', async () => {
    const migrations = loadPgMigrations(defaultMigrationsDir());
    const first = await migratePostgres(pool, migrations);
    expect(first.applied).toEqual([
      '0001_foundation',
      '0002_sync',
      '0003_owner_dashboard',
      '0004_owner_mfa',
      '0005_rate_limits',
      '0006_support_access',
      '0007_support_consent',
    ]);
    const second = await migratePostgres(pool, migrations);
    expect(second.applied).toEqual([]);
    const { rows } = await pool.query('SELECT value FROM service_metadata WHERE key = $1', [
      'created_by_milestone',
    ]);
    expect(rows[0]?.value).toBe('M0');
  });

  it('rolls back a failing migration and refuses edited history', async () => {
    const migrations = loadPgMigrations(defaultMigrationsDir());
    const bad = {
      version: migrations.length + 1,
      name: 'bad',
      sql: 'CREATE TABLE half_done (id int); SELECT * FROM missing;',
      checksum: 'x',
    };
    await expect(migratePostgres(pool, [...migrations, bad])).rejects.toThrow(
      /failed and was rolled back/,
    );
    const { rows } = await pool.query("SELECT to_regclass('half_done') AS t");
    expect(rows[0]?.t).toBeNull();
    const edited = migrations.map((m) => ({ ...m, checksum: 'changed' }));
    await expect(migratePostgres(pool, edited)).rejects.toThrow(/was changed after it was applied/);
  });
});
