import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin, signIn, passActivation } from './seed';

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
const nav = (name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const billLines = () => page.getByRole('list', { name: 'Bill lines' }).getByRole('listitem');

test('fresh install asks for the first administrator, then opens checkout', async () => {
  await passActivation(page);
  await expect(
    page.getByRole('heading', { name: 'Create the administrator account' }),
  ).toBeVisible();
  // Validation is shown inline and nothing is created.
  await page.getByRole('button', { name: 'Create administrator and sign in' }).click();
  await expect(page.getByText('Name is required')).toBeVisible();
  await setupAdmin(page);
  await expect(page.getByLabel('Signed in as Ayesha Owner, Administrator')).toBeVisible();
  await expect(page.getByText('No products in the catalog yet')).toBeVisible();
  await expect(search()).toBeFocused();
});

test('renderer stays isolated and the database is migrated to schema v21', async () => {
  const surface = await page.evaluate(() => ({
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
  }));
  const status = await page.evaluate(() =>
    (
      window as unknown as { pharmacy: { getDatabaseStatus: () => Promise<unknown> } }
    ).pharmacy.getDatabaseStatus(),
  );
  expect(status).toMatchObject({ ok: true, data: { state: 'ready', schemaVersion: 21 } });
  expect(surface).toEqual({ require: 'undefined', process: 'undefined' });
  await expect(page.getByTestId('db-status')).toHaveText('Offline ready');
  expect(existsSync(join(userDataDir, 'data', 'pharmapro.sqlite'))).toBe(true);
});

test('admin adds a medicine with units, independent prices and a pack barcode', async () => {
  await nav('Products');
  await page.getByRole('button', { name: 'Add product' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add product' });
  await sheet.getByLabel('Brand name').fill('Paramol');
  await sheet.getByLabel('Strength').fill('500 mg');
  await sheet.getByLabel('Generic name').fill('Paracetamol');
  await sheet.getByLabel('Price per Tablet').fill('3.50');
  await sheet.getByLabel('Strip contains how many tablets').fill('10');
  // Proportional price is offered, never applied automatically (Q-03).
  await expect(sheet.getByRole('button', { name: 'Use Rs 35.00?' })).toBeVisible();
  await expect(sheet.getByLabel('Price per Strip')).toHaveValue('');
  await sheet.getByLabel('Price per Strip').fill('32');
  await sheet.getByRole('button', { name: 'Add pack size' }).click();
  await sheet.getByLabel('Unit 3 name').fill('Box');
  await sheet.getByLabel('Box contains how many tablets').fill('100');
  await sheet.getByLabel('Price per Box').fill('300');
  await sheet.getByLabel('Default selling unit: Strip').check();
  await sheet.getByLabel('Pack size for this barcode').selectOption({ label: 'Box' });
  await sheet.getByLabel('Scan or type a barcode').fill('8964000000011');
  await sheet.getByLabel('Scan or type a barcode').press('Enter');
  await expect(sheet.getByRole('list', { name: 'Barcodes' })).toContainText('8964000000011');
  await sheet.getByRole('button', { name: 'Save product' }).click();
  await expect(sheet).toBeHidden();
  const row = page.getByRole('row', { name: /Paramol 500 mg/ });
  await expect(row).toContainText('Strip Rs 32.00');
  await expect(row).toContainText('Box Rs 300.00');
});

test('the same barcode cannot be given to a second product', async () => {
  await page.getByRole('button', { name: 'Add product' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add product' });
  await sheet.getByLabel('Brand name').fill('Other');
  await sheet.getByLabel('Scan or type a barcode').fill('8964000000011');
  await sheet.getByLabel('Scan or type a barcode').press('Enter');
  await expect(sheet.getByText('Already used by Paramol 500 mg Tablet')).toBeVisible();
  // Save without pack size / price shows inline errors, nothing saved.
  await sheet.getByRole('button', { name: 'Save product' }).click();
  await expect(sheet.getByText('Enter a whole number')).toBeVisible();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await page
    .getByRole('dialog', { name: 'Discard unsaved changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
});

test('admin posts a supplier purchase by scanning, and stock appears by batch', async () => {
  await nav('Suppliers');
  await page.getByRole('button', { name: 'Add supplier' }).click();
  await page.getByLabel('Supplier name').fill('Distributor A');
  await page.getByRole('button', { name: 'Save supplier' }).click();
  await expect(page.getByRole('row', { name: 'Distributor A' })).toBeVisible();

  await nav('Purchases');
  await page.getByRole('button', { name: 'New purchase' }).click();
  await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Distributor A' });
  await page.getByLabel('Invoice no.').fill('INV-1001');
  await page.getByLabel('Add medicine to this purchase').fill('8964000000011');
  await page.getByLabel('Add medicine to this purchase').press('Enter');
  await expect(page.getByLabel('Unit for Paramol 500 mg')).toHaveValue(/.+/);
  await expect(page.getByLabel('Unit for Paramol 500 mg').locator('option:checked')).toHaveText(
    'Box (100)',
  );
  await expect(page.getByLabel('Quantity of Paramol 500 mg')).toBeFocused();
  await page.getByLabel('Quantity of Paramol 500 mg').fill('2');
  await page.getByLabel('Batch number for Paramol 500 mg').fill('b-100');
  await page.getByLabel('Expiry for Paramol 500 mg (MM/YYYY)').fill('12/2027');
  await page.getByLabel('Cost per Box for Paramol 500 mg').fill('250');
  await expect(page.getByText('= 200 tablets')).toBeVisible();
  await page.getByRole('button', { name: 'Review & post' }).click();
  const confirm = page.getByRole('dialog', { name: 'Post this purchase?' });
  await expect(confirm).toContainText('Rs 500.00');
  await confirm.getByRole('button', { name: 'Post purchase' }).click();
  await expect(page.getByRole('dialog', { name: 'Invoice INV-1001' })).toContainText('B-100');
  await page
    .getByRole('dialog', { name: 'Invoice INV-1001' })
    .getByRole('button', { name: 'Close' })
    .last()
    .click();

  await nav('Inventory');
  await expect(page.getByRole('row', { name: /Paramol 500 mg/ })).toContainText('2 Box');
});

test('admin adjusts a batch with a reason; history and audit record it', async () => {
  await page.getByRole('radio', { name: 'By batch' }).click();
  await page.getByRole('button', { name: 'Adjust batch B-100' }).click();
  const dialog = page.getByRole('dialog', { name: 'Adjust stock' });
  await dialog.getByLabel('Quantity').fill('3');
  await dialog.getByLabel('Reason').selectOption('damaged');
  await dialog.getByLabel('Explanation').fill('Crushed strip in delivery');
  await expect(dialog).toContainText('197 tablets');
  await dialog.getByRole('button', { name: 'Remove stock' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'History of batch B-100' }).click();
  const history = page.getByRole('dialog', { name: /batch B-100/ });
  await expect(history).toContainText('Damaged: Crushed strip in delivery');
  await expect(history).toContainText('Purchase');
  await history.getByRole('button', { name: 'Close' }).last().click();

  await nav('Settings');
  await page.getByRole('button', { name: 'Activity log' }).click();
  await expect(page.getByRole('table', { name: 'Activity log' })).toContainText(
    'Adjusted Paramol 500 mg Tablet batch B-100',
  );
  await expect(page.getByRole('table', { name: 'Activity log' })).toContainText(
    'Posted purchase INV-1001',
  );
});

test('checkout looks up the real catalog by barcode and name, still read-only', async () => {
  await page.keyboard.press('F2');
  await expect(search()).toBeFocused();
  await search().fill('8964000000011');
  await search().press('Enter');
  await expect(billLines()).toHaveCount(1);
  await expect(billLines().first()).toContainText('Box · 100 tablets');
  await search().fill('paracetamol');
  await expect(page.getByRole('option').first()).toContainText('Paramol');
  await search().press('Enter');
  await expect(billLines()).toHaveCount(2);
  await expect(billLines().nth(1)).toContainText('Strip');
  await search().fill('4006381333931');
  await search().press('Enter');
  await expect(page.getByText('Barcode not found', { exact: true })).toBeVisible();
  await page.keyboard.press('F4');
  await expect(page.getByRole('button', { name: 'Complete sale' })).toBeDisabled();
  await page.keyboard.press('Escape');
  // Stock is untouched by the bill: 197 tablets remain.
  await nav('Inventory');
  await expect(page.getByRole('row', { name: /Paramol 500 mg/ })).toContainText(
    '1 Box, 9 Strip, 7 Tablet',
  );
});

test('stray typing goes to search; shortcuts dialog returns focus', async () => {
  await page.keyboard.press('F2');
  await page.getByRole('heading', { name: 'Current bill' }).click();
  await page.keyboard.type('para');
  await expect(search()).toHaveValue('para');
  await page.keyboard.press('F1');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search()).toBeFocused();
  await search().press('Escape');
});

test('cashier can sign in and look up stock but cannot change anything', async () => {
  await nav('Settings');
  await page.getByRole('button', { name: 'Users & roles' }).click();
  await page.getByRole('button', { name: 'Add user' }).click();
  const add = page.getByRole('dialog', { name: 'Add user' });
  await add.getByLabel('Full name').fill('Bilal Cashier');
  await add.getByLabel('Username').fill('bilal');
  await add.getByLabel('Password', { exact: true }).fill('cashier-pass');
  await add.getByLabel('Confirm password').fill('cashier-pass');
  await add.getByRole('button', { name: 'Add user' }).click();
  await expect(page.getByRole('table', { name: 'Users' })).toContainText('Bilal Cashier');

  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Screen locked' })).toBeVisible();
  await page.getByLabel('Username').fill('bilal');
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Username or password is incorrect.')).toBeVisible();
  await signIn(page, 'bilal', 'cashier-pass');
  await expect(page.getByLabel('Signed in as Bilal Cashier, Cashier')).toBeVisible();

  await nav('Products');
  await expect(page.getByRole('button', { name: 'Add product' })).toHaveCount(0);
  await expect(page.getByText('Viewing only — administrator edits products')).toBeVisible();
  await nav('Inventory');
  await page.getByRole('radio', { name: 'By batch' }).click();
  await expect(page.getByRole('button', { name: 'Adjust batch B-100' })).toHaveCount(0);

  // Even a hand-crafted IPC call from the renderer is refused by the main process.
  const r = await page.evaluate(() =>
    (window as unknown as { pharmacy: Record<string, (i?: unknown) => Promise<unknown>> }).pharmacy
      .saveSupplier!({
      id: crypto.randomUUID(),
      name: 'Sneaky',
      contactPerson: '',
      phone: '',
      address: '',
      notes: '',
      isActive: true,
    }),
  );
  expect(r).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
});

test('data survives a restart; sign-in is required again', async () => {
  await app.close();
  ({ app, page } = await launchDesktop({ width: 1366, height: 768, userDataDir }));
  await expect(page.getByRole('heading', { name: 'Sign in to start a shift' })).toBeVisible();
  await signIn(page, 'owner', 'owner-pass-1');
  await nav('Purchases');
  await expect(page.getByRole('row', { name: /INV-1001/ })).toBeVisible();
});
