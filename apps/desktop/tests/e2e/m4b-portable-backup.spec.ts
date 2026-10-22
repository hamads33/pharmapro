import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn, passActivation } from './seed';

/**
 * M4B (Q-68, Q-69): an encrypted second copy on a "USB drive" folder, then a BRAND-NEW
 * installation (empty user-data folder, never set up) imports it with the passphrase from the
 * first-run screen and restores it. Real built app, real files. Screenshots → docs/screenshots/m4b-desktop.
 */
test.describe.configure({ mode: 'serial' });
const OUT = resolve(import.meta.dirname, '../../../../docs/screenshots/m4b-desktop');
const PASS = 'blue mango river 42';
// A separate device stands in for the USB drive, so the redundancy check sees a different disk:
// PHARMAPRO_E2E_SECOND_DISK (Windows CI: the runner's D: drive, while app data is on C:), else
// tmpfs at /dev/shm. On a single-disk machine the app (correctly) refuses to call the copy
// redundant and this test reports it.
const usbRoot =
  process.env['PHARMAPRO_E2E_SECOND_DISK'] ?? (existsSync('/dev/shm') ? '/dev/shm' : tmpdir());
const usb = join(mkdtempSync(join(usbRoot, 'pharmapro-usb-')), 'PharmaPro backups');
mkdirSync(usb);

let app: ElectronApplication;
let page: Page;

const nav = (name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const shot = async (name: string) => {
  if (process.env['SCREENSHOTS'] !== '1') return;
  for (const s of [
    { n: '1024x640', w: 1024, h: 640 },
    { n: '1366x768', w: 1366, h: 768 },
  ]) {
    await page.setViewportSize({ width: s.w, height: s.h });
    await page.waitForTimeout(200);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${name} ${s.n}: horizontal scroll`,
    ).toBe(0);
    await page.screenshot({ path: `${OUT}/${s.n}-${name}.png` });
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

test.afterAll(async () => {
  await app?.close();
});

test('the pharmacy PC writes an encrypted, verified copy to the USB folder', async () => {
  // Linux has no DPAPI: the clearly-labelled development store stands in (packaged builds refuse it).
  ({ app, page } = await launchDesktop({
    width: 1366,
    height: 768,
    env: { PHARMAPRO_INSECURE_SECRET_STORE: '1' },
  }));
  await setupAdmin(page);
  await seedCatalog(page);
  await sell();
  await sell();
  await sell();
  await nav('Settings');
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'Backup' })
    .click();
  await page.getByLabel('Extra copy to folder (optional)').fill(usb);
  await page.getByRole('button', { name: 'Save backup settings' }).click();
  await page.getByLabel('Your password').fill('owner-pass-1');
  await page.getByLabel('New recovery passphrase (at least 12 characters)').fill(PASS);
  await page.getByLabel('Repeat the passphrase').fill(PASS);
  await page.getByRole('button', { name: 'Set passphrase' }).click();
  await expect(page.getByText('Copies to the extra folder are now encrypted.')).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByText('Backup saved and checked.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('backup-status')).toContainText(
    /Second copy\s*Verified .*encrypted/,
  );
  expect(readdirSync(usb).filter((f) => f.endsWith('.ppbak'))).toHaveLength(1);
  expect(readdirSync(usb).filter((f) => f.endsWith('.sqlite'))).toHaveLength(0);
  await shot('01-encrypted-copy');
  await app.close();
});

test('a brand-new installation restores it from the first-run screen with the passphrase', async () => {
  ({ app, page } = await launchDesktop({ width: 1366, height: 768 }));
  await passActivation(page);
  await expect(
    page.getByRole('heading', { name: 'Create the administrator account' }),
  ).toBeVisible();
  await page.getByText('Moving from another computer? Restore a backup instead').click();
  const imp = page.getByTestId('import-encrypted');
  await imp.locator('summary').click();
  await imp.getByLabel('Backup file (.ppbak)').fill(join(usb, readdirSync(usb)[0]!));
  await imp.getByLabel('Recovery passphrase').fill('the wrong passphrase');
  await imp.getByRole('button', { name: 'Import backup' }).click();
  await expect(imp.getByRole('alert')).toContainText('not correct');
  await imp.getByLabel('Recovery passphrase').fill(PASS);
  await imp.getByRole('button', { name: 'Import backup' }).click();
  await expect(imp.getByRole('status')).toContainText('Imported', { timeout: 30_000 });
  await shot('02-new-pc-import');
  await page.getByRole('button', { name: 'Restore…' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
  await dialog.getByLabel('Administrator user name (as in the backup)').fill('owner');
  await dialog.getByLabel('Password').fill('owner-pass-1');
  await dialog.getByLabel('Type RESTORE to confirm').fill('RESTORE');
  await dialog.getByRole('button', { name: 'Restore at next start' }).click();
  await expect(page.getByText(/is waiting for a restart/)).toBeVisible({ timeout: 30_000 });
  const userDataDir = (await app.evaluate(({ app: a }) => a.getPath('userData'))) as string;
  await app.close();
  ({ app, page } = await launchDesktop({ width: 1366, height: 768, userDataDir }));
  await signIn(page, 'owner', 'owner-pass-1');
  await nav('Sales');
  await expect(page.getByRole('heading', { name: 'Sales history' })).toBeVisible();
  await expect(page.getByRole('table').first().getByRole('row')).toHaveCount(4); // header + 3 sales
});
