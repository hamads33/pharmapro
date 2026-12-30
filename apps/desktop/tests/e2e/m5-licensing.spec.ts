import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { b64u, rawPublicKey } from '@pharmapro/licensing';
import { buildLicenseApp } from '../../../license-server/src/app';
import { loadConfig } from '../../../license-server/src/config';
import { LicensingService } from '../../../license-server/src/licensing/service';
import { freshLicenseDatabase } from '../../../license-server/src/test-db';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

/**
 * M5 licensing on the real built desktop app, in ENFORCE mode, against a real licensing server
 * (Fastify + PostgreSQL) on loopback. Needs TEST_DATABASE_URL. Development keys and the local
 * server are passed with PHARMAPRO_LICENSE_* variables, which a packaged build ignores.
 */
const testDb = process.env['TEST_DATABASE_URL'];
const SHOTS =
  process.env['LICENSING_SCREENSHOT_DIR'] ??
  resolve(import.meta.dirname, '../../../../docs/screenshots/m5-desktop');
test.skip(!testDb, 'needs TEST_DATABASE_URL (real PostgreSQL)');
test.describe.configure({ mode: 'serial' });

let db: Awaited<ReturnType<typeof freshLicenseDatabase>>;
let server: Awaited<ReturnType<typeof buildLicenseApp>>;
let service: LicensingService;
let baseUrl = '';
let licenseKey = '';
let licenseId = '';
let customerId = '';
const vendor = { kind: 'vendor' as const, adminId: '', role: 'license_manager' as const };
const signer = (() => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    kid: 'ke2e01',
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: b64u(rawPublicKey(publicKey)),
  };
})();

test.beforeAll(async () => {
  db = await freshLicenseDatabase();
  await db.pool.query(
    "INSERT INTO signing_keys (kid, public_key, status) VALUES ($1, $2, 'active')",
    [signer.kid, signer.publicKey],
  );
  vendor.adminId = (
    await db.pool.query(
      "INSERT INTO vendor_admins (email, display_name, role) VALUES ('ops@vendor.example', 'Ops', 'license_manager') RETURNING id",
    )
  ).rows[0].id;
  server = await buildLicenseApp({
    config: loadConfig({ NODE_ENV: 'test' }),
    pool: db.pool,
    signer,
  });
  await server.listen({ host: '127.0.0.1', port: 0 });
  baseUrl = `http://127.0.0.1:${(server.server.address() as AddressInfo).port}`;
  service = new LicensingService(db.pool, async () => signer, { ipKey: Buffer.alloc(32, 7) });
  customerId = (
    await service.createCustomer(vendor, {
      businessName: 'Shifa Pharmacy',
      contactName: 'Ali',
      phone: '',
      email: '',
      city: 'Lahore',
      address: '',
    })
  ).id;
  ({ licenseKey, licenseId } = await service.issueLicense(vendor, { customerId, type: 'annual' }));
  mkdirSync(SHOTS, { recursive: true });
});
test.afterAll(async () => {
  await server?.close();
  await db?.drop();
});

const env = () => ({
  PHARMAPRO_LICENSE_ENFORCE: '1',
  PHARMAPRO_LICENSE_DEV_KEYS: JSON.stringify({ [signer.kid]: signer.publicKey }),
  PHARMAPRO_LICENSE_SERVER_URL: baseUrl,
  PHARMAPRO_ALLOW_HTTP_SYNC: '1',
  PHARMAPRO_INSECURE_SECRET_STORE: '1',
});

let app: ElectronApplication;
let page: Page;
const settings = async (name: string) => {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name })
    .click();
};
test.afterEach(async () => {
  await app?.close();
});

