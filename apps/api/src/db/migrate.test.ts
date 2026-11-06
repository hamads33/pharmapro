import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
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
      '0008_support_requests',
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

  it('upgrades existing purpose-less consent without inventing consent or deleting its history', async () => {
    const upgradeSchema = `m7a_upgrade_${process.pid}`;
    const upgrade = createPool(
      `${testDb}${testDb?.includes('?') ? '&' : '?'}options=-c%20search_path%3D${upgradeSchema}`,
    );
    try {
      await upgrade.query(`CREATE SCHEMA ${upgradeSchema}`);
      const migrations = loadPgMigrations(defaultMigrationsDir());
      await migratePostgres(upgrade, migrations.slice(0, 7));
      const account = randomUUID(),
        grant = randomUUID();
      await upgrade.query(
        "INSERT INTO owner_accounts(id,email,display_name) VALUES($1,'legacy@example.test','Existing owner')",
        [account],
      );
      await upgrade.query(
        "INSERT INTO sync_installation(installation_id) VALUES('legacy-installation')",
      );
      await upgrade.query(
        "INSERT INTO owner_support_grants(id,account_id,customer_id,installation_id,operator_id,scopes,expires_at) VALUES($1,$2,'customer-A','legacy-installation',$3,ARRAY['accounts'],now()+interval '15 minutes')",
        [grant, account, randomUUID()],
      );
      expect((await migratePostgres(upgrade, migrations)).applied).toEqual([
        '0008_support_requests',
      ]);
      const old = (
        await upgrade.query(
          'SELECT purpose,revoked_at,account_id FROM owner_support_grants WHERE id=$1',
          [grant],
        )
      ).rows[0];
      expect(old.purpose).toBeNull();
      expect(old.revoked_at).not.toBeNull();
      expect(old.account_id).toBe(account);
      expect(
        (await upgrade.query('SELECT action FROM owner_support_audit WHERE grant_id=$1', [grant]))
          .rows,
      ).toEqual([{ action: 'grant.security_revoked' }]);
      expect(
        Number((await upgrade.query('SELECT count(*) AS n FROM owner_accounts')).rows[0].n),
      ).toBe(1);
    } finally {
      await upgrade.query(`DROP SCHEMA IF EXISTS ${upgradeSchema} CASCADE`);
      await upgrade.end();
    }
  });
});
