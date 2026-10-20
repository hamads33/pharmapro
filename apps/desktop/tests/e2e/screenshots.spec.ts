import { resolve } from 'node:path';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { launchDesktop } from './launch';

// Captures review screenshots into docs/screenshots. Run with SCREENSHOTS=1.
test.skip(process.env['SCREENSHOTS'] !== '1', 'set SCREENSHOTS=1 to capture review screenshots');

const OUT = resolve(import.meta.dirname, '../../../../docs/screenshots/desktop');
const SIZES = [
  { name: '1366x768', width: 1366, height: 768 },
  // A maximized window on a 1366x768 laptop: taskbar + title bar leave ~1366x705 of content.
  { name: '1366x705-maximized', width: 1366, height: 705 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
  // 1280x720 = 1920x1080 at 150% Windows scaling; 1024x640 is the window minimum.
  { name: '1280x720-150pct', width: 1280, height: 720 },
  { name: '1024x640-min', width: 1024, height: 640 },
];

async function fillCart(page: Page, many: boolean) {
  const search = page.locator('#medicine-search');
  const codes = many
    ? [
        '2900000000014',
        '2900000000021',
        '2900000000113',
        '2900000000144',
        '2900000000076',
        '2900000000090',
        '2900000000120',
        '2900000000137',
        '2900000000106',
      ]
    : ['2900000000014', '2900000000113', '2900000000144'];
  for (const code of codes) {
    await search.fill(code);
    await search.press('Enter');
  }
}

for (const size of SIZES) {
  test(`desktop screenshots ${size.name}`, async () => {
    const { app, page } = await launchDesktop(size);
    const shot = (state: string) => page.screenshot({ path: `${OUT}/${size.name}-${state}.png` });
    await page.waitForTimeout(400);
    await shot('01-checkout-empty');

    await fillCart(page, false);
    await page.locator('#medicine-search').fill('para');
    await shot('02-search-and-cart');

    await page.locator('#medicine-search').fill('');
    await fillCart(page, true);
    await page.locator('#medicine-search').fill('4006381333931');
    await page.locator('#medicine-search').press('Enter');
    await shot('03-many-lines-unknown-barcode');

    await page.keyboard.press('F4');
    await page.getByLabel('Cash received').fill('80000');
    await shot('04-payment-preview');
    await page.keyboard.press('Escape');

    if (size.name === '1366x768') {
      await page.keyboard.press('F1');
      await shot('05-shortcuts');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: /Not signed in/ }).click();
      await shot('06-lock');
      await page.getByRole('button', { name: 'Back to checkout preview' }).click();
      const nav = page.getByRole('navigation', { name: 'Main' });
      for (const [i, name] of [
        'Sales',
        'Inventory',
        'Purchases',
        'Returns',
        'Reports',
        'Sync',
      ].entries()) {
        await nav.getByRole('button', { name, exact: true }).click();
        await shot(`${String(i + 7).padStart(2, '0')}-${name.toLowerCase()}`);
      }
      await nav.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('button', { name: 'Diagnostics' }).click();
      await shot('13-settings-diagnostics');
      await page.getByRole('button', { name: 'Barcode scanner' }).click();
      await page.getByLabel('Scan here').fill('4006381333931');
      await page.getByLabel('Scan here').press('Enter');
      await shot('14-settings-scanner-test');
    }
    await app.close();
  });
}
