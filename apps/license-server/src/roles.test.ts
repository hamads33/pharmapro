import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  b64u,
  createActivationRequest,
  generateDeviceKeyPair,
  rawPublicKey,
} from '@pharmapro/licensing';
import { createPool } from './db/pool';
import { LicensingService } from './licensing/service';
import { freshLicenseDatabase } from './test-db';

/**
 * The licensing server runs as the least-privilege role from database/license/roles.sql: rows
 * only, no DDL, append-only audit and history, no write access to signing-key metadata.
 * Needs TEST_APP_ROLE_URL (an existing LOGIN role) like the cloud API's role test.
 */
const testDb = process.env['TEST_DATABASE_URL'];
const appRoleUrl = process.env['TEST_APP_ROLE_URL'];
const hasPsql = spawnSync('psql', ['--version']).status === 0;
const root = resolve(import.meta.dirname, '../../..');
const role = appRoleUrl ? decodeURIComponent(new URL(appRoleUrl).username) : '';

let db: Awaited<ReturnType<typeof freshLicenseDatabase>>;
let restricted: ReturnType<typeof createPool>;

describe.skipIf(!testDb || !appRoleUrl || !hasPsql)(
  'licensing least-privilege role (real PostgreSQL)',
  () => {
    beforeAll(async () => {
      db = await freshLicenseDatabase();
      execFileSync('psql', [
        db.url,
        '-q',
        '-v',
        `app_role=${role}`,
        '-f',
        resolve(root, 'database/license/roles.sql'),
      ]);
      restricted = createPool(
        Object.assign(new URL(appRoleUrl!), { pathname: `/${db.name}` }).toString(),
      );
    });
    afterAll(async () => {
      await restricted?.end();
      await db?.drop();
    });

    it('activates a computer with row privileges only', async () => {
      const { publicKey, privateKey } = generateKeyPairSync('ed25519');
      const signer = {
        kid: 'k2026a',
        privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
        publicKey: b64u(rawPublicKey(publicKey)),
      };
      await db.pool.query(
        "INSERT INTO signing_keys (kid, public_key, status) VALUES ($1, $2, 'active')",
        [signer.kid, signer.publicKey],
      );
      const admin = (
        await db.pool.query(
          "INSERT INTO vendor_admins (email, display_name, role) VALUES ('a@v.example', 'A', 'license_manager') RETURNING id",
        )
      ).rows[0].id;
      const svc = new LicensingService(restricted, async () => signer, {
        ipKey: Buffer.alloc(32, 1),
      });
      const actor = {
        kind: 'vendor' as const,
        adminId: admin as string,
        role: 'license_manager' as const,
      };
      const c = await svc.createCustomer(actor, {
        businessName: 'Shifa',
        contactName: '',
        phone: '',
        email: '',
        city: '',
        address: '',
      });
      const { licenseKey } = await svc.issueLicense(actor, { customerId: c.id, type: 'annual' });
      const r = await svc.activate(
        createActivationRequest(generateDeviceKeyPair(), {
          licenseKey,
          appVersion: '0',
          label: '',
          now: new Date(),
        }),
        { channel: 'online', actor: { kind: 'device' } },
      );
      expect(r.ok).toBe(true);
      expect((await svc.purge()).auditAddressesCleared).toBeGreaterThanOrEqual(0);
    });

    it('cannot change the schema, rewrite audit or history, or touch signing-key metadata', async () => {
      await expect(restricted.query('CREATE TABLE x (id int)')).rejects.toThrow(
        /permission denied/,
      );
      await expect(restricted.query('DROP TABLE licenses')).rejects.toThrow(
        /must be owner|permission denied/,
      );
      await expect(
        restricted.query('ALTER TABLE license_audit DISABLE TRIGGER USER'),
      ).rejects.toThrow(/must be owner|permission denied/);
      await expect(restricted.query("UPDATE license_audit SET action = 'x.y'")).rejects.toThrow(
        /permission denied/,
      );
      await expect(restricted.query('DELETE FROM license_audit')).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        restricted.query("UPDATE license_status_changes SET reason = 'x'"),
      ).rejects.toThrow(/permission denied/);
      await expect(
        restricted.query(
          "INSERT INTO signing_keys (kid, public_key, status) VALUES ('evil', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'retiring')",
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(restricted.query("UPDATE signing_keys SET status = 'retired'")).rejects.toThrow(
        /permission denied/,
      );
      await expect(restricted.query("UPDATE schema_migrations SET checksum = 'x'")).rejects.toThrow(
        /permission denied/,
      );
    });
  },
);
