import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createSupplier, makeBackend, productInput, signInAdmin } from '../test/fixtures';
function juice() {
  const p = productInput({
    brandName: 'Orchard juice',
    dosageForm: '',
    strength: '500 mL',
    baseUnitPlural: 'bottles',
    genericName: null,
  });
  return {
    ...p,
    retailType: { key: 'juice', label: 'Juice', brand: 'Orchard' },
    units: [
      {
        id: p.unitIds.tab,
        label: 'Bottle',
        baseUnitsPerUnit: 1,
        pricePaisa: 10000,
        isSellable: true,
      },
      {
        id: p.unitIds.box,
        label: 'Carton',
        baseUnitsPerUnit: 12,
        pricePaisa: null,
        isSellable: false,
      },
    ],
    defaultUnitId: p.unitIds.tab,
    barcodes: [{ code: '99887766', unitId: p.unitIds.tab }],
  };
}
const opening = (unitId: string) => ({
  unitId,
  quantity: 2,
  batchNo: 'JU-22',
  expiryDate: '2029-09-30',
  unitCostPaisa: 96000,
});
it('commits product and initial receipt once and reconciles the sale against batch cost', async () => {
  let html = '';
  const t = makeBackend(undefined, undefined, {
    savePdf: async (s) => {
      html = s;
      return null;
    },
  });
  await signInAdmin(t);
  const p = juice(),
    input = { ...p, opening: opening(p.unitIds.box) };
  const [first, second] = await Promise.all([
    t.ok('saveProduct', input),
    t.ok('saveProduct', input),
  ]);
  expect(first.onHandBase).toBe(24);
  expect(second.onHandBase).toBe(24);
  expect(
    await t.call('saveProduct', { ...input, opening: { ...input.opening, quantity: 4 } }),
  ).toMatchObject({ ok: false });
  for (const table of [
    'purchases',
    'payments',
    'sales',
    'customer_ledger',
    'opening_stock_entries',
    'stock_movements',
  ]) {
    expect(t.db.prepare('select count(*) n from ' + table).get()).toMatchObject({
      n: ['opening_stock_entries', 'stock_movements'].includes(table) ? 1 : 0,
    });
  }
  expect(
    t.db.prepare('select quantity,base_quantity,unit_cost_paisa from opening_stock_entries').get(),
  ).toMatchObject({ quantity: 2, base_quantity: 24, unit_cost_paisa: 96000 });
  await t.ok('exportDocument', { kind: 'valuation' });
  expect(html.includes('1,920.00')).toBe(true);
  await t.ok('completeSale', {
    saleId: randomUUID(),
    lines: [{ productId: p.id, unitId: p.unitIds.tab, quantity: 1, unitPricePaisa: 10000 }],
    payment: { method: 'cash', tenderedPaisa: 10000 },
    expectedTotalPaisa: 10000,
  });
  expect((await t.ok('getProduct', { id: p.id })).onHandBase).toBe(23);
  await t.ok('exportDocument', { kind: 'valuation' });
  expect(html.includes('1,840.00')).toBe(true);
  await t.ok('exportDocument', { kind: 'profit' });
  expect(html.includes('20.00')).toBe(true);
  expect((await t.ok('getReportsOverview', { period: 'today' })).revenuePaisa).toBe(10000);
  expect((await t.ok('checkStockIntegrity')).mismatches).toEqual([]);
});
it('rejects invalid or interrupted counts atomically, then permits retry', async () => {
  const t = makeBackend();
  await signInAdmin(t);
  const p = juice(),
    input = { ...p, opening: opening(p.unitIds.box) };
  for (const patch of [
    { unitCostPaisa: null },
    { quantity: 0 },
    { unitId: randomUUID() },
    { expiryDate: '2020-01-31' },
  ])
    expect(
      (await t.call('saveProduct', { ...input, opening: { ...input.opening, ...patch } } as never))
        .ok,
    ).toBe(false);
  t.db.exec(
    "CREATE TRIGGER simulate_failure BEFORE INSERT ON stock_movements BEGIN SELECT RAISE(ABORT,'simulated failure'); END",
  );
  expect((await t.call('saveProduct', input)).ok).toBe(false);
  for (const table of [
    'products',
    'stock_batches',
    'product_barcodes',
    'product_units',
    'opening_stock_entries',
    'stock_movements',
  ])
    expect(t.db.prepare('select count(*) n from ' + table).get()).toMatchObject({ n: 0 });
  t.db.exec('DROP TRIGGER simulate_failure');
  expect((await t.ok('saveProduct', input)).onHandBase).toBe(24);
  expect(
    (
      await t.call('saveProduct', {
        ...productInput({ barcodes: p.barcodes }),
        opening: input.opening,
      })
    ).ok,
  ).toBe(false);
  expect((await t.ok('listProducts', {})).total).toBe(1);
});
it('keeps supplier draft stock at zero until one posting and protects cost responses', async () => {
  const t = makeBackend();
  await signInAdmin(t);
  const p = juice();
  expect((await t.ok('saveProduct', p)).onHandBase).toBe(0);
  const supplier = await createSupplier(t);
  const invoice = {
    requestId: randomUUID(),
    supplierId: supplier.id,
    supplierInvoiceNo: 'INV-22',
    invoiceDate: '2026-10-21',
    notes: '',
    lines: [{ productId: p.id, ...opening(p.unitIds.box) }],
  };
  const posted = await t.ok('postPurchase', invoice);
  expect((await t.ok('postPurchase', invoice)).alreadyPosted).toBe(true);
  expect((await t.ok('getProduct', { id: p.id })).onHandBase).toBe(24);
  expect(t.db.prepare('select count(*) n from opening_stock_entries').get()).toMatchObject({
    n: 0,
  });
  const password = randomUUID();
  await t.ok('createUser', {
    username: 'clerk',
    displayName: 'Clerk',
    role: 'cashier',
    password,
    confirmPassword: password,
  });
  await t.ok('signOut');
  await t.ok('signIn', { username: 'clerk', password });
  expect(await t.ok('getPurchase', { id: posted.id })).toMatchObject({
    totalCostPaisa: null,
    lines: [{ unitCostPaisa: null, lineCostPaisa: null }],
  });
  expect((await t.ok('listPurchases', {})).items[0]?.totalCostPaisa).toBeNull();
  expect((await t.call('saveProduct', p)).ok).toBe(false);
  expect((await t.call('exportDocument', { kind: 'valuation' })).ok).toBe(false);
  expect((await t.ok('getQuickPicks')).picks[0]).toMatchObject({
    retailType: { key: 'juice' },
    retailUnit: 'Bottle',
    eligibleBaseQuantity: 24,
  });
});
it('keeps photos and types local across branches and refuses stale admin actions after a session change', async () => {
  const a = makeBackend(),
    b = makeBackend();
  await signInAdmin(a);
  await signInAdmin(b);
  const p = juice(),
    input = {
      ...p,
      retailType: { key: 'other-custom', label: 'Handmade' },
      photoPixels: Buffer.alloc(65536, 225).toString('base64'),
    };
  await a.ok('saveProduct', input);
  await b.ok('saveProduct', p);
  expect(await a.ok('listRetailTypes', {})).toEqual(['Handmade']);
  expect(await b.ok('listRetailTypes', {})).toEqual([]);
  expect((await b.ok('getProduct', { id: p.id })).photo).toBeUndefined();
  const password = randomUUID();
  await a.ok('createUser', {
    username: 'counter1',
    displayName: 'Counter',
    role: 'cashier',
    password,
    confirmPassword: password,
  });
  const deferred = () => a.call('saveProduct', { ...input, photoPixels: null });
  await a.ok('signOut');
  await a.ok('signIn', { username: 'counter1', password });
  expect(await deferred()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  expect((await a.ok('getProduct', { id: p.id })).photo).toMatch(/^data:image\/png/);
  expect((await a.call('listRetailTypes', {})).ok).toBe(false);
});
it('keeps opening batches at separate costs and preserves FEFO, price history and barcode units', async () => {
  const t = makeBackend();
  await signInAdmin(t);
  const p = productInput();
  await t.ok('saveProduct', { ...p, opening: { ...opening(p.unitIds.box), unitCostPaisa: 70000 } });
  await t.ok('recordOpeningStock', {
    ...opening(p.unitIds.tab),
    quantity: 5,
    productId: p.id,
    requestId: randomUUID(),
    batchNo: 'EARLY',
    expiryDate: '2027-06-30',
    sourceNote: 'Second batch',
    unitCostPaisa: 500,
  });
  expect((await t.ok('getProduct', { id: p.id })).onHandBase).toBe(205);
  expect(await t.ok('checkoutLookup', { query: p.barcodes[0]!.code })).toMatchObject({
    kind: 'barcode_match',
    unitId: p.unitIds.box,
  });
  const sale = await t.ok('completeSale', {
    saleId: randomUUID(),
    lines: [
      { productId: p.id, unitId: p.unitIds.strip, quantity: 1, unitPricePaisa: 3200 },
      { productId: p.id, unitId: p.unitIds.tab, quantity: 1, unitPricePaisa: 350 },
    ],
    payment: { method: 'cash', tenderedPaisa: 3550 },
    expectedTotalPaisa: 3550,
  });
  expect(sale.totalPaisa).toBe(3550);
  expect(sale.lines[0]!.allocations[0]!.batchNo).toBe('EARLY');
  expect((await t.ok('getProduct', { id: p.id })).onHandBase).toBe(194);
  expect(
    (
      await t.call('saveProduct', {
        ...p,
        units: p.units.map((u) => (u.id === p.unitIds.box ? { ...u, baseUnitsPerUnit: 12 } : u)),
      })
    ).ok,
  ).toBe(false);
  expect((await t.ok('checkStockIntegrity')).mismatches).toEqual([]);
});
