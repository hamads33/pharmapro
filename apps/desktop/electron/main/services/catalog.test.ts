import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

let t: TestBackend;
beforeEach(async () => {
  t = makeBackend();
  await signInAdmin(t);
});

describe('product master data', () => {
  it('changes a branch rack without replacing packs, prices or stock', async () => {
    const input = productInput();
    const saved = await t.ok('saveProduct', { ...input, rack: ' B-08 ' });
    expect(saved.rack).toBe('B-08');
    await t.ok('setProductRack', { id: saved.id, rack: 'Fridge-01' });
    expect(await t.ok('listRacks', {})).toEqual(['Fridge-01']);
    expect((await t.ok('listProducts', { query: 'fridge-01' })).items.map((x) => x.id)).toEqual([
      saved.id,
    ]);
    expect(await t.ok('getProduct', { id: saved.id })).toEqual({ ...saved, rack: 'Fridge-01' });
    const other = makeBackend();
    await signInAdmin(other);
    expect(await other.ok('listRacks', {})).toEqual([]);
    await t.ok('setProductRack', { id: saved.id, rack: '' });
    expect((await t.ok('getProduct', { id: saved.id })).rack).toBeUndefined();
    expect(t.db.prepare('SELECT count(*) AS n FROM product_price_history').get()).toEqual({ n: 3 });
    expect(t.db.prepare('SELECT count(*) AS n FROM stock_movements').get()).toEqual({ n: 0 });
  });

  it('creates a product with units, barcodes, price history and an audit entry', async () => {
    const input = productInput();
    const saved = await t.ok('saveProduct', input);
    expect(saved.units.map((u) => [u.label, u.baseUnitsPerUnit, u.pricePaisa])).toEqual([
      ['Box', 100, 30_000],
      ['Strip', 10, 3_200],
      ['Tablet', 1, 350],
    ]);
    expect(saved.barcodes).toEqual([{ code: '8964000000011', unitId: input.unitIds.box }]);
    expect(saved.manufacturer).toBe('Sample Pharma');
    expect(saved.sku).toBeNull();
    expect(t.db.prepare('SELECT count(*) AS n FROM product_price_history').get()).toEqual({ n: 3 });
    expect(
      t.db.prepare("SELECT action FROM audit_log WHERE entity_type = 'product'").all(),
    ).toEqual([{ action: 'product.create' }]);
  });

  it('enforces barcode uniqueness across products with a field-level message', async () => {
    await t.ok('saveProduct', productInput());
    const other = productInput({ brandName: 'Other', barcodes: [] });
    other.barcodes = [{ code: '8964000000011', unitId: other.unitIds.strip }];
    const r = await t.call('saveProduct', other);
    expect(r).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        fieldErrors: {
          'barcodes.0.code': expect.stringMatching(/Already used by Paramol 500 mg Tablet/),
        },
      },
    });
    expect(await t.ok('checkBarcode', { code: '8964000000011', productId: null })).toEqual({
      available: false,
      usedBy: 'Paramol 500 mg Tablet',
    });
  });

  it('prevents duplicate products (same name, strength and form)', async () => {
    await t.ok('saveProduct', productInput());
    const r = await t.call('saveProduct', productInput({ brandName: 'PARAMOL', barcodes: [] }));
    expect(r).toMatchObject({
      ok: false,
      error: { fieldErrors: { brandName: expect.stringMatching(/already exists/) } },
    });
  });

  it('records price changes without rewriting history (CAT-05)', async () => {
    const input = productInput();
    await t.ok('saveProduct', input);
    const units = input.units.map((u) =>
      u.id === input.unitIds.strip ? { ...u, pricePaisa: 3_500 } : u,
    );
    await t.ok('saveProduct', { ...input, units });
    const history = t.db
      .prepare(
        'SELECT old_price_paisa, new_price_paisa FROM product_price_history WHERE unit_id = ? ORDER BY id',
      )
      .all(input.unitIds.strip);
    expect(history).toEqual([
      { old_price_paisa: null, new_price_paisa: 3_200 },
      { old_price_paisa: 3_200, new_price_paisa: 3_500 },
    ]);
  });

  it('locks pack size and base unit once stock exists in that unit', async () => {
    const input = productInput();
    await t.ok('saveProduct', input);
    await t.ok('recordOpeningStock', {
      requestId: randomUUID(),
      productId: input.id,
      unitId: input.unitIds.strip,
      quantity: 2,
      batchNo: 'A1',
      expiryDate: '2027-06-30',
      unitCostPaisa: null,
      sourceNote: 'Shelf count',
    });
    const changed = input.units.map((u) =>
      u.id === input.unitIds.strip ? { ...u, baseUnitsPerUnit: 12 } : u,
    );
    const r = await t.call('saveProduct', { ...input, units: changed });
    expect(r).toMatchObject({
      ok: false,
      error: { fieldErrors: { 'units.1.baseUnitsPerUnit': expect.stringMatching(/Locked/) } },
    });
    // Renaming is fine; replacing the base unit is not.
    const newBase = randomUUID();
    const swapped = [
      ...input.units.filter((u) => u.id !== input.unitIds.tab),
      { id: newBase, label: 'Pill', baseUnitsPerUnit: 1, pricePaisa: 1, isSellable: true },
    ];
    const r2 = await t.call('saveProduct', { ...input, units: swapped });
    expect(r2).toMatchObject({
      ok: false,
      error: { fieldErrors: { units: expect.stringMatching(/cannot be replaced/) } },
    });
    const renamed = input.units.map((u) =>
      u.id === input.unitIds.tab ? { ...u, label: 'Tab' } : u,
    );
    expect(
      (await t.ok('saveProduct', { ...input, units: renamed })).units.map((u) => u.label),
    ).toContain('Tab');
  });

  it('deactivates removed units instead of deleting them and allows label swaps', async () => {
    const input = productInput();
    await t.ok('saveProduct', input);
    const swapped = input.units
      .filter((u) => u.id !== input.unitIds.box)
      .map((u) =>
        u.id === input.unitIds.strip
          ? { ...u, label: 'Tablet' }
          : u.id === input.unitIds.tab
            ? { ...u, label: 'Strip' }
            : u,
      );
    const saved = await t.ok('saveProduct', { ...input, units: swapped, barcodes: [] });
    expect(saved.units.map((u) => u.label).sort()).toEqual(['Strip', 'Tablet']);
    expect(
      t.db.prepare('SELECT is_active FROM product_units WHERE id = ?').get(input.unitIds.box),
    ).toEqual({ is_active: 0 });
  });
});

