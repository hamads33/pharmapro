import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  b64u,
  createActivationRequest,
  encodeRequestText,
  generateDeviceKeyPair,
  rawPublicKey,
  verifyLicense,
} from '@pharmapro/licensing';
import { buildLicenseApp } from '../../license-server/src/app';
import { base32Decode, mfaKey, stepOf, totpAt } from '../../license-server/src/auth/totp';
import { VendorAuth } from '../../license-server/src/auth/vendor-auth';
import type { VendorRole } from '../../license-server/src/auth/permissions';
import { loadConfig } from '../../license-server/src/config';
import { freshLicenseDatabase } from '../../license-server/src/test-db';

/**
 * Vendor licensing portal against a real licensing server (Fastify + PostgreSQL) on
 * localhost:4199. Build the portal with VITE_LICENSE_API_URL=http://localhost:4199.
 */
const testDb = process.env['TEST_DATABASE_URL'];
const SHOTS =
  process.env['VENDOR_SCREENSHOT_DIR'] ??
  resolve(import.meta.dirname, '../../../docs/screenshots/m5-vendor');
test.skip(!testDb, 'needs TEST_DATABASE_URL (real PostgreSQL)');
test.describe.configure({ mode: 'serial' });

let db: Awaited<ReturnType<typeof freshLicenseDatabase>>;
let server: Awaited<ReturnType<typeof buildLicenseApp>>;
let auth: VendorAuth;
let clock = Date.now();
const signer = (() => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    kid: 'kvend1',
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: b64u(rawPublicKey(publicKey)),
  };
})();
const PASSWORD = 'correct horse battery staple';

test.beforeAll(async () => {
  db = await freshLicenseDatabase();
  await db.pool.query(
    "INSERT INTO signing_keys (kid, public_key, status) VALUES ($1, $2, 'active')",
    [signer.kid, signer.publicKey],
  );
  const config = loadConfig({
    NODE_ENV: 'test',
    LICENSE_ADMIN_ORIGINS: `http://localhost:${process.env['PORTAL_TEST_PORT'] ?? 5175}`,
    LICENSE_COOKIE_SECURE: '0',
    LICENSE_SESSION_SECRET: 's'.repeat(40),
    LICENSE_MFA_KEY: 'm'.repeat(40),
  });
  server = await buildLicenseApp({
    config,
    pool: db.pool,
    signer,
    // Artifact storage stand-in: nothing uploaded, so publishing must be refused.
    artifactProbe: async () => null,
    scrypt: { N: 1024, r: 8, p: 1 },
    now: () => new Date(clock),
  });
  await server.listen({ host: '127.0.0.1', port: 4199 });
  auth = new VendorAuth(db.pool, mfaKey('m'.repeat(40)), { scrypt: { N: 1024, r: 8, p: 1 } });
  mkdirSync(SHOTS, { recursive: true });
});
test.afterAll(async () => {
  await server?.close();
  await db?.drop();
});

const NAMES: Record<VendorRole, string> = {
  super_admin: 'Founder',
  operations_admin: 'Operations Lead',
  support_engineer: 'Support Agent',
  license_manager: 'Licensing Admin',
  auditor: 'Auditor',
};

/** Set-up link → password → mandatory authenticator enrolment → portal. */
async function enrol(page: Page, email: string, role: VendorRole) {
  const { token } = await auth.createAdmin(email, NAMES[role], role);
  await page.goto(`/#/setup/${token}`);
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('Password saved')).toBeVisible();
  await page.waitForURL(/#\/customers/);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Set up two-step verification' })).toBeVisible();
  const secret = base32Decode((await page.getByTestId('mfa-secret').textContent())!);
  await page.getByLabel('Code from the app').fill(totpAt(secret, stepOf(new Date(clock))));
  await page.getByRole('button', { name: 'Confirm and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Customers' })).toBeVisible();
  return secret;
}

