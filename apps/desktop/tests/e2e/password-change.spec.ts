import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

/** An administrator changes their own password in My account, locks, and signs in with it. */
test('the new password works after a change in My account', async () => {
  const { app, page } = await launchDesktop();
  try {
    await setupAdmin(page);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'Settings', exact: true })
      .click();
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('button', { name: 'My account' })
      .click();
    await page.getByLabel('Current password').fill('owner-pass-1');
    await page.getByLabel('New password', { exact: true }).fill('brand-new-pass-9');
    await page.getByLabel('Confirm new password').fill('brand-new-pass-9');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText('Your password was changed')).toBeVisible();
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await page.getByLabel('Username').fill('owner');
    await page.getByLabel('Password', { exact: true }).fill('brand-new-pass-9');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('#medicine-search')).toBeVisible();
  } finally {
    await app.close();
  }
});
