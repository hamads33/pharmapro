import { resolve } from 'node:path';
import { createHmac, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { buildApp } from '../../api/src/app';
import { loadConfig } from '../../api/src/config';
import { OwnerAuth } from '../../api/src/owner/auth';
import { buildFixture, ingestFixture } from '../../api/src/owner/fixture';
import { karachiToday } from '../../api/src/owner/reports';
import { base32Decode, stepOf, totpAt } from '../../api/src/owner/totp';
import { SyncService } from '../../api/src/sync/service';
import { freshDatabase } from '../../api/src/sync/test-db';

/**
 * M3B owner dashboard against the REAL cloud API (started here on localhost:4000, the address the
 * build uses) and a fresh real PostgreSQL database holding a generated pharmacy history stored
 * through the real sync ingestion path. Screenshots (SCREENSHOTS=1) → docs/screenshots/m3b-dashboard.
 */
test.skip(!process.env['TEST_DATABASE_URL'], 'needs TEST_DATABASE_URL (PostgreSQL)');
test.describe.configure({ mode: 'serial' });

const SHOTS = resolve(import.meta.dirname, '../../../docs/screenshots/m3b-dashboard');
const SIZES = [
  { name: '390x844-phone', width: 390, height: 844 },
  { name: '820x1180-tablet', width: 820, height: 1180 },
  { name: '1366x768-desktop', width: 1366, height: 768 },
  { name: '1920x1080-desktop', width: 1920, height: 1080 },
];
const EMAIL = 'owner@pharmacy.example';
const PASSWORD = 'correct horse battery staple';

let db: Awaited<ReturnType<typeof freshDatabase>>;
let api: Awaited<ReturnType<typeof buildApp>>;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  db = await freshDatabase();
  const fx = buildFixture({
    products: 120,
    days: 120,
    salesPerDay: 18,
    endDate: karachiToday(),
    seed: 3,
  });
  await ingestFixture(new SyncService(db.pool), fx.rows);
  const auth = new OwnerAuth(db.pool, { N: 1024, r: 8, p: 1 });
  const { token } = await auth.invite(EMAIL, 'Ayesha Owner');
  await auth.usePasswordToken(token, PASSWORD, null);
  api = await buildApp({
    config: loadConfig({
      NODE_ENV: 'test',
      CORS_ORIGINS: 'http://localhost:5174',
      OWNER_COOKIE_SECURE: '0',
      OWNER_SUPPORT_ENABLED: '1',
      OWNER_SUPPORT_CUSTOMER_ID: 'e2e-pharmacy',
      OWNER_SUPPORT_SECRET: 'm7a-e2e-only-support-secret-0123456789',
    }),
    pool: db.pool,
    ownerScrypt: { N: 1024, r: 8, p: 1 },
  });
  await api.listen({ host: '127.0.0.1', port: 4000 }); // one address: 'localhost' adds an IPv6 secondary server that can race a restart
});
test.afterAll(async () => {
  await api?.close();
  await db?.drop();
});

const noHorizontalScroll = async (page: Page, what: string) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
    `${what}: horizontal scroll`,
  ).toBe(0);

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
}
const navTo = async (page: Page, name: string) => {
  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole('navigation', { name: 'Dashboard sections' })
    .getByRole('link', { name, exact: true })
    .first()
    .click();
};

test('wrong password is refused; the owner signs in and sees real figures with data health', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(EMAIL);
  await page.getByLabel('Password').fill('wrong password here');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('E-mail or password is incorrect');
  await signIn(page);
  await expect(page.getByTestId('kpi-gross')).toContainText(/Rs\s?[\d,]+/);
  await expect(page.getByTestId('kpi-net')).toContainText(/Rs/);
  await expect(page.getByTestId('valuation-sellable')).toContainText(/Rs/);
  await expect(page.getByTestId('data-health')).toContainText('Data received');
  await expect(page.getByRole('img', { name: /Daily gross sales/ })).toBeVisible();
});

