import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { makeBackend, productInput, signInAdmin, createSupplier } from '../test/fixtures';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const kinds = [
  'sales',
  'profit',
  'summary',
  'shifts',
  'customers',
  'returns',
  'stock',
  'valuation',
  'performance',
  'suppliers',
  'reorder',
] as const;
it('reconciles allocated costs, credit, cash, quarantine and report permissions', async () => {
  let doc = '';
  const t = makeBackend('2026-10-01T06:00:00Z', undefined, {
    savePdf: async (html) => {
      doc = html;
      return null;
    },
  });
  await signInAdmin(t);
  await t.ok('savePharmacyProfile', {
    name: 'North Market Community Pharmacy & General Store · Demo',
    address1: 'Market Road, Lahore',
    address2: '',
    phone: '',
    licenceNo: '',
    footer: '',
  });
  async function pdf(
    kind: (typeof kinds)[number],
    name: string = kind,
    from = '2026-10-01',
    to = '2026-10-31',
    aggregation: 'daily' | 'weekly' | 'monthly' = 'daily',
  ) {
    doc = '';
    await t.ok('exportDocument', { kind, period: 'custom', from, to, aggregation });
    expect(doc.length).toBeGreaterThan(500);
    expect(doc.includes('NaN') || doc.includes('Infinity')).toBe(false);
    if (process.env['REPORT_SAMPLE_DIR'])
      writeFileSync(join(process.env['REPORT_SAMPLE_DIR'], name + '.html'), doc);
    return doc;
  }
  for (const k of kinds) await pdf(k, 'empty-' + k);
  const p = productInput({ brandName: 'Northwell Extended Release', lowStockThresholdBase: 5000 });
  await t.ok('saveProduct', p);
  const supplier = await createSupplier(t, 'Demo Distribution');
  await t.ok('postPurchase', {
    requestId: randomUUID(),
    supplierId: supplier.id,
    supplierInvoiceNo: 'DEMO-001',
    invoiceDate: '2026-10-01',
    notes: '',
    lines: [
      {
        productId: p.id,
        unitId: p.unitIds.strip,
        quantity: 10,
        batchNo: 'A1',
        expiryDate: '2026-11-30',
        unitCostPaisa: 2000,
      },
      {
        productId: p.id,
        unitId: p.unitIds.strip,
        quantity: 200,
        batchNo: 'B2',
        expiryDate: '2027-12-31',
        unitCostPaisa: 2500,
      },
    ],
  });
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: p.id,
    unitId: p.unitIds.tab,
    quantity: 12,
    batchNo: 'C3',
    expiryDate: '2026-09-30',
    unitCostPaisa: 100,
    sourceNote: 'count',
    acknowledgeExpired: true,
  });
  const c = await t.ok('saveCustomer', {
    id: randomUUID(),
    name: 'Demo customer',
    phone: null,
    notes: null,
    creditLimitPaisa: 50000,
  });
  const shift = await t.ok('openShift', { openingFloatPaisa: 10000 });
  async function sell(unit: 'tab' | 'box' | 'strip', quantity: number, credit = 0) {
    const price = { tab: 350, strip: 3200, box: 30000 }[unit],
      v = price * quantity;
    const saleId = randomUUID();
    await t.ok('completeSale', {
      saleId,
      lines: [{ productId: p.id, unitId: p.unitIds[unit], quantity, unitPricePaisa: price }],
      payment: {
        method: 'cash',
        tenderedPaisa: v - credit,
        customerId: credit ? c.id : null,
        onAccountPaisa: credit,
      },
      expectedTotalPaisa: v,
    });
    return saleId;
  }
  await sell('box', 1, 15000);
  expect((await pdf('profit', 'single')).includes('100.00')).toBe(true);
  await sell('strip', 1);
  const id = await sell('tab', 2);
  await t.ok('receiveCustomerPayment', {
    requestId: randomUUID(),
    customerId: c.id,
    amountPaisa: 5000,
    note: null,
  });
  const item = (await t.ok('getSaleForReturn', { saleId: id })).lines[0]!;
  async function refund() {
    await t.ok('completeReturn', {
      returnId: randomUUID(),
      saleId: id,
      kind: 'refund',
      reason: 'changed_mind',
      reasonNote: 'Demo return',
      lines: [
        {
          saleItemId: item.saleItemId,
          quantity: 1,
          condition: 'sealed_intact',
          stockAction: 'quarantine',
          serialCodeIds: [],
        },
      ],
      expectedRefundPaisa: 350,
      authorization: { mode: 'self' },
      confirmed: true,
    });
  }
  await refund();
  // 33900 billed minus 350 refund minus 20000 + 3000 allocated cost
  const d = await pdf('profit', 'daily');
  for (const v of ['335.50', '230.00', '105.50', '31.45%']) expect(d.includes(v)).toBe(true);
  t.setNow('2026-10-01T12:00:00Z');
  await t.ok('closeShift', { shiftId: shift.id, countedCashPaisa: 33550 });
  await pdf('summary');
  t.setNow('2026-10-02T06:00:00Z');
  await refund();
  expect((await pdf('profit', 'loss', '2026-10-02')).includes('−3.50')).toBe(true);
  for (let i = 2; i <= 31; i++) {
    t.setNow('2026-10-' + String(i).padStart(2, '0') + 'T07:00:00Z');
    await sell('strip', 1);
  }
  for (const kind of kinds) if (kind !== 'summary') await pdf(kind);
  // 339 - 7 + 960 = 1292, costs 230 + 750 = 980
  for (const agg of ['daily', 'weekly', 'monthly'] as const) {
    const html = await pdf('profit', 'month-' + agg, '2026-10-01', '2026-10-31', agg);
    for (const v of ['1,292.00', '980.00', '312.00']) expect(html.includes(v)).toBe(true);
  }
  await pdf('profit', 'weekly', '2026-10-05', '2026-10-11');
  if (process.env['REPORT_SAMPLE_DIR']) {
    for (let i = 0; i < 1100; i++) await sell('tab', 1);
    const stress = await pdf('sales', 'volume', '2026-10-31');
    expect(stress.includes('3,882.00')).toBe(true);
  }
  const missing = productInput({ brandName: 'Unpriced demonstration stock', barcodes: [] });
  await t.ok('saveProduct', missing);
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: missing.id,
    unitId: missing.unitIds.tab,
    quantity: 10,
    batchNo: 'NO-COST',
    expiryDate: '2027-01-31',
    unitCostPaisa: null,
    sourceNote: 'count',
  });
  await t.ok('completeSale', {
    saleId: randomUUID(),
    lines: [
      { productId: missing.id, unitId: missing.unitIds.tab, quantity: 1, unitPricePaisa: 350 },
    ],
    payment: { method: 'cash', tenderedPaisa: 350 },
    expectedTotalPaisa: 350,
  });
  expect((await pdf('profit', 'missing', '2026-10-31')).includes('ambiguous for 1 product')).toBe(
    true,
  );
  const pass = randomUUID();
  await t.ok('createUser', {
    username: 'clerk',
    displayName: 'Demo Clerk',
    role: 'cashier',
    password: pass,
    confirmPassword: pass,
  });
  await t.ok('signOut');
  await t.ok('signIn', { username: 'clerk', password: pass });
  for (const kind of kinds.filter((k) => k !== 'sales'))
    expect(await t.call('exportDocument', { kind })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
  await pdf('sales', 'cashier');
}, 30000);
