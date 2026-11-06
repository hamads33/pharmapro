import { describe, it, expect } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
describe('legacy support access fails closed', () => {
  it('cannot enable operational support in production through environment configuration', async () => {
    const app = await buildApp({
      pool: null,
      config: loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://unused:unused@127.0.0.1:1/unused',
        OWNER_SESSION_SECRET: 's'.repeat(40),
        OWNER_MFA_KEY: 'm'.repeat(40),
        OWNER_COOKIE_SECURE: '1',
        OWNER_SUPPORT_ENABLED: '1',
        OWNER_SUPPORT_SECRET: 'x'.repeat(40),
        OWNER_SUPPORT_CUSTOMER_ID: 'customer-A',
      }),
    });
    try {
      expect(
        (await app.inject({ method: 'POST', url: '/owner/v1/support/read', payload: {} }))
          .statusCode,
      ).toBe(503);
      expect(
        (await app.inject({ method: 'POST', url: '/owner/v1/auth/support/grants', payload: {} }))
          .statusCode,
      ).toBe(503);
    } finally {
      await app.close();
    }
  });
  it('does not expose an owner read bypass when only legacy server secrets exist', async () => {
    const app = await buildApp({
      pool: null,
      config: loadConfig({
        NODE_ENV: 'test',
        OWNER_SUPPORT_SECRET: 'x'.repeat(40),
        OWNER_SUPPORT_CUSTOMER_ID: 'customer-A',
      }),
    });
    try {
      const r = await app.inject({ method: 'POST', url: '/owner/v1/support/read', payload: {} });
      expect(r.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });
});
