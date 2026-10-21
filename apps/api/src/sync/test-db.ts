import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { defaultMigrationsDir, loadPgMigrations, migratePostgres } from '../db/migrate';
import { createPool } from '../db/pool';
import type { Pool } from '../db/pool';

/**
 * A fresh, fully migrated PostgreSQL database per test (real PostgreSQL, never a mock). Requires
 * TEST_DATABASE_URL pointing at a server where the role may CREATE DATABASE.
 */
export async function freshDatabase(base = process.env['TEST_DATABASE_URL']!) {
  const name = `pp_sync_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(base);
  url.pathname = `/${name}`;
  const pool: Pool = createPool(url.toString());
  await migratePostgres(pool, loadPgMigrations(defaultMigrationsDir()));
  return {
    url: url.toString(),
    pool,
    drop: async () => {
      await pool.end();
      const c = new pg.Client({ connectionString: base });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}
