import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { setup, vendor, runCleanup } from '../apps/license-server/src/test-helpers';
import { buildApp } from '../apps/api/src/app';
import { loadConfig } from '../apps/api/src/config';
import { freshDatabase } from '../apps/api/src/sync/test-db';
import { SupportConsent } from '../apps/api/src/owner/support-consent';
import {
  ownerConnections,
  ownerSupportRead,
} from '../apps/license-server/src/platform/owner-support';

const close: Array<() => Promise<void>> = [];
afterEach(async () => {
  await runCleanup();
  for (const f of close.splice(0).reverse()) await f();
});
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'M7A vendor-to-owner bridge (real HTTP and separate PostgreSQL databases)',
  () => {
    it('allows only the named Super Admin under owner consent; enforces both audit trails, revocation and tenant routing', async () => {
      const db = await freshDatabase();
      close.push(db.drop);
      const secret = 'm7a-test-support-secret-01234567890123456789';
      await db.pool.query(
        "INSERT INTO sync_installation(installation_id) VALUES('installation-A')",
      );
      const accountId = randomUUID();
      await db.pool.query(
        "INSERT INTO owner_accounts(id,email,display_name,mfa_enabled,mfa_totp_secret) VALUES($1,'owner@example.test','Owner A',true,$2)",
        [accountId, Buffer.alloc(32)],
      );
      const api = await buildApp({
        pool: db.pool,
        config: loadConfig({
          NODE_ENV: 'test',
          OWNER_SUPPORT_ENABLED: '1',
          OWNER_SUPPORT_SECRET: secret,
          OWNER_SUPPORT_CUSTOMER_ID: 'customer-A',
        }),
      });
      close.push(() => api.close());
      const url = await api.listen({ port: 0, host: '127.0.0.1' });
      const connections = JSON.stringify({
        'customer-A': { url, secret, installationId: 'installation-A' },
      });
      const env = await setup({ ownerConnections: connections }),
        root = await vendor(env, 'super_admin');
      const rootId = (await root.get('/vendor/v1/auth/me')).json().admin.id;
      const grantId = randomUUID();
      await db.pool.query(
        `INSERT INTO owner_support_grants(id,account_id,customer_id,installation_id,operator_id,scopes,expires_at,purpose)
      VALUES($1,$2,'customer-A','installation-A',$3,ARRAY['accounts','overview'],now()+interval '15 minutes','Owner requested support')`,
        [grantId, accountId, rootId],
      );
      const body = { customerId: 'customer-A', grantId, reason: 'Owner requested support' };
      for (const role of [
        'operations_admin',
        'support_engineer',
        'license_manager',
        'auditor',
      ] as const) {
        const staff = await vendor(env, role);
        expect((await staff.post('/vendor/v1/support/owner/accounts', body)).statusCode).toBe(403);
        expect(
          (
            await staff.post('/vendor/v1/support/owner/request', {
              customerId: 'customer-A',
              reason: body.reason,
              minutes: 15,
              scopes: ['accounts'],
            })
          ).statusCode,
        ).toBe(403);
      }
      const accessRequest = await root.post('/vendor/v1/support/owner/request', {
        customerId: 'customer-A',
        reason: body.reason,
        minutes: 15,
        scopes: ['accounts'],
      });
      expect(accessRequest.statusCode, accessRequest.body).toBe(200);
      expect(accessRequest.json().requestId).toBeTypeOf('string');
      expect(accessRequest.json().accounts).toBeUndefined();
      expect(
        (await root.post('/vendor/v1/support/owner/accounts', { ...body, grantId: randomUUID() }))
          .statusCode,
      ).not.toBe(200);
      const accounts = await root.post('/vendor/v1/support/owner/accounts', body);
      expect(accounts.statusCode, accounts.body).toBe(200);
      expect(accounts.json().accounts.map((a: { id: string }) => a.id)).toEqual([accountId]);
      expect(
        (await root.post('/vendor/v1/support/owner/start', { ...body, ownerId: accountId }))
          .statusCode,
      ).toBe(200);
      const view = await root.get('/vendor/v1/support/owner/view');
      expect(view.statusCode, view.body).toBe(200);
      expect(view.json().owner.id).toBe(accountId);
      expect(
        Number(
          (
            await env.db.pool.query(
              "SELECT count(*) n FROM license_audit WHERE action='support.owner.allowed'",
            )
          ).rows[0].n,
        ),
      ).toBeGreaterThan(0);
      expect(
        Number(
          (
            await db.pool.query(
              "SELECT count(*) n FROM owner_support_audit WHERE action='access.overview'",
            )
          ).rows[0].n,
        ),
      ).toBe(1);
      // An apparently valid vendor mapping must still match the pharmacy installation, not just its customer label.
      await expect(
        ownerSupportRead(
          ownerConnections(
            JSON.stringify({ 'customer-A': { url, secret, installationId: 'installation-B' } }),
          ),
          'customer-A',
          {
            operatorId: rootId,
            operatorName: 'Root',
            grantId,
            reason: 'Routing check',
            action: 'overview',
            ownerId: accountId,
          },
        ),
      ).rejects.toThrow();
      await new SupportConsent(db.pool, 'customer-A').revoke(accountId, grantId);
      expect((await root.get('/vendor/v1/support/owner/view')).statusCode).not.toBe(200);
      expect(
        Number(
          (
            await env.db.pool.query(
              "SELECT count(*) n FROM license_audit WHERE action='support.owner.denied'",
            )
          ).rows[0].n,
        ),
      ).toBeGreaterThan(0);
      await vendor(env, 'super_admin', 'second-root@vendor.example');
      await env.db.pool.query("UPDATE vendor_admins SET role='license_manager' WHERE id=$1", [
        rootId,
      ]);
      expect((await root.get('/vendor/v1/support/owner/view')).statusCode).toBe(403);
    });
  },
);
