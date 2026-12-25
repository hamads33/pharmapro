/* eslint-disable @typescript-eslint/no-explicit-any -- loose test helper over the preload API */
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin } from './seed';

type Api = Record<
  'saveBranding' | 'checkoutLookup' | 'completeSale' | 'exportDocument',
  (input?: unknown) => Promise<any>
>;

/** Branded A4 PDFs (sales, stock, supplier reports; sale invoice), rendered by the real app. */
test('reports and the A4 invoice are exported as branded PDFs', async () => {
  const out = mkdtempSync(join(tmpdir(), 'pharmapro-pdf-'));
  const { app, page } = await launchDesktop({ env: { PHARMAPRO_E2E_PDF_DIR: out } });
  try {
    await setupAdmin(page);
    await seedCatalog(page);
    const saleId = await page.evaluate(async () => {
      const api = (window as unknown as { pharmacy: Api }).pharmacy;
      await api.saveBranding({
        appName: 'Shifa POS',
        accentHex: '#0e766b',
        logo: null,
        tagline: 'Care, every day',
      });
      const found = await api.checkoutLookup({ query: 'Paramol' });
      const p = found.data.items[0];
      const u = p.units[0];
      const id = crypto.randomUUID();
      const r = await api.completeSale({
        saleId: id,
        lines: [{ productId: p.id, unitId: u.id, quantity: 2, unitPricePaisa: u.pricePaisa }],
        payment: { method: 'cash', tenderedPaisa: u.pricePaisa * 2 },
        expectedTotalPaisa: u.pricePaisa * 2,
      });
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return id;
    });
    // Overview menu: four reports.
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'Reports', exact: true })
      .click();
    await expect(page.getByTestId('reorder-list')).toBeVisible();
    for (const item of [
      'Sales report',
      'Stock & expiry report',
      'Supplier report',
      'Reorder list',
    ]) {
      await page.getByRole('button', { name: 'Export PDF' }).click();
      await page.getByRole('menuitem', { name: new RegExp(item) }).click();
      await expect(
        page.getByText(new RegExp(`^Saved .*${item.split(' ')[0]}`)).last(),
      ).toBeVisible({timeout: 30000});
    }
    const invoice = await page.evaluate(
      (id) =>
        (window as unknown as { pharmacy: Api }).pharmacy.exportDocument({
          kind: 'invoice',
          saleId: id,
        }),
      saleId,
    );
    expect(invoice.ok).toBe(true);
    const files = readdirSync(out).sort();
    expect(files).toHaveLength(5);
    expect(files.some((f) => f.startsWith('Reorder list '))).toBe(true);
    expect(files.some((f) => f.startsWith('Invoice '))).toBe(true);
    for (const f of files)
      expect(readFileSync(join(out, f)).subarray(0, 5).toString()).toBe('%PDF-');
  } finally {
    await app.close();
  }
});
