import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { defaultMigrationsDir, loadPgMigrations, migratePostgres } from './db/migrate';
import { createPool } from './db/pool';
import type { Pool } from './db/pool';

/** A fresh, migrated licensing database per test (real PostgreSQL). Needs TEST_DATABASE_URL. */
export async function freshLicenseDatabase(base = process.env['TEST_DATABASE_URL']!) {
  const name = `pp_lic_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(base);
  url.pathname = `/${name}`;
  const pool: Pool = createPool(url.toString());
  await migratePostgres(pool, loadPgMigrations(defaultMigrationsDir()));
  return {
    name,
    url: url.toString(),
    pool,
    drop: async () => {
      await pool.end();
      const c = new pg.Client({ connectionString: base });
      await c.connect();
      try {
        for (let attempt = 1; ; attempt++) {
          try {
            await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
            break;
          } catch (e) {
            if ((e as { code?: string }).code !== '42501' || attempt >= 20) throw e;
            await new Promise((r) => setTimeout(r, 250));
          }
        }
      } finally {
        await c.end();
      }
    },
  };
}
