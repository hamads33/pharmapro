import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import { migrate } from './migrate';
import { SQLITE_MIGRATIONS } from './migrations';

/**
 * Upgrade-in-place DRY RUN (W-13 without a second PC): a pharmacy database on the previous
 * release's schema (v16) with real activity — products and prices, opening stock, cash sales,
 * a khata customer, users, audit — is upgraded to the current schema. Every existing row in
 * every existing table must be byte-for-byte identical afterwards; only new tables appear.
 */
describe('upgrade in place: v16 -> current keeps all pharmacy data', () => {
  it('leaves products, prices, stock, sales, customers, users and audit unchanged', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS.slice(0, 16));
    await signInAdmin(t);
    const product = productInput();
    await t.ok('saveProduct', product);
    await t.ok('recordOpeningStock', {
      requestId: randomUUID(),
      productId: product.id,
      unitId: product.unitIds.tab,
      quantity: 200,
      batchNo: 'B1',
      expiryDate: '2027-06-30',
      unitCostPaisa: 200,
      sourceNote: 'Opening count',
    } as never);
    for (let i = 0; i < 3; i++)
      await t.ok('completeSale', {
        saleId: randomUUID(),
        lines: [
          {
            productId: product.id,
            unitId: product.unitIds.strip,
            quantity: 1,
            unitPricePaisa: 3_200,
          },
        ],
        payment: { method: 'cash', tenderedPaisa: 5_000 },
        expectedTotalPaisa: 3_200,
      });
    await t.ok('saveCustomer', {
      id: randomUUID(),
      name: 'Rashid Khan',
      phone: '03001234567',
      creditLimitPaisa: 500_000,
      notes: '',
    } as never);

    const tables = (
      t.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    const dump = () =>
      Object.fromEntries(
        tables.map((n) => [
          n,
          JSON.stringify(t.db.prepare(`SELECT * FROM "${n}" ORDER BY 1`).all()),
        ]),
      );
    const before = dump();
    const ledger = (t.db.prepare('SELECT count(*) n FROM sales').get() as { n: number }).n;
    expect(ledger).toBe(3);

    const counted = [
      'products',
      'product_units',
      'product_barcodes',
      'stock_batches',
      'stock_movements',
      'sales',
      'sale_items',
      'customers',
      'users',
      'audit_log',
    ];
    const counts = () =>
      Object.fromEntries(
        counted.map((n) => [
          n,
          (t.db.prepare(`SELECT count(*) AS n FROM ${n}`).get() as { n: number }).n,
        ]),
      );
    const countsBefore = counts();
    expect(countsBefore['products']).toBe(1);
    migrate(t.db, SQLITE_MIGRATIONS); // the new installer starting on the old database
    expect(counts()).toEqual(countsBefore); // no row dropped or hidden
    const after = dump();
    for (const n of tables) {
      if (n === 'schema_migrations') continue; // records the newly applied versions
      expect({ table: n, rows: after[n] }).toEqual({ table: n, rows: before[n] });
    }
    const newTables = (
      t.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    )
      .map((r) => r.name)
      .filter((n) => !tables.includes(n));
    expect(newTables.sort()).toEqual([
      'branch_update_installs',
      'branch_update_lock',
      'product_racks',
      'reference_links',
      'supplier_demands',
      'update_history',
    ]);
    expect(
      (t.db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check,
    ).toBe('ok');
    // Re-running the installer (same version) is a no-op.
    migrate(t.db, SQLITE_MIGRATIONS);
    expect(dump()).toEqual(after);
  });
});
