import { afterEach, describe, expect, it } from 'vitest';
import {
  createActivationRequest,
  deviceSign,
  generateDeviceKeyPair,
  verifyLicense,
} from '@pharmapro/licensing';
import { runCleanup, setup, vendor } from './test-helpers';

afterEach(runCleanup);
describe.skipIf(!process.env['TEST_DATABASE_URL'])(
  'company, support sessions and installation controls',
  () => {
    it('only a Super Admin can revoke staff sessions or reset credentials, and every action records the operator', async () => {
      const env = await setup();
      const root = await vendor(env, 'super_admin');
      const staff = await vendor(env, 'support_engineer');
      const rootId = (await root.get('/vendor/v1/auth/me')).json().admin.id;
      const staffId = (await staff.get('/vendor/v1/auth/me')).json().admin.id;
      const path = `/vendor/v1/staff/${staffId}/security`;
      expect(
        (await staff.post(path, { action: 'revoke_sessions', reason: 'Not permitted' })).statusCode,
      ).toBe(403);
      expect(
        (
          await root.post(`/vendor/v1/staff/${rootId}/security`, {
            action: 'reset_mfa',
            reason: 'Must refuse self reset',
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (await root.post(path, { action: 'revoke_sessions', reason: 'Staff device lost' }))
          .statusCode,
      ).toBe(200);
      expect((await staff.get('/vendor/v1/auth/me')).statusCode).toBe(401);
      const reset = await root.post(path, {
        action: 'reset_password',
        reason: 'Identity verified by callback',
      });
      expect(reset.statusCode).toBe(200);
      expect(reset.json().setupToken).toEqual(expect.any(String));
      expect(
        (await root.post(path, { action: 'reset_mfa', reason: 'Verified staff with manager' }))
          .statusCode,
      ).toBe(200);
      const audit = (
        await env.db.pool.query(
          "SELECT admin_id FROM license_audit WHERE action='vendor.staff.reset_mfa'",
        )
      ).rows;
      expect(audit).toEqual([{ admin_id: rootId }]);
    });
    it('persists company branding, audits it, and refuses invalid logos and non-admin changes', async () => {
      const env = await setup();
      const root = await vendor(env, 'super_admin');
      const auditor = await vendor(env, 'auditor');
      const company = {
        name: 'PharmaPro',
        tagline: 'Company test',
        supportEmail: 'help@example.test',
        website: 'https://example.test',
        logo: null,
      };
      expect((await root.post('/vendor/v1/company', company)).statusCode).toBe(200);
      expect((await root.get('/vendor/v1/company')).json()).toMatchObject(company);
      expect((await auditor.post('/vendor/v1/company', company)).statusCode).toBe(403);
      for (const change of [
        { name: '' },
        { website: 'javascript:alert(1)' },
        { logo: 'data:image/svg+xml;base64,AAAA' },
      ])
        expect((await root.post('/vendor/v1/company', { ...company, ...change })).statusCode).toBe(
          400,
        );
      expect(
        Number(
          (
            await env.db.pool.query(
              "SELECT count(*) n FROM license_audit WHERE action='company.updated'",
            )
          ).rows[0].n,
        ),
      ).toBe(1);
    });
    it('staff impersonation is read-only, expires, cannot nest, and restores the real admin', async () => {
      const env = await setup();
      const root = await vendor(env, 'super_admin');
      const target = await vendor(env, 'license_manager');
      const targetId = (await target.get('/vendor/v1/auth/me')).json().admin.id;
      expect(
        (await target.post('/vendor/v1/support/staff/start', { targetId, reason: 'Review access' }))
          .statusCode,
      ).toBe(403);
      expect(
        (await root.post('/vendor/v1/support/staff/start', { targetId, reason: 'Review access' }))
          .statusCode,
      ).toBe(200);
      expect((await root.get('/vendor/v1/auth/me')).json()).toMatchObject({
        admin: { role: 'license_manager' },
        support: { kind: 'staff', targetId },
      });
      expect(
        (await root.post('/vendor/v1/customers', { businessName: 'Must not save' })).statusCode,
      ).toBe(403);
      expect(
        (await root.post('/vendor/v1/support/staff/start', { targetId, reason: 'Nested support' }))
          .statusCode,
      ).toBe(403);
      expect((await root.post('/vendor/v1/support/stop')).statusCode).toBe(200);
      expect((await root.get('/vendor/v1/auth/me')).json()).toMatchObject({
        admin: { role: 'super_admin' },
        support: null,
      });
      await root.post('/vendor/v1/support/staff/start', { targetId, reason: 'Review expiry' });
      env.tick(16 * 60_000);
      expect((await root.get('/vendor/v1/auth/me')).json()).toMatchObject({
        admin: { role: 'super_admin' },
        support: null,
      });
    });
    it('restrictions are signed, per-PC, reversible, compatible with old clients, and cannot be bypassed by unsigned version claims', async () => {
      const env = await setup();
      const root = await vendor(env, 'super_admin');
      const readonly = await vendor(env, 'auditor');
      const customer = (
        await root.post('/vendor/v1/customers', { businessName: 'Test Pharmacy' })
      ).json();
      const issued = (
        await root.post('/vendor/v1/licenses', {
          customerId: customer.id,
          type: 'annual',
          maxDevices: 2,
        })
      ).json();
      const first = generateDeviceKeyPair();
      const second = generateDeviceKeyPair();
      for (const device of [first, second])
        expect(
          (
            await env.app.inject({
              method: 'POST',
              url: '/license/v1/activate',
              payload: {
                request: createActivationRequest(device, {
                  licenseKey: issued.licenseKey,
                  appVersion: '0.1.0',
                  label: 'Test PC',
                  now: env.now(),
                }),
              },
            })
          ).statusCode,
        ).toBe(200);
      const detail = (await root.get(`/vendor/v1/licenses/${issued.licenseId}`)).json();
      const ins = detail.installations.find(
        (i: { deviceId: string }) => i.deviceId === first.deviceId,
      );
      const path = `/vendor/v1/installations/${ins.id}/restriction`;
      expect(
        (await readonly.post(path, { restricted: true, reason: 'Test restriction' })).statusCode,
      ).toBe(403);
      expect(
        (await root.post(path, { restricted: true, reason: 'Test restriction' })).statusCode,
      ).toBe(200);
      const refresh = async (device: typeof first, version?: string, signVersion = true) => {
        const at = env.now().toISOString();
        return env.app.inject({
          method: 'POST',
          url: '/license/v1/refresh',
          payload: {
            licenseId: issued.licenseId,
            deviceId: device.deviceId,
            at,
            ...(version ? { appVersion: version } : {}),
            signature: deviceSign(
              device.privateKeyPem,
              'refresh',
              `${issued.licenseId}:${device.deviceId}:${at}${version && signVersion ? `:${version}` : ''}`,
            ),
          },
        });
      };
      const old = verifyLicense((await refresh(first)).json().license, env.trusted);
      expect(old.ok && old.payload.status).toBe('suspended');
      expect(old.ok && old.payload.installationRestriction).toBeUndefined();
      expect((await refresh(first, '0.1.1', false)).statusCode).toBe(404);
      const restricted = verifyLicense((await refresh(first, '0.1.1')).json().license, env.trusted);
      expect(restricted.ok && restricted.payload.installationRestriction?.reason).toBe(
        'Test restriction',
      );
      const other = verifyLicense((await refresh(second)).json().license, env.trusted);
      expect(other.ok && other.payload.status).toBe('active');
      expect(
        (await root.post(path, { restricted: false, reason: 'Access restored' })).statusCode,
      ).toBe(200);
      const restored = verifyLicense((await refresh(first, '0.1.1')).json().license, env.trusted);
      expect(restored.ok && restored.payload.status).toBe('active');
      expect(restored.ok && restored.payload.installationRestriction).toBeUndefined();
      expect(
        (
          await root.post(`/vendor/v1/installations/${ins.id}/release`, {
            reason: 'Replaced PC',
            identityCheck: 'Verified registered owner by telephone',
          })
        ).statusCode,
      ).toBe(200);
      expect((await root.post(path, { restricted: true, reason: 'Should fail' })).statusCode).toBe(
        409,
      );
    });
  },
);
