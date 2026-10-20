import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchDesktop } from './launch';

let app: ElectronApplication;
let page: Page;
let userDataDir: string;

test.beforeAll(async () => {
  ({ app, page, userDataDir } = await launchDesktop({ width: 1366, height: 768 }));
});
test.afterAll(async () => {
  await app?.close();
});

const search = () => page.locator('#medicine-search');
const billLines = () => page.getByRole('list', { name: 'Bill lines' }).getByRole('listitem');

test('boots into the checkout preview with search focused', async () => {
  await expect(page.getByText('Checkout preview', { exact: true })).toBeVisible();
  await expect(search()).toBeFocused();
  await expect(page.getByText('Ready to scan')).toBeVisible();
  await expect(page.getByText('Scan items to start a bill')).toBeVisible();
  await expect(page.getByRole('button', { name: /Review payment/ })).toBeDisabled();
});

test('renderer is isolated: no Node, no require, only the typed bridge', async () => {
  const surface = await page.evaluate(() => ({
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
    bridgeKeys: Object.keys((window as unknown as { pharmacy?: object }).pharmacy ?? {}).sort(),
  }));
  expect(surface).toEqual({
    require: 'undefined',
    process: 'undefined',
    bridgeKeys: ['getAppInfo', 'getDatabaseStatus', 'getDeviceStatus', 'getSyncStatus'],
  });
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    // getLastWebPreferences exists at runtime but is missing from Electron's typings.
    const wc = BrowserWindow.getAllWindows()[0]?.webContents as unknown as {
      getLastWebPreferences(): {
        contextIsolation?: boolean;
        nodeIntegration?: boolean;
        sandbox?: boolean;
      };
    };
    const p = wc.getLastWebPreferences();
    return {
      contextIsolation: p?.contextIsolation,
      nodeIntegration: p?.nodeIntegration,
      sandbox: p?.sandbox,
    };
  });
  expect(prefs).toEqual({ contextIsolation: true, nodeIntegration: false, sandbox: true });
});

test('SQLite database is created under user data and migrated', async () => {
  await expect(page.getByTestId('db-status')).toContainText('Local database ready · schema v1');
  expect(existsSync(join(userDataDir, 'data', 'pharmapro.sqlite'))).toBe(true);
});

test('hardware and cloud are never shown as connected', async () => {
  await expect(page.getByRole('button', { name: /^Printer: Not set up/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Sync: Not set up/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Scanner: Not verified/ })).toBeVisible();
});

test('search → keyboard select → add, repeat scan merges, quantity, remove, clear', async () => {
  await search().fill('para');
  const options = page.getByRole('option');
  await expect(options.first()).toContainText('Paramol');
  await search().press('ArrowDown'); // Paramol Extra
  await search().press('ArrowRight'); // Strip -> Tablet
  await search().press('Enter');
  await expect(billLines()).toHaveCount(1);
  await expect(billLines().first()).toContainText('Paramol Extra');
  await expect(billLines().first()).toContainText('Tablet');
  await expect(search()).toHaveValue('');
  await expect(search()).toBeFocused();

  // Scanner: barcode + Enter, twice -> one line, quantity 2 (BAR-03).
  for (let i = 0; i < 2; i += 1) {
    await search().fill('2900000000014');
    await search().press('Enter');
  }
  await expect(billLines()).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'Quantity of Paramol 500 mg' })).toHaveValue('2');
  await expect(page.getByText('Scanned · Updated Paramol 500 mg · Box × 2')).toBeVisible();

  await page.getByRole('button', { name: 'Increase quantity of Paramol 500 mg' }).click();
  await expect(page.getByRole('textbox', { name: 'Quantity of Paramol 500 mg' })).toHaveValue('3');

  // Typed quantity: Enter commits and returns focus to search (UX-04).
  await page.getByRole('textbox', { name: 'Quantity of Paramol 500 mg' }).fill('5');
  await page.getByRole('textbox', { name: 'Quantity of Paramol 500 mg' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Quantity of Paramol 500 mg' })).toHaveValue('5');
  await expect(search()).toBeFocused();

  // 5 boxes x Rs 600 + 1 tablet x Rs 4.50 = Rs 3,004.50
  await expect(page.getByLabel('Rs 3,004.50').last()).toBeVisible();

  await page.getByRole('button', { name: 'Remove Paramol Extra 500 mg / 65 mg' }).click();
  await expect(billLines()).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear bill' }).click();
  await expect(page.getByText('Scan items to start a bill')).toBeVisible();
  await expect(search()).toBeFocused();
});

test('unknown barcode and blocked stock use plain language and add nothing', async () => {
  await search().fill('4006381333931');
  await search().press('Enter');
  await expect(page.getByText('Barcode not found', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up new product' })).toBeDisabled();
  await page.getByRole('button', { name: 'Search by name' }).click();
  await expect(search()).toBeFocused();

  await search().fill('diclo');
  await search().press('Enter');
  await expect(page.getByText(/No eligible stock — only expired batches/)).toBeVisible();
  await expect(page.getByText('Scan items to start a bill')).toBeVisible();
});

test('payment preview computes change but cannot complete a sale', async () => {
  await search().fill('2900000000144'); // Enoxa box Rs 14,500
  await search().press('Enter');
  await page.keyboard.press('F4');
  const cash = page.getByLabel('Cash received');
  await expect(cash).toBeFocused();
  await cash.fill('15000');
  await expect(page.getByText('Change due')).toBeVisible();
  await expect(page.getByLabel('Rs 500.00')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Complete sale' })).toBeDisabled();
  await expect(page.getByText(/not built yet \(milestone M2\)/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search()).toBeFocused();
  await page.getByRole('button', { name: 'Clear bill' }).click();
});

test('stray typing goes to search; shortcuts dialog returns focus', async () => {
  await page.getByRole('heading', { name: 'Current bill' }).click();
  await expect(search()).not.toBeFocused();
  await page.keyboard.type('ibu');
  await expect(search()).toHaveValue('ibu');
  await page.keyboard.press('F1');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();
  await expect(search()).toBeFocused();
  await search().press('Escape');
  await expect(search()).toHaveValue('');
});

test('every section is reachable and unfinished ones say so', async () => {
  for (const name of [
    'Sales',
    'Products',
    'Inventory',
    'Purchases',
    'Suppliers',
    'Returns',
    'Reports',
  ]) {
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name, exact: true })
      .click();
    await expect(page.getByText('Not yet implemented').first()).toBeVisible();
  }
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Sync', exact: true })
    .click();
  await expect(page.getByText('No outbox yet (built in M3)')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  await page.getByRole('button', { name: 'Diagnostics' }).click();
  await expect(page.getByTestId('diagnostics')).toContainText('pharmapro.sqlite');
  await expect(page.getByTestId('diagnostics')).toContainText('Enforced');
  await page.keyboard.press('F2');
  await expect(search()).toBeFocused();
});

test('preview cart survives navigation and is never persisted', async () => {
  await search().fill('2900000000014');
  await search().press('Enter');
  await page.keyboard.press('F6');
  await expect(page.getByRole('heading', { name: 'Sales history' })).toBeVisible();
  await expect(page.getByText('No sales recorded')).toBeVisible();
  await page.keyboard.press('F2');
  await expect(billLines()).toHaveCount(1);
});
