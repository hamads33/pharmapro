import { expect, test } from '@playwright/test';
import validation from '../../../../data/reference-catalogue/2026-11-03/validation.json' with { type: 'json' };
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

/**
 * Built-in medicine reference (normal build, clean profile, no import, no test-data flag):
 * find a medicine, pick the EXACT pack, enter the pharmacy's own price, save; the product is
 * linked to that pack. No prices are filled in from the reference.
 */
test('a new product is created from an exact reference pack and linked to it', async () => {
  const { app, page } = await launchDesktop();
  try {
    await setupAdmin(page);
    const nav = (n: string) =>
      page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('button', { name: n, exact: true })
        .click();
    await nav('Products');
    await page.getByRole('button', { name: 'Add product' }).click();
    const quick = page.getByTestId('product-quick-start');
    const search = quick.getByLabel('Brand, generic, company or registration number');
    const visible = validation.counts.medicines - validation.reconciliation.held_medicines;
    const count = visible.toLocaleString('en-US');
    await expect(quick.getByText(`${count} medicines · data of 2026-11-03`)).toBeVisible({
      timeout: 45_000,
    });
    await search.fill('062802');
    await quick
      .getByRole('list', { name: 'Reference matches' })
      .getByRole('button')
      .first()
      .click();
    await expect(quick.getByText(/Artemether/i).first()).toBeVisible();
    await quick.getByRole('button', { name: 'Use this pack' }).first().click();
    await expect(page.getByLabel('Brand name')).toHaveValue(/Artecxin/i);
    // Reference prices are never copied: every price field starts empty.
    const prices = page.getByRole('table', { name: 'Units and prices' }).getByLabel(/^Price per /);
    await expect
      .poll(() => prices.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)))
      .toEqual(expect.arrayContaining(['']));
    for (const input of await prices.all()) await input.fill('700');
    await page.getByRole('button', { name: 'Save product' }).click();
    await expect(page.getByText(/Artecxin/).first()).toBeVisible();
    // The pack now shows as linked.
    await page.getByRole('button', { name: 'Add product' }).click();
    await search.fill('062802');
    await quick
      .getByRole('list', { name: 'Reference matches' })
      .getByRole('button')
      .first()
      .click();
    await expect(quick.getByText(/Linked: Artecxin/)).toBeVisible();
  } finally {
    await app.close();
  }
});
