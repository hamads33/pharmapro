import { expect, test } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin, signIn } from './seed';

/** Remember me, the administrator recovery phrase, and the roles & permissions screen. */
test.setTimeout(120_000);
let app: ElectronApplication | undefined;
test.afterEach(async () => {
  await app?.close().catch(() => undefined);
});

test('administrator resets a forgotten password with the recovery phrase; username is remembered', async () => {
  const d = await launchDesktop({ env: { PHARMAPRO_INSECURE_SECRET_STORE: '1' } });
  app = d.app;
  const page = d.page;
  await setupAdmin(page);
  const settings = page.getByRole('navigation', { name: 'Main' });
  await settings.getByRole('button', { name: 'Settings', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'My account' })
    .click();
  await page.getByRole('button', { name: 'Create recovery phrase' }).click();
  const phrase = (await page.getByTestId('recovery-phrase').textContent())!.trim();
  expect(phrase).toMatch(/^([2-9A-Z]{4}-){5}[2-9A-Z]{4}$/);
  await page.getByRole('button', { name: 'I have written it down' }).click();
  await expect(page.getByRole('button', { name: 'Replace recovery phrase' })).toBeVisible();

  // Roles & permissions screen.
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'Users & roles' })
    .click();
  const matrix = page.getByTestId('permission-matrix');
  await expect(matrix).toBeVisible();
  await expect(
    matrix.getByLabel('Cashier, Add or edit products and prices: not allowed'),
  ).toBeVisible();

  // Sign out, then sign in with "Remember me".
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await page.getByLabel('Username').fill('owner');
  await page.getByLabel('Password', { exact: true }).fill('owner-pass-1');
  await page.getByLabel('Remember me on this PC').check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.getByLabel('Username')).toHaveValue('owner');

  // Forgot password → recovery phrase.
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByRole('button', { name: 'Owner without a recovery phrase?' }).click();
  await expect(page.getByText(/contact already on file/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set new password' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to recovery phrase' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Administrator username').clear();
  await dialog.getByLabel('New username (optional)').fill('recovered-owner');
  await dialog.getByLabel('Recovery phrase').fill(phrase.toLowerCase());
  await dialog.getByLabel('New password', { exact: true }).fill('fresh-pass-22');
  await dialog.getByLabel('Confirm new password').fill('fresh-pass-22');
  await dialog.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText(/Password changed. Sign in with your new password/)).toBeVisible();
  await expect(page.getByLabel('Username')).toHaveValue('recovered-owner');
  await signIn(page, 'recovered-owner', 'fresh-pass-22');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});
