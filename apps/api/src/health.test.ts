import { afterEach, describe, expect, it } from 'vitest';
import { ApiHealth } from '@pharmapro/contracts';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { loadConfig } from './config';
import { createPool } from './db/pool';

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

describe('GET /health', () => {
  it('reports degraded + not_configured when no database is set (never "ok")', async () => {
    app = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }) });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
    const body = ApiHealth.parse(res.json());
    expect(body.status).toBe('degraded');
    expect(body.checks.database).toEqual({
      status: 'not_configured',
      detail: 'DATABASE_URL is not set',
    });
    expect(body.checks.sync.status).toBe('not_configured');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('reports the database as down for an unreachable server, without leaking the URL', async () => {
    const url = 'postgres://user:hunter2@127.0.0.1:1/nowhere';
    app = await buildApp({ config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: url }) });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json().checks.database).toEqual({
      status: 'down',
      detail: 'Database connection failed',
    });
    expect(res.body).not.toContain('hunter2');
  });

  it('liveness does not depend on the database', async () => {
    app = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }) });
    const res = await app.inject({ method: 'GET', url: '/health/live' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'alive' });
  });

  it('only allows configured dashboard origins', async () => {
    app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: 'http://localhost:5174' }),
    });
    const ok = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { origin: 'http://localhost:5174' },
    });
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5174');
    const bad = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { origin: 'https://evil.example' },
    });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  const testDb = process.env['TEST_DATABASE_URL'];
  it.skipIf(!testDb)('reports ok with measured latency against a real PostgreSQL', async () => {
    const pool = createPool(testDb ?? '');
    try {
      app = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }), pool });
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
      const body = ApiHealth.parse(res.json());
      expect(body.status).toBe('ok');
      expect(body.checks.database).toMatchObject({ status: 'up', schemaVersion: null });
    } finally {
      await app?.close();
      app = null;
      await pool.end();
    }
  });
});

describe('security headers (M4B)', () => {
  it('every response carries them; HSTS only with Secure cookies', async () => {
    const { buildApp: build } = await import('./app');
    const { loadConfig: load } = await import('./config');
    const secure = await build({ config: load({ NODE_ENV: 'test' }) });
    const r = await secure.inject({ method: 'GET', url: '/health/live' });
    expect(r.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
    });
    expect((await secure.inject({ method: 'GET', url: '/nope' })).headers['x-frame-options']).toBe(
      'DENY',
    );
    await secure.close();
    const plain = await build({ config: load({ NODE_ENV: 'test', OWNER_COOKIE_SECURE: '0' }) });
    expect(
      (await plain.inject({ method: 'GET', url: '/health/live' })).headers[
        'strict-transport-security'
      ],
    ).toBeUndefined();
    await plain.close();
  });
});
