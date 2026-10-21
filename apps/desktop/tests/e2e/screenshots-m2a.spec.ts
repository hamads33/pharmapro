import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

// M2A review screenshots into docs/screenshots/m2a-desktop. Run with SCREENSHOTS=1.
test.skip(process.env['SCREENSHOTS'] !== '1', 'set SCREENSHOTS=1 to capture review screenshots');
test.setTimeout(120_000);

const OUT = resolve(import.meta.dirname, '../../../../docs/screenshots/m2a-desktop');
const SIZES = [
  { name: '1024x640', width: 1024, height: 640 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

const ipc = (page: Page, method: string, input?: unknown) =>
  page.evaluate(
    async ([m, i]) =>
      (window as unknown as { pharmacy: Record<string, (x?: unknown) => Promise<unknown>> })
        .pharmacy[m as string]!(i) as Promise<{ ok: boolean; data: never }>,
    [method, input] as const,
  );

/** Asserts the cashier-first layout invariants hold in this state. */
async function assertLayout(page: Page, height: number) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
  const footer = await page.locator('footer').last().boundingBox();
  expect(footer!.y + footer!.height).toBeLessThanOrEqual(height + 1);
}

for (const size of SIZES) {
  test(`M2A screenshots ${size.name}`, async () => {
    let { app, page, userDataDir } = await launchDesktop(size);
    const shot = async (state: string) => {
      await page.mouse.move(0, 0);
      await page.waitForTimeout(250);
      await assertLayout(page, size.height);
      await page.screenshot({ path: `${OUT}/${size.name}-${state}.png` });
    };
    await setupAdmin(page);
    await seedCatalog(page);
    await ipc(page, 'createUser', {
      username: 'bilal',
      displayName: 'Bilal Cashier',
      role: 'cashier',
      password: 'cashier-pass',
      confirmPassword: 'cashier-pass',
    });
    // Valid GTIN on the Paramol box for the 2D scan.
    const list = (await ipc(page, 'listProducts', { query: 'Paramol 500' })) as unknown as {
      data: { items: Array<{ id: string; brandName: string }> };
    };
    const id = list.data.items.find((p) => p.brandName === 'Paramol')!.id;
    const detail = (await ipc(page, 'getProduct', { id })) as unknown as {
      data: Record<string, unknown> & { barcodes: Array<{ code: string; unitId: string }> };
    };
    const input = detail.data; // extra read-only fields are ignored by the schema
    await ipc(page, 'saveProduct', {
      ...input,
      barcodes: [
        ...detail.data.barcodes,
        { code: '8964000000014', unitId: detail.data.barcodes[0]!.unitId },
      ],
    });

    const search = page.locator('#medicine-search');
    const scan = async (code: string) => {
      await search.fill(code);
      await search.press('Enter');
    };
    await page.keyboard.press('F2');
    await scan('2900000000113');
    await scan('2900000000144');
    await scan(']d20108964000000014172708311' + '0PM-2401\u001d21SN000123');
    await search.fill('paramol');
    await expect(page.getByRole('option').first()).toBeVisible();
    await search.press('Enter');
    await scan('2900000000038');
    await shot('01-bill-with-2d-pack');

    await page.keyboard.press('F4');
    await page.getByLabel('Cash received').fill('20000');
    await shot('02-payment-cash');
    await page.getByLabel('Cash received').press('Enter');
    await expect(page.getByRole('complementary', { name: 'Sale completed' })).toBeVisible();
    await shot('03-sale-saved');

    await page.keyboard.press('F6');
    await expect(page.getByRole('heading', { name: 'Sales history' })).toBeVisible();
    await shot('04-sales-history');
    await page
      .getByRole('row', { name: /Receipt .*-0000/ })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: /Receipt / })).toBeVisible();
    await shot('05-sale-detail');
    await page.keyboard.press('Escape');

    // A price changes while an item is on the bill.
    await page.keyboard.press('F2');
    await page.keyboard.press('Escape');
    await scan('2900000000076');
    const om = (await ipc(page, 'listProducts', { query: 'Omepra' })) as unknown as {
      data: { items: Array<{ id: string }> };
    };
    const omd = (await ipc(page, 'getProduct', { id: om.data.items[0]!.id })) as unknown as {
      data: Record<string, unknown> & { units: Array<{ label: string }> };
    };
    const omInput = omd.data; // extra read-only fields are ignored by the schema
    await ipc(page, 'saveProduct', {
      ...omInput,
      units: omd.data.units.map((u) => (u.label === 'Strip' ? { ...u, pricePaisa: 26_000 } : u)),
    });
    await page.keyboard.press('F4');
    await page.getByRole('button', { name: 'Exact' }).click();
    await page.getByLabel('Cash received').press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'A price changed' })).toBeVisible();
    await shot('06-price-changed');
    await page.getByRole('button', { name: 'Update prices' }).click();

    // Lock with the bill open; another cashier sees only a notice.
    await expect(
      page.getByTitle('Kept on this computer if you lock the screen or the app closes'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await signIn(page, 'bilal', 'cashier-pass');
    await expect(page.getByText(/has an unfinished bill/)).toBeVisible();
    await shot('07-other-cashier-parked-notice');
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await signIn(page, 'owner', 'owner-pass-1');
    await expect(page.getByText('Your unfinished bill is back')).toBeVisible();
    await shot('08-bill-restored');

    // Clock went back.
    await app.close();
    const db = new DatabaseSync(join(userDataDir, 'data', 'pharmapro.sqlite'));
    db.prepare("UPDATE app_meta SET value = ? WHERE key = 'clock_high_water_utc'").run(
      new Date(Date.now() + 3 * 3_600_000).toISOString(),
    );
    db.close();
    ({ app, page, userDataDir } = await launchDesktop({ ...size, userDataDir }));
    await signIn(page, 'owner', 'owner-pass-1');
    await expect(page.getByText('Sales paused').first()).toBeVisible();
    await shot('09-clock-paused');
    await page.getByRole('button', { name: 'Check clock…' }).click();
    await shot('10-clock-confirm');
    await app.close();
  });
}
