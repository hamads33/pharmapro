import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { passActivation, seedCatalog, setupAdmin, signIn } from './seed';

/**
 * M6B on ONE Linux machine (two real app instances, real TLS over 127.0.0.1): the main counter
 * turns on counter connections and shows a pairing code; a fresh PC joins as counter 2, opens a
 * shift and sells; the sale is recorded once, in the main counter's database. Not a Windows LAN
 * test: the two-PC Windows scenarios L-01…L-08 are listed in docs/M6_DEPLOYMENT_OPTION_A.md.
 */
test.setTimeout(180_000);
const PORT = String(47_900 + Math.floor(Math.random() * 90));
const env = { PHARMAPRO_INSECURE_SECRET_STORE: '1', PHARMAPRO_LAN_PORT: PORT };
const apps: ElectronApplication[] = [];
test.afterEach(async () => {
  for (const a of apps.splice(0)) await a.close().catch(() => undefined);
});

const api = (page: Page, method: string, input?: unknown) =>
  page.evaluate(
    async ([m, i]) =>
      (window as unknown as { pharmacy: Record<string, (x?: unknown) => Promise<unknown>> })
        .pharmacy[m as string]!(i),
    [method, input] as const,
  ) as Promise<{
    ok: boolean;
    data?: Record<string, unknown>;
    error?: { code: string; message: string };
  }>;

async function settings(page: Page, name: string) {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name })
    .click();
}

test('a second PC pairs with the main counter, opens a shift and sells through it', async () => {
  // --- Main counter ---
  const main = await launchDesktop({ env });
  apps.push(main.app);
  await setupAdmin(main.page);
  await seedCatalog(main.page);
  await settings(main.page, 'Organization & branch');
  const panel = main.page.getByTestId('counter-connections');
  await panel.getByRole('button', { name: 'Turn on counter connections' }).click();
  await expect(main.page.getByTestId('lan-status')).toContainText(`port ${PORT}`);
  await panel.getByLabel('Counter no.').fill('2');
  await panel.getByLabel('Name').fill('Counter 2');
  await panel.getByRole('button', { name: 'Add counter' }).click();
  await panel.getByRole('button', { name: 'Show pairing code' }).click();
  const code = (await main.page.getByTestId('pairing-code').textContent())!.trim();
  expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);

  // --- A fresh PC joins as counter 2 ---
  const dir = mkdtempSync(join(tmpdir(), 'pharmapro-counter2-'));
  let c2 = await launchDesktop({ env, userDataDir: dir });
  apps.push(c2.app);
  await passActivation(c2.page);
  await c2.page.getByText('Is this an extra checkout PC?').click();
  const joinForm = c2.page.getByTestId('join-branch');
  await joinForm.getByLabel('Main counter address').fill(`127.0.0.1:${PORT}`);
  await joinForm.getByLabel('Pairing code').fill(code);
  await joinForm.getByRole('button', { name: 'Connect this PC as a counter' }).click();
  await expect(c2.page.getByText('Connected to the main counter')).toBeVisible({ timeout: 30_000 });
  // The app restarts itself in counter mode; here the test restarts it with the same data folder.
  await c2.app.close().catch(() => undefined);
  apps.splice(apps.indexOf(c2.app), 1);
  c2 = await launchDesktop({ env, userDataDir: dir });
  apps.push(c2.app);
  await signIn(c2.page, 'owner', 'owner-pass-1');
  await expect(c2.page.getByTestId('branch-connection')).toContainText('Main counter connected');
  await expect(c2.page.getByTestId('db-status')).toContainText(
    'branch records on the main counter',
  );
  const updates = await api(c2.page, 'getUpdateStatus');
  expect(updates.ok, JSON.stringify(updates.error)).toBe(true);
  expect(updates.data).toMatchObject({ role: 'client', mode: 'disabled', state: 'disabled' });

  // A LAN counter must open a shift before selling.
  const lookup = await api(c2.page, 'checkoutLookup', { query: 'Paramol' });
  const product = (lookup.data as { items?: Array<Record<string, unknown>> }).items?.[0] as {
    id: string;
    units: Array<{ id: string; pricePaisa: number }>;
  };
  expect(product).toBeTruthy();
  const unit = product.units[0]!;
  const sale = {
    saleId: crypto.randomUUID(),
    lines: [
      { productId: product.id, unitId: unit.id, quantity: 1, unitPricePaisa: unit.pricePaisa },
    ],
    payment: { method: 'cash', tenderedPaisa: unit.pricePaisa },
    expectedTotalPaisa: unit.pricePaisa,
  };
  const refused = await api(c2.page, 'completeSale', sale);
  expect(refused.error?.message).toMatch(/Open a shift/);

  await settings(c2.page, 'Shift & cash drawer');
  await c2.page.getByLabel('Cash in the drawer now (Rs)').fill('1000');
  await c2.page.getByRole('button', { name: 'Open my shift' }).click();
  await expect(c2.page.getByTestId('shift-summary')).toContainText('Counter 2');

  const sold = await api(c2.page, 'completeSale', sale);
  expect(sold.ok, JSON.stringify(sold.error)).toBe(true);
  // Recorded once, in the MAIN counter's database, with the branch-wide receipt sequence.
  const onMain = await api(main.page, 'getSale', { id: sale.saleId });
  expect(onMain.data?.['receiptNo']).toBe(sold.data?.['receiptNo']);
  // Things outside checkout are done on the main counter.
  const purchases = await api(c2.page, 'listSuppliers', { query: '', limit: 10 });
  expect(purchases.error?.message).toMatch(/done on the main counter/);

  // The main counter turns connections off: counter 2 pauses sales, records nothing locally.
  await main.page
    .getByTestId('counter-connections')
    .getByRole('button', { name: 'Turn off counter connections' })
    .click();
  const paused = await api(c2.page, 'completeSale', { ...sale, saleId: crypto.randomUUID() });
  expect(paused.error?.code).toBe('UNAVAILABLE');
  await expect(c2.page.getByTestId('branch-connection')).toContainText('unreachable', {
    timeout: 20_000,
  });
});