test('a new installation must be activated before set-up; a wrong key is refused clearly; the right key activates online', async () => {
  ({ app, page } = await launchDesktop({ width: 1366, height: 768, env: env() }));
  await expect(page.getByRole('heading', { name: 'Activate Behtreen POS' })).toBeVisible();
  await expect(page.getByTestId('license-state')).toHaveText('Not activated');
  // Enforcing build: no way around activation.
  await expect(page.getByRole('button', { name: 'Continue without activating' })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/1366x768-01-activation.png` });
  const keyField = page.getByRole('textbox', { name: 'Licence key', exact: true });
  await keyField.fill('PPRO-11111-22222-33333-44444-55555');
  await page.getByRole('button', { name: 'Activate', exact: true }).click();
  await expect(page.getByText(/not a valid licence key/)).toBeVisible();
  await keyField.fill(licenseKey.toLowerCase());
  await page.getByLabel('Name for this computer (optional)').fill('Counter 1');
  await page.getByRole('button', { name: 'Activate', exact: true }).click();
  await expect(page.getByTestId('license-state')).toHaveText('Activated');
  await expect(page.getByText('Shifa Pharmacy')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/1366x768-02-activated.png` });
  await page.getByRole('button', { name: 'Continue to pharmacy set-up' }).click();
  await setupAdmin(page);
  await expect(page.getByTestId('license-banner')).toHaveCount(0);
  // The same licence on a second computer is refused (one checkout device).
  const second = await launchDesktop({ width: 1366, height: 768, env: env() });
  try {
    await second.page.getByRole('textbox', { name: 'Licence key', exact: true }).fill(licenseKey);
    await second.page.getByRole('button', { name: 'Activate', exact: true }).click();
    await expect(second.page.getByText(/already active on another computer/)).toBeVisible();
  } finally {
    await second.app.close();
  }
});

test('a suspension reaches the computer on its next check; records stay available', async () => {
  const dir = (await import('node:fs')).mkdtempSync(
    resolve((await import('node:os')).tmpdir(), 'pharmapro-e2e-lic-'),
  );
  ({ app, page } = await launchDesktop({ width: 1366, height: 768, env: env(), userDataDir: dir }));
  const { licenseKey: key2, licenseId: id2 } = await service.issueLicense(vendor, {
    customerId,
    type: 'monthly',
  });
  await page.getByRole('textbox', { name: 'Licence key', exact: true }).fill(key2);
  await page.getByRole('button', { name: 'Activate', exact: true }).click();
  await page.getByRole('button', { name: 'Continue to pharmacy set-up' }).click();
  await setupAdmin(page);
  await service.setStatus(vendor, id2, 'suspended', 'Unpaid invoice');
  await settings('Licence');
  await page.getByRole('button', { name: 'Check for renewal now' }).click();
  await expect(page.getByTestId('license-state').first()).toHaveText('Suspended');
  await expect(page.getByTestId('license-banner')).toContainText(
    'records, reports, returns and backups keep working',
  );
  await page.screenshot({ path: `${SHOTS}/1366x768-03-suspended-settings.png` });
  // Records, reports and backups stay reachable.
  await settings('Backup');
  await expect(page.getByRole('button', { name: 'Back up now' })).toBeEnabled();
});

test('offline activation: request on the PC, signed file from the vendor, loaded without internet', async () => {
  ({ app, page } = await launchDesktop({
    width: 1366,
    height: 768,
    env: { ...env(), PHARMAPRO_LICENSE_SERVER_URL: '' },
  }));
  await expect(page.getByRole('heading', { name: 'Activate Behtreen POS' })).toBeVisible();
  await page.getByRole('tab', { name: 'Activation file (offline)' }).click();
  await page.getByLabel('Name for this computer (optional)').fill('Back office');
  await page.getByRole('button', { name: 'Create activation request' }).click();
  const request = await page.getByLabel('Activation request (send this exact text)').inputValue();
  expect(request).toMatch(/^PPRQ1\./);
  const { licenseId: offlineId } = await service.issueLicense(vendor, {
    customerId,
    type: 'lifetime',
  });
  const r = await service.offlineActivate(vendor, request, offlineId);
  expect(r.ok).toBe(true);
  // A file for ANOTHER computer is refused.
  const other = await service.offlineActivate(
    vendor,
    request.replace(/.$/, request.endsWith('A') ? 'B' : 'A'),
    offlineId,
  );
  expect(other.ok).toBe(false);
  await page.getByLabel('…or paste its contents').fill(JSON.stringify(r.ok ? r.license : null));
  await page.getByRole('button', { name: 'Use pasted licence' }).click();
  await expect(page.getByTestId('license-state')).toHaveText('Activated');
  await expect(page.getByText(/Lifetime/)).toBeVisible();
  void licenseId;
});
