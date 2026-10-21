import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

/**
 * M2B-2 walkthrough on the real built app (SIMULATED printer): find receipt → choose quantity →
 * reason → condition → admin authorisation → confirm the amount → saved → return receipt.
 * Checks that returned stock is not sellable, that quantities already returned are enforced, and
 * that a cashier needs an administrator's credentials.
 */
test.describe.configure({ mode: 'serial' });

const SIM = 'PharmaPro Simulated Receipt Printer';
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  ({ app, page } = await launchDesktop({
    width: 1366,
    height: 768,
    env: {
      PHARMAPRO_SIMULATED_PRINTER: '1',
      PHARMAPRO_E2E_HOOKS: '1',
      PHARMAPRO_PRINT_TIMEOUT_MS: '1500',
    },
  }));
});
test.afterAll(async () => {
  await app?.close();
});

const printed = () =>
  app.evaluate(() =>
    (
      globalThis as unknown as { __pharmaproPrinter: { printed: Array<{ html: string }> } }
    ).__pharmaproPrinter.printed.map((p) => p.html),
  );
const ipc = <T>(method: string, input?: unknown) =>
  page.evaluate(
    async ([m, i]) =>
      (window as unknown as { pharmacy: Record<string, (x?: unknown) => Promise<unknown>> })
        .pharmacy[m as string]!(i),
    [method, input] as const,
  ) as Promise<{ ok: boolean; data: T }>;
