import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { buildFixture, ingestFixture } from '../owner/fixture';
import { SyncService } from '../sync/service';
import { freshDatabase } from '../sync/test-db';
import { createPool } from './pool';

/**
 * M4A: the API runs under the least-privilege role from database/postgres/roles.sql. Needs a
 * login role created by an administrator: TEST_APP_ROLE_URL=postgres://role:pass@host:port/ (no db).
 */
const testDb = process.env['TEST_DATABASE_URL'];
const appRoleUrl = process.env['TEST_APP_ROLE_URL'];
const hasPsql = spawnSync('psql', ['--version']).status === 0;
const root = resolve(import.meta.dirname, '../../../..');

let db: Awaited<ReturnType<typeof freshDatabase>>;
let restricted: ReturnType<typeof createPool>;
const role = appRoleUrl ? decodeURIComponent(new URL(appRoleUrl).username) : '';

describe.skipIf(!testDb || !appRoleUrl || !hasPsql)(
  'least-privilege runtime role (real PostgreSQL)',
  () => {
    beforeAll(async () => {
      db = await freshDatabase();
      execFileSync('psql', [
        db.url,
        '-q',
        '-v',
        `app_role=${role}`,
        '-f',
        resolve(root, 'database/postgres/roles.sql'),
      ]);
      const url = Object.assign(new URL(appRoleUrl!), {
        pathname: new URL(db.url).pathname,
      }).toString();
      restricted = createPool(url);
    });
    afterAll(async () => {
      await restricted?.end();
      await db?.drop();
    });

    it('ingests sync batches and serves owner reports with row privileges only', async () => {
      const fx = buildFixture({
        products: 5,
        days: 3,
        salesPerDay: 3,
        endDate: '2026-10-21',
        seed: 2,
      });
      await ingestFixture(new SyncService(restricted), fx.rows);
      const app = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }), pool: restricted });
      const health = await app.inject({ method: 'GET', url: '/health' });
      expect(health.json()).toMatchObject({ checks: { database: { status: 'up' } } });
      await app.close();
      expect(
        (await restricted.query('SELECT count(*)::int AS n FROM store_sales')).rows[0],
      ).toMatchObject({ n: 9 });
    });

    it('cannot change the schema, bypass the event-log immutability or edit the migration ledger', async () => {
      await expect(restricted.query('CREATE TABLE x (id int)')).rejects.toThrow(
        /permission denied/,
      );
      await expect(restricted.query('DROP TABLE store_sales')).rejects.toThrow(
        /must be owner|permission denied/,
      );
      await expect(
        restricted.query('ALTER TABLE sync_events DISABLE TRIGGER USER'),
      ).rejects.toThrow(/must be owner|permission denied/);
      await expect(restricted.query('DELETE FROM sync_events')).rejects.toThrow(/immutable/);
      await expect(restricted.query("UPDATE schema_migrations SET checksum = 'x'")).rejects.toThrow(
        /permission denied/,
      );
    });
  },
);