test('a vendor admin enrols two-step verification, creates a customer, issues a licence and sees the activation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await enrol(page, 'admin@vendor.example', 'license_manager');
  await page.getByRole('button', { name: 'New customer' }).click();
  await page.getByLabel('Pharmacy (business) name').fill('Shifa Pharmacy');
  await page.getByLabel('Contact person').fill('Ali Raza');
  await page.getByLabel('City', { exact: true }).fill('Lahore');
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(page.getByRole('heading', { name: 'Shifa Pharmacy' })).toBeVisible();
  await page.getByRole('button', { name: 'Issue', exact: true }).click();
  const key = (await page.getByTestId('issued-key').textContent())!.trim();
  expect(key).toMatch(/^PPRO(-[0-9A-Z]{5}){5}$/);
  // A pharmacy computer activates online with that key.
  const device = generateDeviceKeyPair();
  const res = await fetch('http://localhost:4199/license/v1/activate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      request: createActivationRequest(device, {
        licenseKey: key,
        appVersion: '0.1.0',
        label: 'Counter 1',
        now: new Date(clock),
      }),
    }),
  });
  expect(res.status).toBe(200);
  await page.reload();
  await expect(page.getByText(device.deviceId).first()).toBeVisible();
  await expect(page.getByText('1 active of 1 allowed')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/1366x900-01-customer.png`, fullPage: true });
  // Suspend with a reason, then reinstate; both appear in the history.
  await page.getByLabel('Reason (recorded in the history)').fill('Unpaid invoice 2026-11');
  await page.getByRole('button', { name: 'Suspend' }).click();
  await expect(page.getByText('Suspended.')).toBeVisible();
  await page.getByLabel('Reason (recorded in the history)').fill('Paid');
  await page.getByRole('button', { name: 'Reinstate' }).click();
  await expect(page.getByText('Reinstated.')).toBeVisible();
  await page.getByText(/Licence history/).click();
  await expect(page.getByText(/suspended.*Unpaid invoice 2026-11/).first()).toBeVisible();
  // Internal note.
  await page.getByLabel(/Add a note/).fill('Owner prefers WhatsApp');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Owner prefers WhatsApp')).toBeVisible();
  // Search finds the customer by the key's last five characters.
  await page.getByRole('link', { name: 'Customers' }).first().click();
  await page.getByLabel(/^Search/).fill(key.slice(-5));
  await expect(page.getByRole('link', { name: 'Shifa Pharmacy' })).toBeVisible();
});

test('offline activation: a request text becomes a signed licence file for that computer only', async ({
  page,
}) => {
  clock += 31_000;
  await page.goto('/');
  await page.getByLabel('E-mail').fill('admin@vendor.example');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible();
  const { rows } = await db.pool.query('SELECT id FROM licenses LIMIT 1');
  // Code from the authenticator enrolled in the first test.
  const secret = (
    await db.pool.query("SELECT mfa_secret FROM vendor_admins WHERE email = 'admin@vendor.example'")
  ).rows[0];
  expect(secret).toBeDefined();
  const { decryptSecret } = await import('../../license-server/src/auth/totp');
  const s = decryptSecret(mfaKey('m'.repeat(40)), secret.mfa_secret);
  await page.getByLabel('Code').fill(totpAt(s, stepOf(new Date(clock))));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
  // The licence above allows one computer; give it room for a second one first.
  await db.pool.query('UPDATE licenses SET max_devices = 2 WHERE id = $1', [rows[0].id]);
  const device = generateDeviceKeyPair();
  const text = encodeRequestText(
    createActivationRequest(device, {
      licenseKey: null,
      appVersion: '0.1.0',
      label: 'Back office',
      now: new Date(clock),
    }),
  );
  await page.getByRole('link', { name: 'Offline activation' }).click();
  await page.getByLabel('Activation request').fill(text);
  await page.getByLabel(/Licence id/).fill(rows[0].id);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create licence file' }).click();
  const file = await download;
  const content = JSON.parse(
    await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c).toString()),
  );
  const v = verifyLicense(content, { [signer.kid]: signer.publicKey });
  expect(v.ok && v.payload.deviceId).toBe(device.deviceId);
  await expect(page.getByText('Licence file created and downloaded')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/1366x768-02-offline.png` });
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByText('activation.issued').first()).toBeVisible();
});