describe('checkout lookup (real catalog, read-only)', () => {
  it('maps a barcode to its product AND selling unit (Q-02)', async () => {
    const input = productInput();
    await t.ok('saveProduct', input);
    const r = await t.ok('checkoutLookup', { query: '8964000000011' });
    expect(r).toMatchObject({
      kind: 'barcode_match',
      unitId: input.unitIds.box,
      product: { id: input.id, defaultUnitId: input.unitIds.strip },
    });
  });

  it('reports unknown barcodes without guessing (CAT-03, A-05)', async () => {
    await t.ok('saveProduct', productInput());
    expect(await t.ok('checkoutLookup', { query: '4006381333931' })).toEqual({
      kind: 'barcode_unknown',
      code: '4006381333931',
    });
  });

  it('explains barcodes of disabled products or unsold units', async () => {
    const input = productInput();
    await t.ok('saveProduct', { ...input, isActive: false });
    expect(await t.ok('checkoutLookup', { query: '8964000000011' })).toMatchObject({
      kind: 'barcode_unavailable',
      reason: 'product_inactive',
    });
    const units = input.units.map((u) =>
      u.id === input.unitIds.box ? { ...u, isSellable: false } : u,
    );
    await t.ok('saveProduct', { ...input, units });
    expect(await t.ok('checkoutLookup', { query: '8964000000011' })).toMatchObject({
      kind: 'barcode_unavailable',
      reason: 'unit_not_sold',
    });
  });

  it('ranks brand prefix over generic matches and finds by generic name', async () => {
    await t.ok('saveProduct', productInput());
    await t.ok(
      'saveProduct',
      productInput({
        brandName: 'Calpol',
        strength: '120 mg/5 ml',
        dosageForm: 'Syrup',
        barcodes: [],
      }),
    );
    await t.ok(
      'saveProduct',
      productInput({
        brandName: 'Omepra',
        genericName: 'Omeprazole',
        strength: '20 mg',
        dosageForm: 'Capsule',
        barcodes: [],
      }),
    );
    const r = await t.ok('checkoutLookup', { query: 'para' });
    expect(r.kind === 'results' && r.items.map((i) => i.brandName)).toEqual(['Paramol', 'Calpol']);
    const g = await t.ok('checkoutLookup', { query: 'omeprazole 20' });
    expect(g.kind === 'results' && g.items.map((i) => i.brandName)).toEqual(['Omepra']);
    expect(await t.ok('checkoutLookup', { query: 'zzz' })).toEqual({
      kind: 'no_results',
      query: 'zzz',
    });
  });

  it('treats % and _ literally in searches', async () => {
    await t.ok('saveProduct', productInput());
    expect((await t.ok('checkoutLookup', { query: '%' })).kind).toBe('no_results');
  });

  it('reports eligible stock, excluding expired batches, and availability', async () => {
    const input = productInput();
    await t.ok('saveProduct', input);
    const base = {
      productId: input.id,
      unitIds: undefined,
      unitCostPaisa: null,
      sourceNote: 'Count',
    };
    await t.ok('recordOpeningStock', {
      ...base,
      requestId: randomUUID(),
      unitId: input.unitIds.strip,
      quantity: 10,
      batchNo: 'OK1',
      expiryDate: '2028-01-31',
    });
    await t.ok('recordOpeningStock', {
      ...base,
      requestId: randomUUID(),
      unitId: input.unitIds.strip,
      quantity: 3,
      batchNo: 'OLD',
      expiryDate: '2026-09-30',
      acknowledgeExpired: true,
    });
    const r = await t.ok('checkoutLookup', { query: '8964000000011' });
    expect(r).toMatchObject({
      kind: 'barcode_match',
      product: {
        eligibleBaseQuantity: 100,
        expiredBaseQuantity: 30,
        nearestEligibleExpiry: '2028-01-31',
        availability: 'in_stock',
      },
    });
  });
});
