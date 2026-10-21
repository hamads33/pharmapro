import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

// M2B-2 review screenshots into docs/screenshots/m2b2-desktop. Run with SCREENSHOTS=1.
// Uses the SIMULATED printer: the screens are real, the paper is not.
test.skip(process.env['SCREENSHOTS'] !== '1', 'set SCREENSHOTS=1 to capture review screenshots');
test.setTimeout(120_000);

const OUT = resolve(import.meta.dirname, '../../../../docs/screenshots/m2b2-desktop');
const SIM = 'PharmaPro Simulated Receipt Printer';
const SIZES = [
  { name: '1024x640', width: 1024, height: 640 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const tab = (page: Page, name: RegExp | string) =>
  page.getByRole('radiogroup', { name: 'Returns view' }).getByRole('radio', { name }).click();

for (const size of SIZES) {
  test(`M2B-2 screenshots ${size.name}`, async () => {
    const { app, page } = await launchDesktop({
      ...size,
      env: { PHARMAPRO_SIMULATED_PRINTER: '1', PHARMAPRO_E2E_HOOKS: '1' },
    });
    const ipc = (method: string, input?: unknown) =>
      page.evaluate(
        async ([m, i]) =>
          (window as unknown as { pharmacy: Record<string, (x?: unknown) => Promise<unknown>> })
            .pharmacy[m as string]!(i),
        [method, input] as const,
      ) as Promise<{ ok: boolean; data: Record<string, unknown> }>;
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
    const items = () => page.getByRole('region', { name: 'Items to return' });

    await setupAdmin(page);
    await seedCatalog(page);
    await ipc('createUser', {
      username: 'bilal',
      displayName: 'Bilal Cashier',
      role: 'cashier',
      password: 'cashier-pass',
      confirmPassword: 'cashier-pass',
    });
    const setup = await ipc('getPrinterSetup');
    await ipc('savePrinterSettings', {
      ...(setup.data['settings'] as object),
      printerName: SIM,
      autoPrint: true,
    });
    await page.keyboard.press('F2');
    for (const code of ['2900000000076', '2900000000076', '2900000000113', '2900000000014']) {
      await page.locator('#medicine-search').fill(code);
      await page.locator('#medicine-search').press('Enter');
    }
    await page.keyboard.press('F4');
    await page.getByRole('button', { name: 'Exact' }).click();
    await page.getByLabel('Cash received').press('Enter');
    await expect(page.getByRole('complementary', { name: 'Sale completed' })).toBeVisible();
    await page.keyboard.press('Escape');

    await nav(page, 'Returns');
    await shot('01-find-receipt');
    await page.getByRole('button', { name: /-000001/ }).click();
    const first = items().locator('tbody').first();
    await first.getByRole('textbox').fill('1');
    await first.getByLabel('Condition of what came back').selectOption('sealed_intact');
    await page.getByLabel('Reason').selectOption('changed_mind');
    await page.getByLabel('What happened').fill('Bought twice by mistake');
    await shot('02-return-lines-and-refund');
    await page.getByRole('button', { name: 'Review return' }).click();
    await shot('03-confirm-refund');
    await page.getByRole('button', { name: /^Refund Rs/ }).click();
    await expect(page.getByText('Return receipt: sent to printer')).toBeVisible();
    await shot('04-return-saved');

    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await signIn(page, 'bilal', 'cashier-pass');
    await nav(page, 'Returns');
    await page.getByRole('button', { name: /-000001/ }).click();
    const second = items().locator('tbody').nth(1);
    await second.getByRole('textbox').fill('1');
    await second.getByLabel('Condition of what came back').selectOption('opened');
    await page.getByLabel('Reason').selectOption('wrong_item');
    await page.getByLabel('What happened').fill('Sold the syrup instead of tablets');
    await page.getByLabel('Administrator username').fill('owner');
    await shot('05-cashier-needs-administrator');
    await page.getByLabel('Administrator password').fill('owner-pass-1');
    await page.getByRole('button', { name: 'Review return' }).click();
    await page.getByRole('button', { name: /^Refund Rs/ }).click();
    await expect(page.getByRole('region', { name: 'Return saved' })).toBeVisible();
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await signIn(page, 'owner', 'owner-pass-1');

    await nav(page, 'Returns');
    await page.getByRole('button', { name: /-000001/ }).click();
    await expect(items().locator('tbody').first()).toContainText('1 returned');
    await shot('06-already-returned');
    await tab(page, 'Saved returns');
    await shot('07-saved-returns');
    await page.getByRole('row', { name: /R000001/ }).click();
    await shot('08-return-detail');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
    await tab(page, /Returned stock/);
    await shot('09-returned-stock');
    await page.getByRole('row').nth(1).click();
    await shot('10-returned-stock-decision');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
    await nav(page, 'Sales');
    await page.getByRole('row', { name: /Receipt .*-000001/ }).click();
    await shot('11-sale-with-returns');
    await app.close();
  });
}