test('support staff are read-only: they can add notes but cannot issue or change licences', async ({
  page,
}) => {
  clock += 31_000;
  await enrol(page, 'support@vendor.example', 'support_engineer');
  await expect(page.getByRole('button', { name: 'New customer' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Shifa Pharmacy' }).click();
  await expect(page.getByRole('heading', { name: 'Issue a licence or trial' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Suspend' })).toHaveCount(0);
  await page.getByLabel(/Add a note/).fill('Called about renewal');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Called about renewal')).toBeVisible();
});

test('a super admin manages staff and sees every deployment; an auditor can only read', async ({
  page,
}) => {
  clock += 31_000;
  await page.setViewportSize({ width: 1366, height: 900 });
  await enrol(page, 'founder@vendor.example', 'super_admin');
  await page.getByRole('link', { name: 'Team & access' }).click();
  await page.getByLabel('E-mail', { exact: true }).fill('auditor@vendor.example');
  await page.getByLabel('Name', { exact: true }).fill('External Auditor');
  await page.getByLabel('Role', { exact: true }).selectOption('auditor');
  await page.getByLabel('Reason (recorded in the audit)').fill('Annual compliance review');
  await page.getByRole('button', { name: 'Create account and set-up link' }).click();
  await expect(page.getByTestId('setup-link')).toContainText('#/setup/');
  await expect(page.getByRole('table', { name: 'Vendor staff' })).toContainText('External Auditor');
  await page.getByRole('link', { name: 'Computers & deployments' }).click();
  await expect(page.getByRole('heading', { name: 'Deployments' })).toBeVisible();
  await expect(page.getByTestId('deployment-stats')).toContainText('Computers');
  await page.screenshot({ path: `${SHOTS}/1366x768-05-deployments.png` });
  // Releases: a super admin creates an Internal draft; publishing is refused until the stored
  // installer is verified (the fake URL is unreachable from the test server).
  await page.getByRole('link', { name: 'Software releases' }).click();
  await expect(page.getByRole('heading', { name: 'Releases', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New release' }).click();
  await page.getByPlaceholder('0.1.40').fill('0.1.40');
  await page
    .getByLabel('Installer URL (https, immutable)')
    .fill('https://updates.invalid/internal/0.1.40/PharmaPro-POS-Setup-0.1.40-x64.exe');
  await page.getByLabel('Size (bytes)').fill('1000');
  await page.getByLabel('SHA-512 (base64, from latest.yml)').fill('A'.repeat(86) + '==');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('status')).toContainText('Draft 0.1.40 created');
  await expect(page.getByRole('cell', { name: /0\.1\.40/ })).toBeVisible();
  await page.getByRole('button', { name: 'Publish 10 %' }).click();
  await expect(page.getByRole('alert')).toContainText('cannot be published');
  await page.screenshot({ path: `${SHOTS}/1366x768-07-releases.png` });
  await page.getByRole('link', { name: 'Team & access' }).click();
  await expect(page.getByRole('heading', { name: 'Vendor staff' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/1366x768-06-staff.png` });
  // An auditor: read and audit only. No staff changes, no deployment edits, no notes, no licences.
  await page.getByRole('button', { name: 'Log out' }).click();
  clock += 31_000;
  await enrol(page, 'auditor2@vendor.example', 'auditor');
  await expect(page.getByRole('button', { name: 'New customer' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Offline activation' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Team & access' }).click();
  await expect(page.getByRole('heading', { name: 'Add a staff member' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Computers & deployments' }).click();
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Customers' }).click();
  await page.getByRole('link', { name: 'Shifa Pharmacy' }).first().click();
  await expect(page.getByLabel(/Add a note/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Suspend/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByText('vendor.staff.created').first()).toBeVisible();
});
