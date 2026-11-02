import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin } from './seed';

/** Customers and khata: add a customer with credit, sell on account, receive a payment. */
test('sell on khata and receive the payment later', async () => {
  const { app, page } = await launchDesktop();
  try {
    await setupAdmin(page);
    await seedCatalog(page);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await nav.getByRole('button', { name: 'Customers', exact: true }).click();
    await page.getByRole('button', { name: 'Add customer' }).first().click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Name').fill('Bashir Ahmed');
    await dlg.getByLabel('Phone').fill('0300-1234567');
    await dlg.getByLabel('Credit limit (Rs)').fill('5000');
    await dlg.getByRole('button', { name: 'Save customer' }).click();
    await expect(page.getByTestId('statement')).toContainText('Bashir Ahmed');

    // Sell on khata.
    await nav.getByRole('button', { name: 'Checkout', exact: true }).click();
    await page.locator('#medicine-search').fill('2900000000076');
    await page.locator('#medicine-search').press('Enter');
    await page.keyboard.press('F4');
    await page.getByRole('button', { name: 'Khata (account)' }).click();
    await page.getByLabel('Customer', { exact: true }).fill('bashir');
    await page
      .getByRole('list', { name: 'Customers' })
      .getByRole('button', { name: /Bashir Ahmed/ })
      .click();
    await page.getByRole('button', { name: 'Complete sale' }).click();
    await expect(page.getByRole('complementary', { name: 'Sale completed' })).toBeVisible();
    await page.keyboard.press('Escape');

    // The customer now owes the bill; receive part of it.
    await nav.getByRole('button', { name: 'Customers', exact: true }).click();
    const owed = await page.getByTestId('balance').textContent();
    expect(owed).not.toBe('Rs 0.00');
    await expect(page.getByTestId('statement')).toContainText('Bought on account');
    await page.getByRole('button', { name: 'Receive payment' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Full balance/ })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Record cash received' }).click();
    await expect(page.getByTestId('balance')).toHaveText('Rs 0.00');
    await expect(page.getByTestId('total-owed')).toHaveText('Rs 0.00');
  } finally {
    await app.close();
  }
});
