import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, passActivation } from './seed';

// Captures review screenshots into docs/screenshots/desktop. Run with SCREENSHOTS=1.
test.skip(process.env['SCREENSHOTS'] !== '1', 'set SCREENSHOTS=1 to capture review screenshots');
test.setTimeout(120_000);

const OUT = resolve(import.meta.dirname, '../../../../docs/screenshots/desktop');
const SIZES = [
  { name: '1024x640', width: 1024, height: 640, full: true },
  { name: '1366x768', width: 1366, height: 768, full: true },
  // A maximized window on a 1366x768 laptop: taskbar + title bar leave ~1366x705 of content.
  { name: '1366x705', width: 1366, height: 705, full: false },
  { name: '1600x900', width: 1600, height: 900, full: true },
  { name: '1920x1080', width: 1920, height: 1080, full: true },
];

const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();

for (const size of SIZES) {
  test(`desktop screenshots ${size.name}`, async () => {
    const { app, page } = await launchDesktop(size);
    const shot = async (state: string) => {
      await page.mouse.move(0, 0); // no stray hover states
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${OUT}/${size.name}-${state}.png` });
    };
    await passActivation(page);
    await expect(
      page.getByRole('heading', { name: 'Create the administrator account' }),
    ).toBeVisible();
    await shot('01-first-run-setup');
    await setupAdmin(page);
    await seedCatalog(page);
    await page.keyboard.press('F2');
    const search = page.locator('#medicine-search');
    await search.fill('');
    await page.waitForTimeout(300);
    await shot('02-checkout-ready');

    for (const code of ['2900000000014', '2900000000113', '2900000000144', '2900000000038']) {
      await search.fill(code);
      await search.press('Enter');
    }
    await search.fill('para');
    await expect(page.getByRole('option').first()).toBeVisible();
    await shot('03-checkout-search-and-bill');
    await search.fill('diclo');
    await search.press('Enter');
    await shot('04-checkout-expired-blocked');
    await search.press('Escape');

    await nav(page, 'Products');
    await expect(page.getByRole('row', { name: /Paramol 500 mg/ })).toBeVisible();
    await shot('05-products');
    if (!size.full) return app.close();
    await page.getByRole('row', { name: /^Paramol 500 mg Tablet$/ }).click();
    await expect(page.getByRole('dialog', { name: 'Edit product' })).toBeVisible();
    await shot('06-product-editor');
    await page
      .getByRole('dialog', { name: 'Edit product' })
      .getByRole('button', { name: 'Cancel' })
      .click();

    await nav(page, 'Purchases');
    await page.getByRole('button', { name: 'New purchase' }).click();
    await page.getByLabel('Supplier', { exact: true }).selectOption({ index: 1 });
    await page.getByLabel('Invoice no.').fill('SD-55821');
    for (const [code, name, qty, batch, exp, cost] of [
      ['2900000000014', 'Paramol 500 mg', '5', 'PM-2410', '10/2028', '520'],
      ['2900000000076', 'Omepra 20 mg', '20', 'OM-2409', '01/2027', '205'],
    ] as const) {
      await page.getByLabel('Add medicine to this purchase').fill(code);
      await page.getByLabel('Add medicine to this purchase').press('Enter');
      await page.getByLabel(`Quantity of ${name}`).fill(qty);
      await page.getByLabel(`Batch number for ${name}`).fill(batch);
      await page.getByLabel(`Expiry for ${name} (MM/YYYY)`).fill(exp);
      await page.getByLabel(new RegExp(`^Cost per .* for ${name}$`)).fill(cost);
    }
    await shot('07-purchase-entry');
    await page.getByRole('button', { name: 'Review & post' }).click();
    await shot('08-purchase-confirm');
    await page
      .getByRole('dialog', { name: 'Post this purchase?' })
      .getByRole('button', { name: 'Post purchase' })
      .click();
    await expect(page.getByRole('dialog', { name: 'Invoice SD-55821' })).toBeVisible();
    await page
      .getByRole('dialog', { name: 'Invoice SD-55821' })
      .getByRole('button', { name: 'Close' })
      .last()
      .click();

    await nav(page, 'Inventory');
    await expect(page.getByRole('row', { name: /Paramol 500 mg/ })).toBeVisible();
    await shot('09-inventory-by-product');
    await page.getByRole('radio', { name: 'By batch' }).click();
    await page.getByRole('radio', { name: 'All' }).click();
    await shot('10-inventory-by-batch');
    await page.getByRole('button', { name: 'Adjust batch PM-2312' }).click();
    const adjust = page.getByRole('dialog', { name: 'Adjust stock' });
    await adjust.getByLabel('Quantity').fill('2');
    await adjust.getByLabel('Explanation').fill('Recount after shelf move');
    await shot('11-adjust-stock');
    await adjust.getByRole('button', { name: 'Remove stock' }).click();
    await page.getByRole('row', { name: /batch PM-2312: show history/ }).click();
    await shot('12-batch-history');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Record opening stock' }).click();
    await shot('13-opening-stock');
    await page.keyboard.press('Escape');

    await nav(page, 'Settings');
    await page.getByRole('button', { name: 'Users & roles' }).click();
    await shot('14-settings-users');
    await page.getByRole('button', { name: 'Activity log' }).click();
    await shot('15-activity-log');
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await shot('16-locked');
    await app.close();
  });
}
