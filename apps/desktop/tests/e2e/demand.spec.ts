import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchDesktop } from './launch';
import { setupAdmin, seedCatalog } from './seed';
test('prepare supplier demand and save a PDF', async () => {
  const info = test.info();
  const dir = info.outputPath('.');
  const { page, app } = await launchDesktop({
    width: 1024,
    height: 640,
    env: { PHARMAPRO_E2E_PDF_DIR: dir },
  });
  try {
    await setupAdmin(page);
    await seedCatalog(page);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'Purchases', exact: true })
      .click();
    await page.getByRole('button', { name: 'New demand' }).click();
    await page
      .getByRole('combobox', { name: 'Supplier', exact: true })
      .selectOption({ label: 'Example Medical Supplies' });
    const picker = page.getByPlaceholder('Scan barcode or search medicines');
    for (const code of ['2900000000014', '2900000000014', '2900000000021']) {
      await picker.fill(code);
      await picker.press('Enter');
      await expect(picker).toHaveValue('');
    }
    const qty = page.getByLabel('Quantity', { exact: true });
    await expect(qty.last()).toHaveValue('2');
    await qty.first().fill('0');
    await expect(page.getByRole('button', { name: 'Save A4 PDF' })).toBeDisabled();
    await qty.first().fill('12');
    const type = page.getByRole('button', { name: 'Type item' });
    await type.click();
    const name = page.getByLabel('Item name · manual');
    await expect(name).toBeFocused();
    await expect(page.getByRole('button', { name: 'Save A4 PDF' })).toBeDisabled();
    await name.fill('Cotton rolls 100 g');
    await page.getByRole('button', { name: 'Remove Cotton rolls 100 g' }).click();
    await picker.fill('Sterile gauze 10 cm');
    await type.click();
    await expect(name).toHaveValue('Sterile gauze 10 cm');
    await page.getByLabel('Pack or unit').fill('Box of 20');
    await qty.first().fill('6');
    await expect(page.locator('aside').filter({ hasText: 'Demand preview' })).toContainText(
      'Sterile gauze 10 cmBox of 20',
    );
    await page.getByRole('button', { name: '58 mm' }).click();
    await expect(page.getByRole('button', { name: '58 mm' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: '80 mm' }).click();
    await expect(page.getByRole('button', { name: 'Save A4 PDF' })).toBeInViewport({ ratio: 1 });
    await page
      .getByPlaceholder('Delivery instructions (optional)')
      .fill('Please deliver before noon.');
    await page.screenshot({ path: info.outputPath('demand.png') });
    await page.getByRole('button', { name: 'Save A4 PDF' }).click();
    await expect(page.getByText('Demand PDF saved')).toBeVisible();
    const pdf = readdirSync(dir).find((name) => name.endsWith('.pdf'))!;
    expect(readFileSync(join(dir, pdf)).subarray(0, 4).toString()).toBe('%PDF');
  } finally {
    await app.close();
  }
});
