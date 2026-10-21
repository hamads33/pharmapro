import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { SyncService } from '../sync/service';
import { freshDatabase } from '../sync/test-db';
import { AttemptLimiter } from './attempt-limiter';

const testDb = process.env['TEST_DATABASE_URL'];
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

describe.skipIf(!testDb)('durable attempt limits (real PostgreSQL)', () => {
  async function db() {
    const d = await freshDatabase();
    cleanup.push(d.drop);
    return d;
  }

  it('blocks after the limit, survives a new limiter instance (API restart), stores no address', async () => {
    const d = await db();
    const a = new AttemptLimiter(d.pool, 'owner_login', 3, 60_000);
    for (let i = 0; i < 2; i++) await a.fail('203.0.113.7');
    expect(await a.blocked('203.0.113.7')).toBe(false);
    await a.fail('203.0.113.7');
    expect(await a.blocked('203.0.113.7')).toBe(true);
    // "Restart": a brand-new limiter on the same database still blocks.
    const b = new AttemptLimiter(d.pool, 'owner_login', 3, 60_000);
    expect(await b.blocked('203.0.113.7')).toBe(true);
    expect(await b.blocked('203.0.113.8')).toBe(false);
    // Buckets are independent.
    expect(await new AttemptLimiter(d.pool, 'pairing', 3, 60_000).blocked('203.0.113.7')).toBe(
      false,
    );
    const rows = await d.pool.query('SELECT * FROM api_attempt_limits');
    expect(JSON.stringify(rows.rows)).not.toContain('203.0.113');
  });

  it('counts concurrent failures exactly and opens again after the window', async () => {
    const d = await db();
    const a = new AttemptLimiter(d.pool, 'owner_mfa', 25, 60_000);
    await Promise.all(Array.from({ length: 25 }, () => a.fail('198.51.100.1')));
    const r = await d.pool.query('SELECT hits FROM api_attempt_limits');
    expect(r.rows).toEqual([{ hits: 25 }]);
    expect(await a.blocked('198.51.100.1')).toBe(true);
    await d.pool.query("UPDATE api_attempt_limits SET until = now() - interval '1 second'");
    expect(await a.blocked('198.51.100.1')).toBe(false);
    await a.fail('198.51.100.1'); // a new window starts at 1
    expect((await d.pool.query('SELECT hits FROM api_attempt_limits')).rows).toEqual([{ hits: 1 }]);
  });

  it('pairing stays refused after the API restarts', async () => {
    const d = await db();
    const start = async () => {
      const app: FastifyInstance = await buildApp({
        config: loadConfig({ NODE_ENV: 'test' }),
        pool: d.pool,
      });
      return app;
    };
    const body = (pairingCode: string) => ({
      pairingCode,
      installationId: 'b'.repeat(32),
      deviceName: 'X',
      appVersion: '0',
    });
    const first = await start();
    for (let i = 0; i < 5; i++)
      await first.inject({
        method: 'POST',
        url: '/sync/v1/enroll',
        payload: body(`AAAA-BBBB-CC${i}`),
      });
    await first.close();
    const second = await start();
    cleanup.push(() => second.close());
    const { code } = await new SyncService(d.pool).createPairingCode();
    const r = await second.inject({ method: 'POST', url: '/sync/v1/enroll', payload: body(code) });
    expect(r.statusCode).toBe(429);
  });

  it('falls back to process memory without a database', async () => {
    const a = new AttemptLimiter(null, 'owner_login', 2, 60_000);
    await a.fail('x');
    await a.fail('x');
    expect(await a.blocked('x')).toBe(true);
    expect(await a.blocked('y')).toBe(false);
  });
});
