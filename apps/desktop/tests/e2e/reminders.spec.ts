import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';
test('admin schedules a reminder and dismisses it', async () => {
  test.setTimeout(120000);
  const { page, app } = await launchDesktop({ width: 1152, height: 760 });
  try {
    await setupAdmin(page);
    await page.getByRole('button', { name: 'Notifications, 0 due' }).click();
    await page.getByLabel('Days before expiry').fill('45');
    await page.getByRole('button', { name: 'Add reminder' }).click();
    await page.getByLabel('Reminder name').fill('Follow up with supplier');
    await page.getByLabel('Reminder time').fill('00:00');
    await page.getByRole('combobox', { name: /Repeat/ }).selectOption('daily');
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Due now · 1')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('notifications.png') });
    await page.getByRole('button', { name: 'Dismiss', exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'Notifications, 0 due' })).toBeVisible();
  } finally {
    await app.close();
  }
});
