import { describe, expect, it } from 'vitest';
import { makeBackend } from '../test/fixtures';
import type { TestCatalogFile } from './test-catalog';

const file: TestCatalogFile = {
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
      8_350,
      '2026-07-01',
    ],
    [
      'Panadol 500mg Tablet',
      'Paracetamol',
      '000123',
      'GSK Pakistan',
      'Others',
      "(200's pack)",
      79_000,
      '2026-07-01',
    ],
    [
      'Panadol 500mg Tablet',
      'Paracetamol',
      '000123',
      'GSK Pakistan',
      'Others',
      "(20's pack)",
      8_350,
      '2026-07-01',
    ],
    [
      'Snake Venom AntiSerum',
      'Snake Venom AntiSerum',
      '053882',
      'Hakimsons',
      'Essential Drugs',
      "(1's pack)",
      325_796,
      '2026-07-23',
    ],
  ],
};

describe('test-data catalogue (DRAP price list)', () => {
  it('is imported once, on first-time setup, as ordinary sellable products at DRAP prices', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z', undefined, { testCatalog: () => file });
    await t.ok('setupFirstAdmin', {
      displayName: 'Owner',
      username: 'owner',
      password: 'password-1',
      confirmPassword: 'password-1',
    });
    // Setup returns at once; the catalogue fills in the background.
    expect(await t.backend.testCatalogImport()).toEqual({ imported: 3, skipped: 1 });
    const rows = t.db
      .prepare(
        `SELECT p.brand_name, p.strength, p.generic_name, p.sku, u.price_paisa
           FROM products p JOIN product_units u ON u.product_id = p.id ORDER BY p.brand_name, u.price_paisa`,
      )
      .all();
    // The exact duplicate is skipped; the second pack size keeps the name but not the repeated SKU.
    expect(rows).toEqual([
      {
        brand_name: 'Panadol 500mg Tablet',
        strength: "20's pack",
        generic_name: 'Paracetamol',
        sku: 'DRAP-000123',
        price_paisa: 8_350,
      },
      {
        brand_name: 'Panadol 500mg Tablet',
        strength: "200's pack",
        generic_name: 'Paracetamol',
        sku: null,
        price_paisa: 79_000,
      },
      {
        brand_name: 'Snake Venom AntiSerum',
        strength: "1's pack",
        generic_name: null,
        sku: 'DRAP-053882',
        price_paisa: 325_796,
      },
    ]);
    // No stock, sales or suppliers are invented.
    expect(t.db.prepare('SELECT count(*) AS n FROM stock_movements').get()).toEqual({ n: 0 });
  });

  it('a normal build (no catalogue file) starts with an empty catalogue', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z', undefined, { testCatalog: () => null });
    await t.ok('setupFirstAdmin', {
      displayName: 'Owner',
      username: 'owner',
      password: 'password-1',
      confirmPassword: 'password-1',
    });
    expect(t.backend.testCatalogImport()).toBeNull();
    expect(t.db.prepare('SELECT count(*) AS n FROM products').get()).toEqual({ n: 0 });
  });
});
