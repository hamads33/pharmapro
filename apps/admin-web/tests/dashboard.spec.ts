import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const SHOTS = resolve(import.meta.dirname, '../../../docs/screenshots/admin-web');
const healthBody = (database: object) => ({
  service: 'pharmapro-api',
  version: '0.1.0',
  status: 'degraded',
  time: new Date().toISOString(),
  uptimeSeconds: 12,
  checks: {
    database,
    sync: {
      status: 'not_configured',
      detail: 'The cloud database is not available or not migrated',
    },
  },
});

test('API unreachable: honest warning, no invented figures', async ({ page }) => {
  await page.route('**/health', (route) => route.abort('connectionrefused'));
  await page.goto('/');
  await expect(page.getByText('Cannot reach the PharmaPro cloud API')).toBeVisible();
  await expect(page.getByTestId('api-status')).toContainText('Cloud API unreachable');
  await expect(page.getByLabel('Sales today: no data')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/Rs\s?\d/);
});

test('API reachable without database; navigation works; no horizontal scroll', async ({ page }) => {
  await page.route('**/health', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify(
        healthBody({ status: 'not_configured', detail: 'DATABASE_URL is not set' }),
      ),
    }),
  );
  await page.goto('/');
  await expect(page.getByTestId('api-status')).toContainText('Cloud database not set up');
  for (const name of ['Sales', 'Stock', 'Low stock & expiry', 'Sync & device', 'Overview']) {
    await page
      .getByRole('navigation', { name: 'Dashboard sections' })
      .getByRole('button', { name, exact: true })
      .click();
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test.describe('screenshots', () => {
  test.skip(process.env['SCREENSHOTS'] !== '1', 'set SCREENSHOTS=1 to capture review screenshots');
  for (const size of [
    { name: '1366x768', width: 1366, height: 768 },
    { name: '1600x900', width: 1600, height: 900 },
    { name: '1920x1080', width: 1920, height: 1080 },
    { name: '390x844-phone', width: 390, height: 844 },
  ]) {
    test(`admin ${size.name}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.route('**/health', (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify(
            healthBody({ status: 'not_configured', detail: 'DATABASE_URL is not set' }),
          ),
        }),
      );
      await page.goto('/');
      await expect(page.getByTestId('api-status')).toContainText('Cloud database not set up');
      await page.screenshot({ path: `${SHOTS}/${size.name}-overview.png`, fullPage: true });
      await page.getByRole('button', { name: 'Sync & device' }).click();
      await page.screenshot({ path: `${SHOTS}/${size.name}-sync.png`, fullPage: true });
      await page.unroute('**/health');
      await page.route('**/health', (route) => route.abort('connectionrefused'));
      await page.reload();
      await expect(page.getByTestId('api-status')).toContainText('unreachable');
      await page.screenshot({ path: `${SHOTS}/${size.name}-unreachable.png`, fullPage: true });
    });
  }
});
