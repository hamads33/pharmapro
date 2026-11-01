import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

/** First-time data entry: pick a medicine from the built-in DRAP list instead of typing it. */
test('a new product is filled from the DRAP list (tablet / strip / box with prices) and saved', async () => {
  const { app, page } = await launchDesktop();
  try {
    await setupAdmin(page);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'Products', exact: true })
      .click();
    await page.getByRole('button', { name: 'Add product' }).click();
    const quick = page.getByTestId('product-quick-start');
    await quick.getByLabel('Medicine name, generic or registration number').fill('panadol');
    const first = quick
      .getByRole('list', { name: 'DRAP matches' })
      .getByRole('button')
      .filter({ hasText: /panadol/i })
      .first();
    await expect(first).toBeVisible();
    await first.click();
    await expect(page.getByLabel('Brand name')).toHaveValue(/Panadol/i);
    // Tablet / strip / box template on its own.
    await quick.getByRole('tab', { name: 'Tablet · Strip · Box' }).click();
    await quick.getByLabel('Price (Rs)').fill('300');
    await quick.getByRole('button', { name: 'Use these units' }).click();
    const table = page.getByRole('table', { name: 'Units and prices' });
    await expect
      .poll(() =>
        table.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)),
      )
      .toEqual(expect.arrayContaining(['Tablet', 'Strip', 'Box', '300.00']));
    await page.getByRole('button', { name: 'Save product' }).click();
    await expect(page.getByText(/Panadol/).first()).toBeVisible();
  } finally {
    await app.close();
  }
});
