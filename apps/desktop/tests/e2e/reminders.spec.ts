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
    await page.getByLabel('Alert window').selectOption('months');
    await page.getByLabel('Months before expiry').fill('6.5');
    await expect(page.getByText(/Half a month adds 15 days/)).toBeVisible();
    await expect(page.getByText(/Next daily check/)).toBeVisible();
    await expect(page.getByText(/cutoff moves daily/)).toBeVisible();
    if (process.env['OUT_DIR'])
      await page.screenshot({ path: process.env['OUT_DIR'] + '/Expiry-months.png' });
    await page.getByLabel('Alert window').selectOption('date');
    await page.getByLabel('Include expiry through').fill('2028-02-29');
    await expect(page.getByText('Tue, 29 Feb 2028')).toBeVisible();
    if (process.env['OUT_DIR'])
      await page.screenshot({ path: process.env['OUT_DIR'] + '/Expiry-date.png' });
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
