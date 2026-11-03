import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin } from './seed';

/** Regression: the Sale screen said "No products" while products existed (stale workspace data). */
test('quick picks follow the live catalogue; Recent sales and Low stock always render', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchDesktop({ width: 1366, height: 768 });
  try {
    await setupAdmin(page);
    await expect(page.getByText('No products in the catalog yet')).toBeVisible();
    await seedCatalog(page); // products arrive while the Sale screen is open
    await page.keyboard.press('F2');
    const s = page.locator('#medicine-search');
    await s.fill('Paramol 500');
    await page.waitForTimeout(500);
    await s.press('Enter');
    await s.press('Escape');
    await expect(page.getByText('No products in the catalog yet')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Quick picks' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Recent sales' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Low stock' })).toBeVisible();
    // Bill placeholder is a single muted line (no hatched block) once the bill has items.
    await expect(page.getByText(/Scan or search to add more/)).toBeVisible();
    if (process.env['PRESET_SHOTS']) {
      const nav = (n: string) =>
        page
          .getByRole('navigation', { name: 'Main' })
          .getByRole('button', { name: n, exact: true })
          .click();
      for (const name of [
        'Black & White',
        'Sand',
        'Mono',
        'Ocean',
        'Clay',
        'Forest',
        'Midnight',
        'Graphite',
      ]) {
        await nav('Settings');
        await page.getByRole('button', { name: 'Appearance & branding' }).click();
        await page
          .getByRole('button', { name: new RegExp(`^${name.replace('&', '\\&')}`) })
          .first()
          .click();
        await page.waitForTimeout(300);
        await page.keyboard.press('F2');
        await page.waitForTimeout(700);
        await page.mouse.move(700, 3);
        await page.screenshot({
          path: `${process.env['PRESET_SHOTS']}/sale-${name.replace(/\W+/g, '')}.png`,
        });
        await nav('Products');
        await page.waitForTimeout(500);
        await page.screenshot({
          path: `${process.env['PRESET_SHOTS']}/products-${name.replace(/\W+/g, '')}.png`,
        });
      }
    }
  } finally {
    await app.close();
  }
});
