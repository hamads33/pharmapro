import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchDesktop } from './launch';
import { setupAdmin, seedCatalog, signIn } from './seed';
test('prepare supplier demand and save a PDF', async () => {
  const info = test.info();
  const dir = info.outputPath('.');
  test.setTimeout(120000);
  const { page, app, userDataDir } = await launchDesktop({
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
    await expect(page.getByText('Demand PDF saved')).toBeVisible({ timeout: 30000 });
    const pdf = readdirSync(dir).find((name) => name.endsWith('.pdf'))!;
    expect(readFileSync(join(dir, pdf)).subarray(0, 4).toString()).toBe('%PDF');
    await page.getByRole('button', { name: 'Save demand', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Demand history' })).toBeVisible();
  } finally {
    await app.close();
  }
  const next = await launchDesktop({
    userDataDir,
    width: 1024,
    height: 640,
    env: { PHARMAPRO_E2E_PDF_DIR: dir },
  });
  try {
    const p = next.page;
    await signIn(p, 'owner', 'owner-pass-1');
    await p
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'Purchases', exact: true })
      .click();
    await p.getByRole('button', { name: 'Demand history' }).click();
    await p.getByLabel('Filter by supplier').selectOption({ label: 'Example Medical Supplies' });
    await p.getByLabel('Search demands').fill('gauze');
    await p.getByRole('button', { name: /Example Medical Supplies/ }).click();
    await p.getByRole('button', { name: 'Edit demand' }).click();
    await p.getByLabel('Quantity', { exact: true }).first().fill('9');
    await p.getByRole('button', { name: 'Save changes' }).click();
    await expect(p.getByText(/Version 2/)).toBeVisible();
    await expect(p.getByRole('cell', { name: '9', exact: true })).toBeVisible();
    await expect(p.getByRole('button', { name: 'Reprint' })).toBeEnabled();
    await p.screenshot({ path: info.outputPath('history.png') });
    await p.getByRole('button', { name: 'Export PDF' }).click();
    await expect(p.getByText('Demand PDF saved')).toBeVisible({ timeout: 30000 });
    const files = readdirSync(dir).filter((n) => n.endsWith('.pdf'));
    expect(files).toHaveLength(2);
    for (const name of files)
      expect(readFileSync(join(dir, name)).subarray(0, 5).toString()).toBe('%PDF-');
  } finally {
    await next.app.close();
  }
});
