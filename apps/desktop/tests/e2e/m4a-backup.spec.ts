import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

/**
 * M4A backup, restore and readiness on the real built app with a real file-backed database.
 * The restart that applies a restore is done by closing and relaunching the app on the same
 * user-data folder (what "Restart now and restore" does). Screenshots → docs/screenshots/m4a-desktop.
 */
test.describe.configure({ mode: 'serial' });
const OUT = resolve(import.meta.dirname, '../../../../docs/screenshots/m4a-desktop');
const SIZES = [
  { name: '1024x640', width: 1024, height: 640 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

let app: ElectronApplication;
let page: Page;
let userDataDir = '';

const nav = (name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const settings = async (name: string) => {
  await nav('Settings');
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name })
    .click();
};
const shot = async (state: string) => {
  if (process.env['SCREENSHOTS'] !== '1') return;
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(250);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${state} ${size.name}: horizontal scroll`,
    ).toBe(0);
    await page.screenshot({ path: `${OUT}/${size.name}-${state}.png` });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
};
async function sell() {
  await page.keyboard.press('F2');
  await page.locator('#medicine-search').fill('2900000000076');
  await page.locator('#medicine-search').press('Enter');
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(page.getByRole('complementary', { name: 'Sale completed' })).toBeVisible();
  await page.keyboard.press('Escape');
}
async function salesCount(): Promise<number> {
  await nav('Sales');
  await expect(page.getByRole('heading', { name: 'Sales history' })).toBeVisible();
  const rows = page.getByRole('table').first().getByRole('row');
  // Count only once the list has loaded (the "Loading…" placeholder is a row too).
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(rows.nth(1)).toBeVisible();
  return (await rows.count()) - 1;
}
async function relaunch() {
  await app.close();
  ({ app, page } = await launchDesktop({ width: 1366, height: 768, userDataDir }));
}

test.beforeAll(async () => {
  ({ app, page, userDataDir } = await launchDesktop({ width: 1366, height: 768 }));
});
test.afterAll(async () => {
  await app?.close();
});

test('an administrator backs up, restore-tests the backup and sees honest readiness', async () => {
  await setupAdmin(page);
  await seedCatalog(page);
  await sell();
  await sell();
  await settings('Backup');
  await expect(page.getByTestId('backup-status')).toContainText('Never');
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByText('Backup saved and checked.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('list', { name: 'Backups' })).toContainText('2 sales');
  await page.getByRole('button', { name: 'Test restore of the newest backup' }).click();
  await expect(page.getByTestId('backup-status')).toContainText(/Restore tested\s*Yes/, {
    timeout: 20_000,
  });
  await shot('01-backup');

  await settings('Diagnostics');
  await page.getByRole('button', { name: 'Run checks' }).click();
  const list = page.getByTestId('readiness');
  await expect(list.locator('[data-state="passed"]')).toContainText(['Local database']);
  await expect(list.locator('li', { hasText: 'Backup restoration' })).toHaveAttribute(
    'data-state',
    'passed',
  );
  await expect(list.locator('li', { hasText: 'Production deployment' })).toHaveAttribute(
    'data-state',
    'prohibited',
  );
  await expect(list.locator('li', { hasText: 'Barcode scanner' })).toHaveAttribute(
    'data-state',
    'hardware_unverified',
  );
  await expect(list.locator('li', { hasText: 'Receipt printer' })).toHaveAttribute(
    'data-state',
    'hardware_unverified',
  );
  await expect(list.locator('li', { hasText: 'Windows installation' })).toHaveAttribute(
    'data-state',
    'windows_pending',
  );
  await expect(list.locator('li', { hasText: 'HTTPS staging' })).toHaveAttribute(
    'data-state',
    'unverified',
  );
  await shot('02-readiness');
});

test('a restore is authorised by a backup administrator, applied at restart and keeps checkout working', async () => {
  await sell(); // a third sale that the backup does not contain
  expect(await salesCount()).toBe(3);
  await settings('Backup');
  await page.getByRole('button', { name: 'Restore…' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
  await dialog.getByLabel('Administrator user name (as in the backup)').fill('owner');
  await dialog.getByLabel('Password').fill('wrong password');
  await dialog.getByLabel('Type RESTORE to confirm').fill('RESTORE');
  await dialog.getByRole('button', { name: 'Restore at next start' }).click();
  await expect(dialog.getByRole('alert')).toContainText('administrator');
  await dialog.getByLabel('Password').fill('owner-pass-1');
  await dialog.getByRole('button', { name: 'Restore at next start' }).click();
  await expect(page.getByText(/is waiting for a restart/)).toBeVisible({ timeout: 20_000 });
  await shot('03-restore-waiting');
  // Nothing changed yet.
  expect(await salesCount()).toBe(3);
  await relaunch();
  await signIn(page, 'owner', 'owner-pass-1');
  expect(await salesCount()).toBe(2);
  await sell();
  expect(await salesCount()).toBe(3);
  await settings('Backup');
  await expect(page.getByText(/was restored/)).toContainText('replaced-databases');
});

test('a damaged database stops the app safely and can be restored without signing in', async () => {
  await app.close();
  const dbFile = join(userDataDir, 'data', 'pharmapro.sqlite');
  const bytes = readFileSync(dbFile);
  for (let i = 4096 * 2; i < 4096 * 2 + 3000; i++) bytes[i] = 0x5a;
  writeFileSync(dbFile, bytes);
  ({ app, page } = await launchDesktop({ width: 1366, height: 768, userDataDir }));
  await expect(page.getByText('Behtreen POS cannot start')).toBeVisible();
  await expect(page.getByRole('alert').first()).toContainText(/damaged|could not be opened/);
  await expect(page.getByRole('list', { name: 'Backups' })).toBeVisible();
  await shot('04-damaged-database');
  await page.getByRole('button', { name: 'Restore…' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
  await dialog.getByLabel('Administrator user name (as in the backup)').fill('owner');
  await dialog.getByLabel('Password').fill('owner-pass-1');
  await dialog.getByLabel('Type RESTORE to confirm').fill('RESTORE');
  await dialog.getByRole('button', { name: 'Restore at next start' }).click();
  await expect(page.getByText(/is waiting for a restart/)).toBeVisible({ timeout: 20_000 });
  await relaunch();
  await signIn(page, 'owner', 'owner-pass-1');
  expect(await salesCount()).toBeGreaterThanOrEqual(2);
});