test('sales: search, pagination and the receipt detail', async ({ page }) => {
  await signIn(page);
  await navTo(page, 'Sales');
  await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();
  await page.getByRole('radio', { name: '12 months' }).click();
  await expect(page.getByRole('navigation', { name: 'Pages' })).toContainText(/1–25 of [\d,]+/);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('navigation', { name: 'Pages' })).toContainText(/26–50/);
  await page.getByLabel('Search receipts').fill('000007');
  await expect(page.getByRole('row', { name: /AB12-000007/ })).toBeVisible();
  await page.getByRole('row', { name: /AB12-000007/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Receipt AB12-000007' });
  await expect(drawer).toContainText('Returns against this sale');
  await expect(drawer).toContainText('Total');
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});

test('an invalid custom date range cannot be applied', async ({ page }) => {
  await signIn(page);
  await navTo(page, 'Reports');
  await page.getByLabel('From').fill('2026-10-20');
  await page.getByLabel('To').fill('2026-10-01');
  await expect(page.getByText('The start date is after the end date')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Monthly' }).click();
  await expect(page.getByRole('img', { name: /Net sales/ })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Top-selling medicines' })).toContainText('tablets');
});

test('inventory: sellable vs not sellable, expiry, product detail and movements', async ({
  page,
}) => {
  await signIn(page);
  await navTo(page, 'Inventory');
  await page.getByLabel('Show').selectOption('disabled');
  await expect(page.getByRole('row').nth(1)).toContainText('Disabled');
  await page.getByLabel('Show').selectOption('all');
  await page.getByLabel('Search medicines').fill('Paramol 0');
  await page.getByRole('row', { name: /Paramol 0 500 mg Tablet/ }).click();
  const drawer = page.getByRole('dialog', { name: /Paramol 0/ });
  await expect(drawer).toContainText('Sellable');
  await expect(drawer).toContainText('Returned (held)');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Expiry' }).click();
  await expect(page.getByRole('table', { name: 'Batches' })).toContainText('Expiring soon');
  await page.getByRole('tab', { name: 'Expired' }).click();
  await page.getByRole('tab', { name: 'Stock movements' }).click();
  await page.getByLabel('Type').selectOption('sale');
  await expect(page.getByRole('table', { name: 'Stock movements' })).toContainText('Sale');
});

test('purchases, returns and returned stock; keyboard opens rows', async ({ page }) => {
  await signIn(page);
  await navTo(page, 'Purchases');
  await page.getByRole('radio', { name: '12 months' }).click();
  await expect(page.getByRole('table', { name: 'Purchases' })).toContainText('INV-');
  await page.getByRole('tab', { name: 'Suppliers' }).click();
  await expect(page.getByRole('table', { name: 'Suppliers' })).toContainText('Distributor A');
  await navTo(page, 'Returns');
  const firstReturn = page.getByRole('table', { name: 'Returns' }).getByRole('row').nth(1);
  await expect(firstReturn).toContainText('AB12-R');
  await firstReturn.press('Enter');
  await expect(page.getByRole('dialog', { name: /Return AB12-R/ })).toContainText(
    'Original receipt',
  );
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Returned stock' }).click();
  await expect(page.getByRole('table', { name: 'Returned stock' })).toContainText(
    'Awaiting decision',
  );
});

test('every screen fits phones, tablets and desktops without horizontal scrolling', async ({
  page,
}) => {
  await signIn(page);
  const pages: Array<[string, string]> = [
    ['/', 'overview'],
    ['/sales', 'sales'],
    ['/reports', 'reports'],
    ['/inventory', 'inventory'],
    ['/inventory?tab=expiry', 'expiry'],
    ['/purchases', 'purchases'],
    ['/returns', 'returns'],
    ['/sync', 'sync'],
  ];
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const [path, name] of pages) {
      await page.goto(`/#${path}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      if (name === 'overview' || name === 'reports')
        await expect(page.getByRole('img', { name: /sales/ })).toBeVisible();
      await noHorizontalScroll(page, `${size.name} ${name}`);
      if (process.env['SCREENSHOTS'] === '1')
        await page.screenshot({
          path: `${SHOTS}/${size.name}-${name}.png`,
          fullPage: size.width < 1000,
        });
    }
    if (process.env['SCREENSHOTS'] === '1') {
      await page.goto('/#/sales');
      await page.getByRole('table', { name: 'Sales' }).getByRole('row').nth(1).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/${size.name}-sale-detail.png` });
      await page.keyboard.press('Escape');
    }
  }
});

