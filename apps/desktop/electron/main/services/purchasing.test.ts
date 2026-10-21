import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupplier, makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

let t: TestBackend;
let product: ReturnType<typeof productInput>;
let supplierId: string;

beforeEach(async () => {
  t = makeBackend('2026-10-21T05:00:00Z');
  await signInAdmin(t);
  product = productInput();
  await t.ok('saveProduct', product);
  supplierId = (await createSupplier(t)).id;
});

const purchase = (overrides: Record<string, unknown> = {}) => ({
  requestId: randomUUID(),
  supplierId,
  supplierInvoiceNo: 'INV-1001',
  invoiceDate: '2026-10-20',
  notes: '',
  lines: [
    {
      productId: product.id,
      unitId: product.unitIds.box,
      quantity: 2,
      batchNo: 'B-100',
      expiryDate: '2027-12-31',
      unitCostPaisa: 25_000,
    },
    {
      productId: product.id,
      unitId: product.unitIds.strip,
      quantity: 5,
      batchNo: 'B-200',
      expiryDate: '2027-03-31',
      unitCostPaisa: 2_650,
    },
  ],
  ...overrides,
});

const balances = () =>
  t.db
    .prepare(
      'SELECT b.batch_no, s.quantity_base FROM stock_balances s JOIN stock_batches b ON b.id = s.batch_id ORDER BY b.batch_no',
    )
    .all();

describe('purchase posting', () => {
  it('records purchase, batches, base-unit movements, balances and audit together', async () => {
    const detail = await t.ok('postPurchase', purchase());
    expect(detail).toMatchObject({
      supplierInvoiceNo: 'INV-1001',
      totalCostPaisa: 2 * 25_000 + 5 * 2_650,
      alreadyPosted: false,
    });
    expect(detail.lines.map((l) => [l.quantity, l.unitLabel, l.baseQuantity])).toEqual([
      [2, 'Box', 200],
      [5, 'Strip', 50],
    ]);
    expect(balances()).toEqual([
      { batch_no: 'B-100', quantity_base: 200 },
      { batch_no: 'B-200', quantity_base: 50 },
    ]);
    expect(
      t.db.prepare("SELECT count(*) AS n FROM stock_movements WHERE kind = 'purchase'").get(),
    ).toEqual({ n: 2 });
    expect(
      t.db.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'purchase.post'").get(),
    ).toEqual({ n: 1 });
    expect(await t.ok('checkStockIntegrity')).toEqual({
      checkedBatches: 2,
      mismatches: [],
      returnsProblems: [],
    });
  });

  it('is idempotent: re-posting the same request changes nothing', async () => {
    const input = purchase();
    await t.ok('postPurchase', input);
    const again = await t.ok('postPurchase', input);
    expect(again.alreadyPosted).toBe(true);
    expect(balances()).toEqual([
      { batch_no: 'B-100', quantity_base: 200 },
      { batch_no: 'B-200', quantity_base: 50 },
    ]);
    const conflicting = await t.call('postPurchase', { ...input, notes: 'changed' });
    expect(conflicting).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('refuses the same supplier invoice twice', async () => {
    await t.ok('postPurchase', purchase());
    const r = await t.call('postPurchase', purchase());
    expect(r).toMatchObject({
      ok: false,
      error: { fieldErrors: { supplierInvoiceNo: expect.stringMatching(/already posted/) } },
    });
  });

  it('adds to an existing batch and rejects a different expiry for the same batch', async () => {
    await t.ok('postPurchase', purchase());
    await t.ok(
      'postPurchase',
      purchase({ supplierInvoiceNo: 'INV-1002', lines: [purchase().lines[0]] }),
    );
    expect(balances()[0]).toEqual({ batch_no: 'B-100', quantity_base: 400 });
    const r = await t.call(
      'postPurchase',
      purchase({
        supplierInvoiceNo: 'INV-1003',
        lines: [{ ...purchase().lines[0], expiryDate: '2028-01-31' }],
      }),
    );
    expect(r).toMatchObject({
      ok: false,
      error: {
        fieldErrors: {
          'lines.0.expiryDate': expect.stringMatching(/already recorded with expiry Dec 2027/),
        },
      },
    });
  });

  it('blocks receiving expired batches and future invoice dates', async () => {
    const r = await t.call(
      'postPurchase',
      purchase({
        invoiceDate: '2026-11-01',
        lines: [{ ...purchase().lines[0], expiryDate: '2026-10-20' }],
      }),
    );
    expect(r).toMatchObject({
      ok: false,
      error: {
        fieldErrors: {
          invoiceDate: expect.any(String),
          'lines.0.expiryDate': expect.stringMatching(/expired/),
        },
      },
    });
  });

  it('rolls back completely when any line is invalid', async () => {
    const other = productInput({ brandName: 'Other', barcodes: [] });
    await t.ok('saveProduct', other);
    const bad = purchase();
    bad.lines.push({
      productId: product.id,
      unitId: other.unitIds.strip,
      quantity: 1,
      batchNo: 'X',
      expiryDate: '2027-01-31',
      unitCostPaisa: 1,
    });
    const r = await t.call('postPurchase', bad);
    expect(r).toMatchObject({
      ok: false,
      error: { fieldErrors: { 'lines.2.unitId': expect.any(String) } },
    });
    for (const table of [
      'purchases',
      'purchase_items',
      'stock_batches',
      'stock_movements',
      'stock_balances',
    ]) {
      expect(t.db.prepare(`SELECT count(*) AS n FROM ${table}`).get(), table).toEqual({ n: 0 });
    }
  });

  it('rolls back when the database rejects a write mid-way', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); // the failure is logged by design
    // Force a failure on the second movement insert to prove atomicity of the whole document.
    t.db
      .exec(`CREATE TRIGGER fail_second AFTER INSERT ON stock_movements WHEN (SELECT count(*) FROM stock_movements) = 2
               BEGIN SELECT RAISE(ABORT, 'simulated disk error'); END`);
    const r = await t.call('postPurchase', purchase());
    expect(r).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    for (const table of [
      'purchases',
      'purchase_items',
      'stock_movements',
      'stock_balances',
      'stock_batches',
    ]) {
      expect(t.db.prepare(`SELECT count(*) AS n FROM ${table}`).get(), table).toEqual({ n: 0 });
    }
    expect(
      t.db.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'purchase.post'").get(),
    ).toEqual({ n: 0 });
  });

  it('lists and reads posted purchases', async () => {
    const posted = await t.ok('postPurchase', purchase());
    const list = await t.ok('listPurchases', { query: '1001' });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      id: posted.id,
      supplierName: 'Distributor A',
      lineCount: 2,
      postedByName: 'Owner',
    });
    expect((await t.ok('getPurchase', { id: posted.id })).lines).toHaveLength(2);
  });
});
