import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp } from '../../../api/src/app';
import { loadConfig } from '../../../api/src/config';
import { SyncService } from '../../../api/src/sync/service';
import { freshDatabase } from '../../../api/src/sync/test-db';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

/**
 * M3A Sync Center on the real built app against the real cloud API (in this test process) and a
 * fresh PostgreSQL database. Development flags allow http://127.0.0.1 and the labelled insecure
 * credential store; a packaged build ignores both (https + Windows DPAPI only).
 * Screenshots (SCREENSHOTS=1) go to docs/screenshots/m3a-desktop.
 */
test.skip(!process.env['TEST_DATABASE_URL'], 'needs TEST_DATABASE_URL (PostgreSQL)');
test.describe.configure({ mode: 'serial' });

const OUT = resolve(import.meta.dirname, '../../../../docs/screenshots/m3a-desktop');
const SIZES = [
  { name: '1024x640', width: 1024, height: 640 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

let app: ElectronApplication;
let page: Page;
let cloud: Awaited<ReturnType<typeof buildApp>>;
let db: Awaited<ReturnType<typeof freshDatabase>>;
let service: SyncService;
let url = '';

const nav = (name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const shot = async (state: string) => {
  if (process.env['SCREENSHOTS'] !== '1') return;
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(250);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${state} ${size.name}: horizontal scroll`,
    ).toBe(0);
    await page.screenshot({ path: `${OUT}/${size.name}-${state}.png` });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
};
async function sell() {
  await page.keyboard.press('F2');
  await page.locator('#medicine-search').fill('2900000000076');
  await page.locator('#medicine-search').press('Enter');
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(page.getByRole('complementary', { name: 'Sale completed' })).toBeVisible();
  await page.keyboard.press('Escape');
}

test.beforeAll(async () => {
  db = await freshDatabase();
  cloud = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }), pool: db.pool });
  await cloud.listen({ host: '127.0.0.1', port: 0 });
  url = `http://127.0.0.1:${(cloud.server.address() as AddressInfo).port}`;
  service = new SyncService(db.pool);
  ({ app, page } = await launchDesktop({
    width: 1366,
    height: 768,
    env: { PHARMAPRO_INSECURE_SECRET_STORE: '1', PHARMAPRO_ALLOW_HTTP_SYNC: '1' },
  }));
});
test.afterAll(async () => {
  await app?.close();
  await cloud?.close();
  await db?.drop();
});

test('existing records wait safely while sync is not set up', async () => {
  await setupAdmin(page);
  await seedCatalog(page);
  await sell();
  await nav('Sync');
  await expect(page.getByRole('heading', { name: 'Sync Center' })).toBeVisible();
  await expect(page.getByText('Setup required')).toBeVisible();
  await expect(page.getByTestId('sync-detail')).toContainText(
    'will be sent after an administrator pairs it',
  );
  await expect(page.getByTestId('sync-waiting-to-send')).not.toHaveText(/^0 /);
  await shot('01-not-paired');
});

test('a wrong pairing code is refused in plain language; a valid one pairs and uploads history', async () => {
  await page.getByLabel('Cloud address').fill(url);
  await page.getByLabel('Pairing code').fill('AAAA-BBBB-CCCC');
  await page.getByRole('button', { name: 'Pair with the cloud' }).click();
  await expect(page.getByText(/wrong, expired or already used/)).toBeVisible();
  const { code } = await service.createPairingCode();
  await page.getByLabel('Pairing code').fill(code);
  await page.getByRole('button', { name: 'Pair with the cloud' }).click();
  await expect(page.getByText('Connected')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('sync-detail')).toHaveText(
    /Everything recorded on this computer has been stored/,
    {
      timeout: 20_000,
    },
  );
  await expect(page.getByText('Complete', { exact: true })).toBeVisible();
  const n = await db.pool.query('SELECT count(*)::int AS n FROM store_sales');
  expect(n.rows[0]).toEqual({ n: 1 });
  await shot('02-connected');
});

test('compare with cloud confirms sales, refunds and stock match', async () => {
  await page.getByRole('button', { name: 'Compare with cloud' }).click();
  await expect(
    page.getByRole('heading', { name: 'The cloud matches this computer' }),
  ).toBeVisible();
  await shot('03-compared');
});

test('when the cloud is down, checkout still works and the Sync Center says so', async () => {
  await cloud.close();
  await sell();
  await nav('Sync');
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText('Offline', { exact: true })).toBeVisible();
  await expect(page.getByText('Check the internet connection')).toBeVisible();
  await shot('04-offline');
  // Restart the cloud on the same address; the waiting change is sent.
  const port = Number(new URL(url).port);
  cloud = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }), pool: db.pool });
  await cloud.listen({ host: '127.0.0.1', port });
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText('Connected')).toBeVisible();
  await expect(page.getByTestId('sync-waiting-to-send')).toHaveText(/^0 changes/);
  expect((await db.pool.query('SELECT count(*)::int AS n FROM store_sales')).rows[0]).toEqual({
    n: 2,
  });
});

test('a revoked device is shown as disconnected with what to do; an administrator disconnects it', async () => {
  await service.revoke('active');
  await sell();
  await nav('Sync');
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText('Disconnected by the cloud')).toBeVisible();
  await expect(page.getByText(/Ask the cloud operator for a new pairing code/)).toBeVisible();
  await shot('05-revoked');
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await signIn(page, 'owner', 'owner-pass-1');
  await nav('Sync');
  await page.getByRole('button', { name: 'Disconnect…' }).click();
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByText('Setup required')).toBeVisible();
});