test('stale and inconsistent cloud data are flagged on every page', async ({ page }) => {
  await signIn(page);
  await db.pool.query("UPDATE sync_installation SET last_batch_at = now() - interval '5 hours'");
  await page.reload();
  await expect(page.getByTestId('data-health')).toContainText('Figures may be out of date');
  if (process.env['SCREENSHOTS'] === '1') {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.screenshot({ path: `${SHOTS}/1366x768-desktop-stale.png` });
  }
  await db.pool.query(
    'UPDATE store_payments SET amount_paisa = amount_paisa + 1 WHERE sale_id = (SELECT id FROM store_sales WHERE receipt_seq = 2)',
  );
  // Live checks are cached for 60 s in the API process; restart it to see the change at once.
  await api.close();
  api = await buildApp({
    config: loadConfig({
      NODE_ENV: 'test',
      CORS_ORIGINS: 'http://localhost:5174',
      OWNER_COOKIE_SECURE: '0',
      OWNER_SUPPORT_ENABLED: '1',
      OWNER_SUPPORT_CUSTOMER_ID: 'e2e-pharmacy',
      OWNER_SUPPORT_SECRET: 'm7a-e2e-only-support-secret-0123456789',
    }),
    pool: db.pool,
    ownerScrypt: { N: 1024, r: 8, p: 1 },
  });
  await api.listen({ host: '127.0.0.1', port: 4000 }); // one address: 'localhost' adds an IPv6 secondary server that can race a restart
  await page.reload();
  const banner = page.getByTestId('data-health');
  await expect(banner).toContainText('may be unreliable');
  await expect(banner).toContainText('payments do not equal the total');
  await navTo(page, 'Inventory');
  await expect(page.getByTestId('data-health')).toContainText('may be unreliable');
  if (process.env['SCREENSHOTS'] === '1')
    await page.screenshot({ path: `${SHOTS}/1366x768-desktop-inconsistent.png` });
});

