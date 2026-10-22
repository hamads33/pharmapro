import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

/** Test-data edition: the DRAP catalogue is preloaded on first-time setup (development override). */
test('first-time setup preloads the DRAP catalogue, searchable at checkout with its price', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pharmapro-catalog-'));
  const file = join(dir, 'drap-catalog.json');
  writeFileSync(
    file,
    JSON.stringify({
      source: 'https://e.dra.gov.pk/public/price',
      retrievedAt: '2026-10-22',
      rows: [
        [
          'Panadol 500mg Tablet',
          'Paracetamol',
          '000123',
          'GSK Pakistan',
          'Others',
          "(20's pack)",
          8350,
          '2026-07-01',
        ],
        [
          'Equirab 1000 IU/5 ml',
          'Anti-Rabies Serum (Equine)',
          '052223',
          'Hakimsons',
          'Essential Drugs',
          "(1's pack)",
          213788,
          '2026-07-23',
        ],
      ],
    }),
  );
  const { app, page } = await launchDesktop({ env: { PHARMAPRO_TEST_CATALOG: file } });
  try {
    await setupAdmin(page);
    await expect(async () => {
      await page.locator('#medicine-search').fill('');
      await page.locator('#medicine-search').fill('Equirab');
      await expect(page.getByText(/Equirab 1000 IU\/5 ml/).first()).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByText(/2,137\.88/).first()).toBeVisible();
  } finally {
    await app.close();
  }
});
