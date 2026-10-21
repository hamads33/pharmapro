import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin } from './seed';

// M2B-1 review screenshots into docs/screenshots/m2b1-desktop. Run with SCREENSHOTS=1.
// Uses the SIMULATED printer: the screens are real, the paper is not.
test.skip(process.env['SCREENSHOTS'] !== '1', 'set SCREENSHOTS=1 to capture review screenshots');
test.setTimeout(120_000);

const OUT = resolve(import.meta.dirname, '../../../../docs/screenshots/m2b1-desktop');
const SIM = 'PharmaPro Simulated Receipt Printer';
const SIZES = [
  { name: '1024x640', width: 1024, height: 640 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const settings = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name }).click();

for (const size of SIZES) {
  test(`M2B-1 screenshots ${size.name}`, async () => {
    const { app, page } = await launchDesktop({
      ...size,
      env: {
        PHARMAPRO_SIMULATED_PRINTER: '1',
        PHARMAPRO_E2E_HOOKS: '1',
        PHARMAPRO_PRINT_TIMEOUT_MS: '1000',
      },
    });
    const setPrinter = (b: unknown) =>
      app.evaluate((_e, behaviour) => {
        (
          globalThis as unknown as { __pharmaproPrinter: { behaviour: unknown } }
        ).__pharmaproPrinter.behaviour = behaviour;
      }, b);
    const shot = async (state: string) => {
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
        `${state}: horizontal scroll`,
      ).toBe(0);
      await page.screenshot({ path: `${OUT}/${size.name}-${state}.png` });
    };
    const sell = async () => {
      await page.keyboard.press('F2');
      for (const code of ['2900000000113', '2900000000076']) {
        await page.locator('#medicine-search').fill(code);
        await page.locator('#medicine-search').press('Enter');
      }
      await page.keyboard.press('F4');
      await page.getByLabel('Cash received').fill('1000');
      await page.getByLabel('Cash received').press('Enter');
      await expect(page.getByRole('complementary', { name: 'Sale completed' })).toBeVisible();
    };

    await setupAdmin(page);
    await seedCatalog(page);
    await nav(page, 'Settings');
    await settings(page, 'Pharmacy profile');
    await page.getByLabel('Pharmacy name').fill('Shifa Pharmacy & Clinic');
    await page.getByLabel('Address line 1').fill('12 Main Boulevard, Gulberg');
    await page.getByLabel('Address line 2').fill('Lahore');
    await page.getByLabel('Phone').fill('0300-1234567');
    await page
      .getByLabel('Receipt footer')
      .fill('Thank you. Please check your medicines before leaving.');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByRole('banner')).toContainText('Shifa Pharmacy');
    await shot('01-pharmacy-profile');

    await settings(page, 'Receipt printer');
    await expect(page.getByText('Simulated printer (test mode)')).toBeVisible();
    await shot('02-printer-not-set-up');
    await page.getByLabel('Printer (installed in Windows)').selectOption(SIM);
    await page.getByRole('button', { name: 'Save printer' }).click();
    await page.getByRole('button', { name: 'Print test receipt' }).click();
    await expect(page.getByText(/simulated printer accepted/)).toBeVisible();
    await shot('03-printer-test-printed');

    await settings(page, 'Receipt layout');
    await expect(
      page.frameLocator('iframe[title="Receipt preview"]').locator('body'),
    ).toContainText('Shifa');
    await shot('04-receipt-layout-preview');

    await sell();
    await expect(page.getByText('Receipt: sent to printer')).toBeVisible();
    await shot('05-sale-receipt-sent');
    await page.keyboard.press('Escape');

    await setPrinter({ kind: 'fail', code: 'driver_error' });
    await sell();
    await expect(page.getByText('Receipt: print failed')).toBeVisible();
    await shot('06-sale-print-failed');
    await page.keyboard.press('Escape');

    await setPrinter({ kind: 'hang' });
    await sell();
    await expect(page.getByText('Receipt: check the paper')).toBeVisible({ timeout: 10_000 });
    await shot('07-sale-print-uncertain');
    await page.keyboard.press('Escape');
    await setPrinter({ kind: 'succeed' });

    await nav(page, 'Sales');
    await expect(page.getByText('Receipts waiting')).toBeVisible();
    await shot('08-sales-history-receipts-waiting');
    await page.getByRole('row', { name: /Receipt .*-000001/ }).click();
    const sheet = page.getByRole('dialog', { name: /Receipt .*-000001/ });
    await sheet.getByRole('button', { name: 'Reprint receipt' }).click();
    await expect(sheet).toContainText('Reprint · copy 2');
    await shot('09-sale-detail-reprint');
    await app.close();
  });
}