test('two-step verification: set up with an authenticator, then sign-in needs a code', async ({
  page,
}) => {
  const email = 'mfa.owner@pharmacy.example';
  const auth = new OwnerAuth(db.pool, { N: 1024, r: 8, p: 1 });
  const { token } = await auth.invite(email, 'Bilal Owner');
  await auth.usePasswordToken(token, PASSWORD, null);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.goto('/#/account');
  await page.getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Set up two-step verification' }).click();
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  const secret = (await page.getByTestId('mfa-secret').textContent())!.trim();
  await page.getByLabel('6-digit code').fill(totpAt(base32Decode(secret), stepOf(new Date())));
  await page.getByRole('button', { name: 'Turn on' }).click();
  const codes = page.getByTestId('recovery-codes');
  await expect(codes).toContainText('Save these recovery codes now');
  if (process.env['SCREENSHOTS'] === '1')
    await page.screenshot({ path: `${SHOTS}/1366x768-desktop-mfa-enabled.png` });
  const recovery = (await codes.locator('li').first().textContent())!.trim();
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  // Password alone is not enough.
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible();
  if (process.env['SCREENSHOTS'] === '1') {
    for (const size of SIZES.slice(0, 2)) {
      await page.setViewportSize({ width: size.width, height: size.height });
      await noHorizontalScroll(page, `${size.name} mfa`);
      await page.screenshot({ path: `${SHOTS}/${size.name}-mfa-challenge.png` });
    }
  }
  await page.getByLabel('Verification code').fill('000000');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('alert')).toContainText('not correct');
  await page.getByLabel('Verification code').fill(recovery);
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  // M7A: actual owner UI and API, not a mocked grant response.
  const request = {
    customerId: 'e2e-pharmacy',
    installationId: (await db.pool.query('SELECT installation_id FROM sync_installation')).rows[0]
      .installation_id,
    operatorId: '00000000-0000-4000-8000-000000000007',
    operatorName: 'Vendor test operator',
    reason: 'Owner requested investigation',
    action: 'request',
    minutes: 15,
    scopes: ['accounts', 'overview'],
    expiresAt: Date.now() + 30000,
    nonce: randomUUID(),
  };
  const incoming = await api.inject({
    method: 'POST',
    url: '/owner/v1/support/read',
    payload: request,
    headers: {
      'x-pharmapro-support-signature': createHmac(
        'sha256',
        'm7a-e2e-only-support-secret-0123456789',
      )
        .update(JSON.stringify(request))
        .digest('hex'),
    },
  });
  expect(incoming.statusCode, incoming.body).toBe(200);
  await page.goto('/#/account');
  await page.getByRole('button', { name: 'Review request', exact: true }).click();
  await expect(page.getByLabel('Vendor operator ID')).toHaveValue(request.operatorId);
  await expect(page.getByLabel('Support purpose')).toHaveValue(request.reason);
  await page.getByLabel('Allow sales and cash overview', { exact: false }).check();
  await page.getByRole('button', { name: 'Grant temporary support access' }).click();
  await expect(page.getByText('Grant ID:', { exact: false })).toBeVisible();
  await expect(page.getByText(/temporary vendor support grant\(s\) active/)).toBeVisible({
    timeout: 10000,
  });
  await page.getByRole('button', { name: 'Revoke access', exact: true }).click();
  await expect(page.getByText('Revoked', { exact: true })).toBeVisible();
  await expect(page.getByText(/temporary vendor support grant\(s\) active/)).toHaveCount(0, {
    timeout: 10000,
  });
});

test('signing out ends the session', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto('/#/sales');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  if (process.env['SCREENSHOTS'] === '1')
    await page.screenshot({ path: `${SHOTS}/1366x768-desktop-sign-in.png` });
});

test('Q-70: when two-step verification is required, a new owner can only enrol, then continue', async ({
  page,
}) => {
  await api.close();
  api = await buildApp({
    config: loadConfig({
      NODE_ENV: 'test',
      CORS_ORIGINS: 'http://localhost:5174',
      OWNER_COOKIE_SECURE: '0',
      OWNER_MFA_REQUIRED: '1',
    }),
    pool: db.pool,
    ownerScrypt: { N: 1024, r: 8, p: 1 },
  });
  await api.listen({ host: '127.0.0.1', port: 4000 });
  const email = 'required.owner@pharmacy.example';
  const auth = new OwnerAuth(db.pool, { N: 1024, r: 8, p: 1 });
  const { token } = await auth.invite(email, 'Sana Owner');
  await auth.usePasswordToken(token, PASSWORD, null);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Set up two-step verification' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Dashboard sections' })).toHaveCount(0);
  await page.getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Set up two-step verification' }).click();
  const secret = (await page.getByTestId('mfa-secret').textContent())!.trim();
  await page.getByLabel('6-digit code').fill(totpAt(base32Decode(secret), stepOf(new Date())));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByTestId('recovery-codes')).toBeVisible();
  if (process.env['SCREENSHOTS'] === '1')
    await page.screenshot({ path: `${SHOTS}/1366x768-desktop-mfa-required.png` });
  await page.getByRole('button', { name: /I have saved my recovery codes/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
});
