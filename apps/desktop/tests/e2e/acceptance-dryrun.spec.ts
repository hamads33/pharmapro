import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

/**
 * Windows acceptance DRY RUN on one machine (W-05 power loss, plus POS screenshots).
 * The app is killed with SIGKILL (no clean shutdown, like pulling the plug) at different moments
 * during "Complete sale", restarted on the same data folder, and the database is checked:
 * integrity OK, each sale saved exactly once or not at all, stock balances = movement ledger,
 * and stock removed by sales = units on saved sales.
 * Real Windows power loss also involves the disk cache; that still needs W-05 on a real PC.
 */
test.setTimeout(300_000);
const SHOTS = '/home/user/pharmapro/docs/screenshots/pos-2026-11-03';

function audit(userDataDir: string) {
  const db = new DatabaseSync(join(userDataDir, 'data', 'pharmapro.sqlite'), { readOnly: true });
  const one = (sql: string) =>
    Object.values(db.prepare(sql).get() as Record<string, number>)[0] as number;
  const r = {
    integrity: (db.prepare('PRAGMA integrity_check').get() as { integrity_check: string })
      .integrity_check,
    sales: one('SELECT count(*) FROM sales'),
    soldBase: one('SELECT coalesce(sum(base_quantity), 0) FROM sale_items'),
    onHand: one('SELECT coalesce(sum(quantity_base), 0) FROM stock_balances'),
    ledger: one('SELECT coalesce(sum(quantity_base), 0) FROM stock_movements'),
    soldByMovements: one(
      "SELECT coalesce(-sum(quantity_base), 0) FROM stock_movements WHERE kind = 'sale'",
    ),
    orphanItems: one(
      'SELECT count(*) FROM sale_items i LEFT JOIN sales s ON s.id = i.sale_id WHERE s.id IS NULL',
    ),
  };
  db.close();
  return r;
}

test('power loss during Complete sale: never half a sale, stock always consistent', async () => {
  const launched = await launchDesktop({ width: 1366, height: 768 });
  const { userDataDir } = launched;
  let { app, page } = launched;
  await setupAdmin(page);
  await seedCatalog(page);
  const results: Array<ReturnType<typeof audit> & { delayMs: number }> = [];
  for (const delayMs of [0, 15, 400]) {
    await page.keyboard.press('F2');
    const s = page.locator('#medicine-search');
    await s.fill('Paramol 500');
    await page.waitForTimeout(500);
    await s.press('Enter');
    await page.waitForTimeout(300);
    if (delayMs === 0) await page.screenshot({ path: join(SHOTS, '1366-sale-bill.png') });
    await page.keyboard.press('F4');
    await page.getByLabel('Cash received').fill('1000');
    if (delayMs === 0) await page.screenshot({ path: join(SHOTS, '1366-payment.png') });
    const pid = app.process().pid!;
    await page.getByRole('button', { name: 'Complete sale' }).click({ noWaitAfter: true });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    process.kill(pid, 'SIGKILL'); // the "plug is pulled"
    await app.close().catch(() => undefined);
    const a = audit(userDataDir);
    results.push({ ...a, delayMs });
    ({ app, page } = await launchDesktop({ width: 1366, height: 768, userDataDir }));
    await signIn(page, 'owner', 'owner-pass-1');
  }
  console.info('POWER_LOSS_RESULTS', JSON.stringify(results));
  for (const r of results) {
    expect(r.integrity).toBe('ok');
    expect(r.orphanItems).toBe(0);
    expect(r.onHand).toBe(r.ledger); // balances match the movement ledger
    expect(r.soldByMovements).toBe(r.soldBase); // every saved sale moved stock exactly once
  }
  // Sales only ever increase by whole sales (0 or 1 per attempt).
  expect(results.at(-1)!.sales).toBeLessThanOrEqual(3);
  // After restart the app works normally: a clean sale completes.
  await page.keyboard.press('F2');
  await page.locator('#medicine-search').fill('Paramol 500');
  await page.waitForTimeout(500);
  await page.locator('#medicine-search').press('Enter');
  await page.keyboard.press('F4');
  await page.getByLabel('Cash received').fill('1000');
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByText(/Sale saved|Receipt/i).first()).toBeVisible();
  await page.screenshot({ path: join(SHOTS, '1366-sale-complete.png') });
  for (const n of ['Sales', 'Products', 'Inventory', 'Reports']) {
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: n, exact: true })
      .click();
    await page.waitForTimeout(800);
    await page.mouse.move(700, 3);
    await page.screenshot({ path: join(SHOTS, `1366-${n.toLowerCase()}.png`) });
  }
  await app.close();
  const final = audit(userDataDir);
  expect(final.integrity).toBe('ok');
  expect(final.onHand).toBe(final.ledger);
  expect(final.soldByMovements).toBe(final.soldBase);
});
