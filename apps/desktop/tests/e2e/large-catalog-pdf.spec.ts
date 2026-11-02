import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

/**
 * Regression: with the full DRAP catalogue preloaded (about 21,000 medicines) the stock report
 * failed ("Something went wrong") because its HTML was over Chromium's 2 MB URL limit.
 */
// Importing ~21,700 medicines takes about 1 minute on Linux CI and over 3 minutes on the Windows
// runner (slower disk); the import runs in the background of the test-data edition only.
const IMPORT_WAIT = process.platform === 'win32' ? 600_000 : 180_000;
test.setTimeout(IMPORT_WAIT + 120_000);
test('stock and reorder PDFs export with the full DRAP catalogue preloaded', async () => {
  const out = mkdtempSync(join(tmpdir(), 'pharmapro-bigpdf-'));
  const { app, page } = await launchDesktop({
    env: {
      PHARMAPRO_TEST_CATALOG: join(process.cwd(), 'test-data/drap-catalog.json'),
      PHARMAPRO_E2E_PDF_DIR: out,
    },
  });
  try {
    await setupAdmin(page);
    // Wait for the catalogue import to finish.
    await expect(async () => {
      const n = await page.evaluate(async () => {
        const api = (
          window as unknown as {
            pharmacy: Record<
              string,
              (x?: unknown) => Promise<{ data: { stock: { activeProducts: number } } }>
            >;
          }
        ).pharmacy;
        return (await api['getReportsOverview']!({ period: 'month' })).data.stock.activeProducts;
      });
      expect(n).toBeGreaterThan(20_000);
    }).toPass({ timeout: IMPORT_WAIT });
    for (const kind of ['stock', 'reorder', 'sales']) {
      const r = await page.evaluate(
        (k) =>
          (
            window as unknown as {
              pharmacy: Record<string, (x: unknown) => Promise<{ ok: boolean; error?: unknown }>>;
            }
          ).pharmacy['exportDocument']!({ kind: k }),
        kind,
      );
      expect(r.ok, JSON.stringify(r.error)).toBe(true);
    }
    const files = readdirSync(out);
    expect(files).toHaveLength(3);
    for (const f of files)
      expect(readFileSync(join(out, f)).subarray(0, 5).toString()).toBe('%PDF-');
  } finally {
    await app.close();
  }
});
