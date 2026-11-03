import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

/**
 * M2A walkthrough on the real built app: scan → review → F4 → cash → Enter → receipt number;
 * history; 2D GS1 packs; lock with an unfinished bill and another cashier; restart recovery;
 * clock-rollback pause. Everything goes through the real main process and SQLite file.
 */
test.describe.configure({ mode: 'serial' });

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
const completed = () => page.getByRole('complementary', { name: 'Sale completed' });
const ipc = <T>(method: string, input?: unknown) =>
  page.evaluate(
    async ([m, i]) => {
      const api = (
        window as unknown as { pharmacy: Record<string, (x?: unknown) => Promise<unknown>> }
      ).pharmacy;
      return (await api[m as string]!(i)) as { ok: boolean; data: unknown };
    },
    [method, input] as const,
  ) as Promise<{ ok: boolean; data: T }>;
const eligible = async (brand: string) => {
  const r = await ipc<{ items: Array<{ productName: string; eligibleBase: number }> }>(
    'listProductStock',
    { query: brand },
  );
  return r.data.items.find((i) => i.productName.startsWith(`${brand} 500 mg Tablet`))!.eligibleBase;
};
const scan = async (code: string) => {
  await search().fill(code);
  await search().press('Enter');
};
const lock = async () => {
  await expect(
    page.getByTitle('Kept on this computer if you lock the screen or the app closes'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Lock' }).click();
  await expect(page.getByRole('heading', { name: 'Screen locked' })).toBeVisible();
};

test('set up: administrator, catalog and a cashier', async () => {
  await setupAdmin(page);
  await seedCatalog(page);
  const r = await ipc('createUser', {
    username: 'bilal',
    displayName: 'Bilal Cashier',
    role: 'cashier',
    password: 'cashier-pass',
    confirmPassword: 'cashier-pass',
  });
  expect(r.ok).toBe(true);
  // A real-format GTIN (valid check digit) on the Paramol box for the 2D DataMatrix test.
  const list = await ipc<{ items: Array<{ id: string; brandName: string }> }>('listProducts', {
    query: 'Paramol 500',
  });
  const id = list.data.items.find((p) => p.brandName === 'Paramol')!.id;
  const detail = await ipc<
    Record<string, unknown> & { barcodes: Array<{ code: string; unitId: string }> }
  >('getProduct', { id });
  const input = detail.data; // extra read-only fields are ignored by the schema
  const saved = await ipc('saveProduct', {
    ...input,
    barcodes: [
      ...detail.data.barcodes,
      { code: '8964000000014', unitId: detail.data.barcodes[0]!.unitId },
    ],
  });
  expect(saved.ok).toBe(true);
  await page.keyboard.press('F2');
  await expect(search()).toBeFocused();
});

test('scan, review, F4, cash, Enter: the sale is saved with a receipt number and stock is deducted', async () => {
  const before = await eligible('Paramol');
  await scan('2900000000014'); // Paramol box (200 tablets)
  await search().fill('paramol');
  await expect(page.getByRole('option').first()).toContainText('Paramol');
  await search().press('Enter'); // default unit: strip
  await expect(billLines()).toHaveCount(2);
  await expect(
    page.getByTitle('Kept on this computer if you lock the screen or the app closes'),
  ).toBeVisible();

  await page.keyboard.press('F4');
  const cash = page.getByLabel('Cash received');
  await expect(cash).toBeFocused();
  await cash.fill('6');
  await expect(page.getByText('Short by')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Complete sale' })).toBeDisabled();
  await cash.fill('700');
  await expect(page.getByText('Change due')).toBeVisible();
  await cash.press('Enter');

  await expect(completed()).toBeVisible();
  await expect(completed()).toContainText(/[0-9A-F]{4}-000001/);
  await expect(completed()).toContainText(/Change to give\s*Rs\s*70\.00/);
  await expect(completed()).toContainText('Receipt: not printed yet'); // no printer chosen in this walkthrough
  await expect(search()).toBeFocused();
  expect(await eligible('Paramol')).toBe(before - 210);

  // Sales history (F6) shows the saved sale with its FEFO batches.
  await page.keyboard.press('F6');
  await expect(page.getByRole('heading', { name: 'Sales history' })).toBeVisible();
  const row = page.getByRole('row', { name: /Receipt .*-000001/ });
  await expect(row).toContainText('Rs 630.00');
  await expect(row).toContainText('Not printed');
  await row.click();
  const sheet = page.getByRole('dialog', { name: /Receipt .*-000001/ });
  await expect(sheet).toContainText('PM-2312');
  await expect(sheet).toContainText('PM-2401');
  await expect(sheet).toContainText('Change given');
  await sheet.getByRole('button', { name: 'Close' }).last().click();
  await page.keyboard.press('F2');
  await expect(completed()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Scan or search to start a sale')).toBeVisible();
});

test('pressing Enter repeatedly on Complete sale saves exactly one sale', async () => {
  await scan('2900000000038'); // Paramol Kids bottle
  await page.keyboard.press('F4');
  const cash = page.getByLabel('Cash received');
  await cash.fill('95');
  // Two clicks in the same task (a double click before React re-renders), then Enter as well.
  await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Complete sale'),
    )!;
    button.click();
    button.click();
  });
  await page.keyboard.press('Enter');
  await expect(completed()).toContainText(/-000002/);
  const list = await ipc<{ total: number }>('listSales', {});
  expect(list.data.total).toBe(2);
  await page.keyboard.press('Escape');
});

test('2D GS1 DataMatrix: pinned batch, scanner group separator (Ctrl+]), serial sold once', async () => {
  await search().focus();
  await page.keyboard.type(']d201089640000000141727083110PM-2401');
  await page.keyboard.press('Control+BracketRight');
  await page.keyboard.type('21E2E0001');
  await expect(search()).toHaveValue(']d201089640000000141727083110PM-2401\u001d21E2E0001');
  await page.keyboard.press('Enter');
  await expect(billLines()).toHaveCount(1);
  await expect(billLines().first()).toContainText('PM-2401');
  await expect(billLines().first()).toContainText('1 scanned');
  await expect(
    billLines()
      .first()
      .getByLabel(/Quantity of/),
  ).toHaveAttribute('readonly', '');

  await scan(']d201089640000000141727083110PM-2401\u001d21E2E0001');
  await expect(page.getByText(/already on the bill/).first()).toBeVisible();
  await scan(']d201089640000000141728013110PM-2401\u001d21E2E0002');
  await expect(page.getByText(/received with expiry/).first()).toBeVisible();
  await expect(billLines()).toHaveCount(1);

  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(completed()).toContainText(/-000003/);
  await scan(']d201089640000000141727083110PM-2401\u001d21E2E0001');
  await expect(page.getByText(/already sold on receipt .*-000003/).first()).toBeVisible();
  await page.keyboard.press('Escape');
});

test('a price changed after scanning is refused with a clear fix, then completed at the new price', async () => {
  await scan('2900000000168'); // Diclo strip (only expired stock) → refused at the scan
  await expect(page.getByText(/Diclo 50 mg has only expired stock/).first()).toBeVisible();
  await scan('2900000000076'); // Omepra strip, Rs 252
  const list = await ipc<{ items: Array<{ id: string; brandName: string }> }>('listProducts', {
    query: 'Omepra',
  });
  const detail = await ipc<
    Record<string, unknown> & { units: Array<{ label: string; pricePaisa: number | null }> }
  >('getProduct', { id: list.data.items[0]!.id });
  const input = detail.data; // extra read-only fields are ignored by the schema
  await ipc('saveProduct', {
    ...input,
    units: detail.data.units.map((u) => (u.label === 'Strip' ? { ...u, pricePaisa: 26_000 } : u)),
  });
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  const alert = page.getByRole('alert').filter({ hasText: 'A price changed' });
  await expect(alert).toContainText('now costs Rs 260.00, not Rs 252.00');
  await alert.getByRole('button', { name: 'Update prices' }).click();
  await expect(page.getByText(/Updated 1 price/)).toBeVisible();
  await expect(billLines().first()).toContainText('260.00');
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(completed()).toContainText(/-000004/);
  await page.keyboard.press('Escape');
});

test('locking keeps the unfinished bill for its cashier only; another cashier works separately', async () => {
  await scan('2900000000076'); // Omepra strip
  await scan('2900000000113'); // Calcivit tube
  await expect(billLines()).toHaveCount(2);
  await lock();

  await signIn(page, 'bilal', 'cashier-pass');
  await expect(page.getByText(/Ayesha Owner has an unfinished bill \(2 lines\)/)).toBeVisible();
  await expect(page.getByText('Scan or search to start a sale')).toBeVisible();
  await scan('2900000000076');
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(completed()).toContainText(/-000005/);
  await expect(completed()).toContainText('Bilal Cashier');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Lock' }).click();

  await signIn(page, 'owner', 'owner-pass-1');
  await expect(page.getByText('Your unfinished bill is back')).toBeVisible();
  await expect(billLines()).toHaveCount(2);
  await expect(billLines().first()).toContainText('Omepra');
});

test('the unfinished bill survives closing and restarting the app', async () => {
  await app.close();
  ({ app, page } = await launchDesktop({ width: 1366, height: 768, userDataDir }));
  await signIn(page, 'owner', 'owner-pass-1');
  await expect(page.getByText('Your unfinished bill is back')).toBeVisible();
  await expect(billLines()).toHaveCount(2);
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(completed()).toContainText(/-000006/);
  const draft = await ipc<{ draft: unknown }>('getCheckoutDraft');
  expect(draft.data.draft).toBeNull();
  // Not paired with the cloud: all six sales (and every other change) wait in the sync journal.
  const sync = await ipc<{ pendingEvents: number; latestSeq: number }>('getSyncStatus');
  expect(sync.data.pendingEvents).toBe(sync.data.latestSeq);
  expect((await ipc<{ total: number }>('listSales', {})).data.total).toBe(6);
});

test('a clock that went back pauses sales until an administrator confirms the time', async () => {
  await app.close();
  // Simulate the PC clock having been ahead earlier (high-water mark one day in the future).
  const db = new DatabaseSync(join(userDataDir, 'data', 'pharmapro.sqlite'));
  db.prepare("UPDATE app_meta SET value = ? WHERE key = 'clock_high_water_utc'").run(
    new Date(Date.now() + 86_400_000).toISOString(),
  );
  db.close();
  ({ app, page } = await launchDesktop({ width: 1366, height: 768, userDataDir }));
  await signIn(page, 'owner', 'owner-pass-1');
  await expect(page.getByRole('alert').filter({ hasText: 'Sales paused' })).toBeVisible();
  await scan('2900000000076');
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await expect(page.getByRole('button', { name: 'Complete sale' })).toBeDisabled();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Check clock…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Check the computer clock' });
  await dialog.getByLabel('What did you check?').fill('Matched mobile phone time');
  await dialog.getByRole('button', { name: 'The clock is correct now' }).click();
  await expect(page.getByText('Sales paused')).toBeHidden();
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(completed()).toContainText(/-000007/);
});