const nav = (name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const tab = (name: RegExp | string) =>
  page.getByRole('radiogroup', { name: 'Returns view' }).getByRole('radio', { name }).click();
const search = () => page.locator('#medicine-search');
const onHand = async () =>
  (await ipc<{ items: Array<{ onHandBase: number }> }>('listProductStock', {})).data.items.reduce(
    (s, i) => s + i.onHandBase,
    0,
  );
const itemsTable = () => page.getByRole('region', { name: 'Items to return' });

async function sell(codes: string[]) {
  await page.keyboard.press('F2');
  for (const code of codes) {
    await search().fill(code);
    await search().press('Enter');
  }
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(page.getByRole('complementary', { name: 'Sale completed' })).toBeVisible();
  await page.keyboard.press('Escape');
}
async function openReceipt(receiptSuffix: string) {
  await nav('Returns');
  await tab('New return');
  await page.getByRole('button', { name: new RegExp(`-${receiptSuffix}`) }).click();
  await expect(itemsTable()).toBeVisible();
}

test('set up: administrator, catalog, cashier, simulated printer, one sale', async () => {
  await setupAdmin(page);
  await seedCatalog(page);
  expect(
    (
      await ipc('createUser', {
        username: 'bilal',
        displayName: 'Bilal Cashier',
        role: 'cashier',
        password: 'cashier-pass',
        confirmPassword: 'cashier-pass',
      })
    ).ok,
  ).toBe(true);
  const setup = await ipc<{ settings: Record<string, unknown> }>('getPrinterSetup');
  expect(
    (
      await ipc('savePrinterSettings', {
        ...(setup.data.settings as object),
        printerName: SIM,
        autoPrint: true,
      })
    ).ok,
  ).toBe(true);
  await sell(['2900000000076', '2900000000076', '2900000000113']);
});

test('an administrator refunds part of a sale after confirming the amount; stock is quarantined, not sellable', async () => {
  const stockBefore = await onHand();
  await openReceipt('000001');
  const rows = itemsTable().locator('tbody');
  await expect(rows).toHaveCount(2);
  const first = rows.first();
  await first.getByRole('textbox').fill('1');
  await expect(first.getByLabel('Condition of what came back')).toBeVisible();
  await first.getByLabel('Condition of what came back').selectOption('sealed_intact');
  await expect(page.getByRole('button', { name: 'Review return' })).toBeDisabled();
  await expect(page.getByText(/To continue: choose a reason/)).toBeVisible();
  await page.getByLabel('Reason').selectOption('changed_mind');
  await page.getByLabel('What happened').fill('Bought twice by mistake');
  await expect(page.getByText(/You \(Ayesha Owner\) authorise this return/)).toBeVisible();
  const refund = (await page.getByTestId('refund-total').textContent())!;
  expect(refund).toMatch(/^Rs\s*[1-9]/);

  await page.getByRole('button', { name: 'Review return' }).click();
  const confirm = page.getByRole('dialog', { name: /Refund Rs .* in cash\?/ });
  await expect(confirm).toContainText('not put back on sale');
  // Going back changes nothing.
  await confirm.getByRole('button', { name: 'Go back' }).click();
  expect((await ipc<{ total: number }>('listReturns', {})).data.total).toBe(0);
  await page.getByRole('button', { name: 'Review return' }).click();
  await page.getByRole('button', { name: /^Refund Rs/ }).click();

  const saved = page.getByRole('region', { name: 'Return saved' });
  await expect(saved).toContainText(/Return [0-9A-F]{4}-R000001 saved/);
  await expect(saved).toContainText('Pay the customer');
  await expect(saved).toContainText(refund.trim());
  await expect(saved).toContainText('Held for inspection');
  await expect(saved.getByText('Return receipt: sent to printer')).toBeVisible();
  const last = (await printed()).at(-1)!;
  expect(last).toContain('RETURN · CASH REFUND');
  expect(last).toContain('-000001');
  // Returned medicine is not sellable stock.
  expect(await onHand()).toBe(stockBefore);
  expect((await ipc<{ total: number }>('listSales', {})).data.total).toBe(1);
});

test('already-returned quantities are shown and enforced', async () => {
  await page.getByRole('button', { name: 'Start another return' }).click();
  await page.getByRole('button', { name: /-000001/ }).click();
  const first = itemsTable().locator('tbody').first();
  await expect(first).toContainText('1 returned');
  await expect(page.getByText(/Earlier returns:/)).toContainText('-R000001');
  await first.getByRole('textbox').fill('5');
  await expect(first.getByText('Only 1 can still be returned')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review return' })).toBeDisabled();
  await page.getByRole('button', { name: 'Change receipt' }).click();
});

test('a cashier needs an administrator to authorise; a wrong password saves nothing', async () => {
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await signIn(page, 'bilal', 'cashier-pass');
  await openReceipt('000001');
  const second = itemsTable().locator('tbody').nth(1);
  await second.getByRole('textbox').fill('1');
  await second.getByLabel('Condition of what came back').selectOption('damaged');
  await second.getByLabel('What happens to it now').selectOption('dispose');
  await page.getByLabel('Reason').selectOption('damaged_or_defective');
  await page.getByLabel('What happened').fill('Bottle cracked');
  await expect(page.getByText(/an administrator must sign/)).toBeVisible();
  await page.getByLabel('Administrator username').fill('owner');
  await page.getByLabel('Administrator password').fill('wrong-pass');
  await page.getByRole('button', { name: 'Review return' }).click();
  await page.getByRole('button', { name: /^Refund Rs/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: /password|incorrect/i })).toBeVisible();
  expect((await ipc<{ total: number }>('listReturns', {})).data.total).toBe(1);

  await page.getByLabel('Administrator password').fill('owner-pass-1');
  await page.getByRole('button', { name: 'Review return' }).click();
  await page.getByRole('button', { name: /^Refund Rs/ }).click();
  const saved = page.getByRole('region', { name: 'Return saved' });
  await expect(saved).toContainText(/R000002 saved/);
  await expect(saved).toContainText('authorised by Ayesha Owner');
  await expect(saved).toContainText('Disposed');

  // Cashiers can see returned stock but cannot decide on it.
  await tab(/Returned stock/);
  await page.getByRole('row').nth(1).click();
  await expect(
    page.getByText('An administrator decides what happens to returned stock'),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await signIn(page, 'owner', 'owner-pass-1');
});

test('returned stock: release is off by default; an administrator disposes with a note', async () => {
  await nav('Returns');
  await tab(/Returned stock · 1/);
  await expect(page.getByText('Returned medicine is never put back on sale')).toBeVisible();
  await page.getByRole('row').nth(1).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Cannot be released to sale');
  await expect(sheet.getByRole('radio', { name: 'Release to sellable stock' })).toHaveCount(0);
  await sheet.getByLabel('Note').fill('Destroyed per SOP');
  await sheet.getByRole('button', { name: 'Record: dispose' }).click();
  await expect(page.getByText('Decision recorded.')).toBeVisible();
  await expect(sheet).toBeHidden();
  expect(
    (
      await ipc<{ items: Array<{ dispositions: Array<{ note: string }> }> }>('listQuarantine', {
        filter: 'all',
      })
    ).data.items.flatMap((l) => l.dispositions.map((d) => d.note)),
  ).toContain('Destroyed per SOP');
  await expect(page.getByText('No returned stock waiting')).toBeVisible();
});

test('saved returns and the sale record show the returns; the return receipt can be reprinted', async () => {
  await tab('Saved returns');
  await expect(page.getByRole('row', { name: /R000002/ })).toContainText('Cash refund');
  await page.getByRole('row', { name: /R000001/ }).click();
  const sheet = page.getByRole('dialog', { name: /Return .*-R000001/ });
  await sheet.getByRole('button', { name: 'Reprint return receipt' }).click();
  await expect(sheet).toContainText('Reprint · copy 2');
  expect((await printed()).at(-1)).toContain('REPRINT · COPY 2');
  await sheet.getByRole('button', { name: 'Close' }).last().click();

  await nav('Sales');
  await page.getByRole('row', { name: /Receipt .*-000001/ }).click();
  const sale = page.getByRole('dialog', { name: /Receipt .*-000001/ });
  await expect(sale).toContainText('Returns against this sale');
  await expect(sale).toContainText('R000002');
  await sale.getByRole('button', { name: 'Close' }).last().click();
  expect(
    (await ipc<{ returnsProblems: string[]; mismatches: unknown[] }>('checkStockIntegrity')).data,
  ).toMatchObject({ returnsProblems: [], mismatches: [] });
});
