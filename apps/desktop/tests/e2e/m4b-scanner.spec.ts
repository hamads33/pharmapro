import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin } from './seed';

/**
 * M4B scanner behaviours of the keyboard-wedge path, driven with Playwright keystrokes on the
 * real built app. This is NOT hardware evidence: the physical iTech IT-5 must be checked with
 * docs/HARDWARE_ACCEPTANCE.md (scanner section).
 */
test.describe.configure({ mode: 'serial' });
let app: ElectronApplication;
let page: Page;
const search = () => page.locator('#medicine-search');
const billLines = () => page.getByRole('list', { name: 'Bill lines' }).getByRole('listitem');

test.beforeAll(async () => {
  ({ app, page } = await launchDesktop({ width: 1366, height: 768 }));
  await setupAdmin(page);
  await seedCatalog(page);
});
test.afterAll(async () => {
  await app?.close();
});

test('Enter and Tab suffixes both add the scanned item; typed text keeps normal Tab navigation', async () => {
  await search().focus();
  await page.keyboard.type('2900000000076');
  await page.keyboard.press('Enter');
  await expect(billLines()).toHaveCount(1);
  await search().focus();
  await page.keyboard.type('2900000000014');
  await page.keyboard.press('Tab'); // scanner configured with a Tab suffix
  await expect(billLines()).toHaveCount(2);
  await expect(search()).toBeFocused();
  // A typed name is not a scan: Tab moves focus as usual and nothing is added.
  await search().fill('para');
  await page.keyboard.press('Tab');
  await expect(search()).not.toBeFocused();
  await expect(billLines()).toHaveCount(2);
});

test('unknown and malformed codes add nothing and say so', async () => {
  await search().fill('');
  await search().focus();
  await page.keyboard.type('4006381333931'); // valid EAN-13, not in the catalog
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Barcode not found/).first()).toBeVisible();
  await expect(billLines()).toHaveCount(2);
  await search().fill('');
  await page.keyboard.type('0108964000000014172713'); // truncated GS1 (expiry cut short)
  await page.keyboard.press('Enter');
  await expect(billLines()).toHaveCount(2);
});

test('rapid repeated scans of the same pack add quantity to one line, never duplicate lines', async () => {
  await search().fill('');
  for (let i = 0; i < 4; i++) {
    await search().focus();
    await page.keyboard.type('2900000000076', { delay: 2 });
    await page.keyboard.press('Enter');
  }
  await expect(billLines()).toHaveCount(2);
  await expect(
    billLines()
      .first()
      .getByLabel(/Quantity of/),
  ).toHaveValue('5');
});
