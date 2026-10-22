import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { ProductInput } from '@pharmapro/contracts';
import { transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import type { CatalogService } from './catalog';
import type { ActionContext } from './context';

/**
 * TEST-DATA builds only: a product catalogue preloaded from DRAP's public price list
 * (https://e.dra.gov.pk/public/price), so testers start with real medicine names, makers and
 * retail prices instead of an empty catalogue.
 *
 * The switch is the presence of `test-data/drap-catalog.json` in the installed app's resources,
 * which only the test-data installer (electron-builder.test-data.yml) ships. Normal installers
 * do not contain it, so they never import anything. Only products are created: no stock, no
 * sales, no suppliers. Imported products are ordinary products and can be edited or deactivated.
 */
export interface TestCatalogFile {
  source: string;
  retrievedAt: string;
  /** [brand, generic, regNo, manufacturer, category, packSize, pricePaisa, effectiveFrom] */
  rows: Array<[string, string, string, string, string, string, number, string]>;
}

export function loadTestCatalog(path: string): TestCatalogFile | null {
  if (!existsSync(path)) return null;
  const file = JSON.parse(readFileSync(path, 'utf8')) as TestCatalogFile;
  return Array.isArray(file.rows) ? file : null;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n).trimEnd() : s);

/** One DRAP row → one product with a single sellable "Pack" unit at the DRAP retail price. */
export function testCatalogProduct(row: TestCatalogFile['rows'][number]) {
  const [brand, generic, regNo, maker, , pack, pricePaisa] = row;
  const unit = randomUUID();
  return ProductInput.parse({
    id: randomUUID(),
    brandName: clip(brand, 120),
    // The pack size distinguishes rows with the same name (the catalogue's duplicate key).
    strength: clip(pack.replace(/^\(|\)$/g, ''), 40),
    dosageForm: '',
    genericName: generic && generic !== brand ? clip(generic, 200) : null,
    manufacturer: maker ? clip(maker, 120) : null,
    sku: regNo ? clip(`DRAP-${regNo}`, 40) : null,
    baseUnitPlural: 'packs',
    units: [{ id: unit, label: 'Pack', baseUnitsPerUnit: 1, pricePaisa, isSellable: true }],
    defaultUnitId: unit,
    barcodes: [],
    lowStockThresholdBase: null,
    isActive: true,
  });
}

/**
 * Imports the catalogue through the normal product service (same validation and history).
 * Rows that clash with an existing product (same name and pack, or a repeated registration
 * number) are skipped and counted, never merged.
 *
 * Products are committed in batches (one disk flush per batch; a rejected row is undone on its
 * own by a savepoint). Each batch stops after SLICE_MS, then the app gets control back, so the
 * till stays responsive on a slow PC while the catalogue fills in.
 */
const SLICE_MS = 50;

export async function importTestCatalog(
  db: LocalDatabase,
  catalog: CatalogService,
  ctx: ActionContext,
  file: TestCatalogFile,
): Promise<{ imported: number; skipped: number }> {
  let imported = 0;
  let skipped = 0;
  const seenSku = new Set<string>();
  let next = 0;
  while (next < file.rows.length) {
    await new Promise((r) => setTimeout(r, 1));
    const sliceEnd = Date.now() + SLICE_MS;
    transaction(db, () => {
      while (next < file.rows.length && Date.now() < sliceEnd) {
        const row = file.rows[next++]!;
        try {
          const p = testCatalogProduct(row);
          if (p.sku && seenSku.has(p.sku)) p.sku = null;
          catalog.saveProduct(ctx, p);
          if (p.sku) seenSku.add(p.sku);
          imported++;
        } catch {
          skipped++;
        }
      }
    });
  }
  return { imported, skipped };
}
