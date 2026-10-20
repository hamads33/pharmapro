import { randomUUID } from 'node:crypto';
import { allocateFefo } from '@pharmapro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

let t: TestBackend;
let product: ReturnType<typeof productInput>;

const opening = (overrides: Record<string, unknown> = {}) => ({
  requestId: randomUUID(),
  productId: product.id,
  unitId: product.unitIds.strip,
  quantity: 4,
  batchNo: 'OP-1',
  expiryDate: '2027-05-31',
  unitCostPaisa: 2_500,
  sourceNote: 'Initial shelf count',
  ...overrides,
});

beforeEach(async () => {
  t = makeBackend('2026-10-21T05:00:00Z');
  await signInAdmin(t);
  product = productInput();
  await t.ok('saveProduct', product);
});

describe('opening stock (INV-01)', () => {
  it('records base units with source and is idempotent', async () => {
    const input = opening();
    const r = await t.ok('recordOpeningStock', input);
    expect(r).toMatchObject({ quantityBase: 40, balanceAfterBase: 40, alreadyRecorded: false });
    expect(await t.ok('recordOpeningStock', input)).toMatchObject({
      alreadyRecorded: true,
      balanceAfterBase: 40,
    });
    expect(t.db.prepare('SELECT count(*) AS n FROM stock_movements').get()).toEqual({ n: 1 });
  });

  it('requires acknowledgement to record expired stock, which is then not eligible', async () => {
    const expired = opening({ batchNo: 'OLD', expiryDate: '2026-09-30' });
    expect(await t.call('recordOpeningStock', expired)).toMatchObject({
      ok: false,
      error: { fieldErrors: { expiryDate: expect.stringMatching(/expired/) } },
    });
    await t.ok('recordOpeningStock', { ...expired, acknowledgeExpired: true });
    const rows = await t.ok('listProductStock', {});
    expect(rows.items[0]).toMatchObject({
      onHandBase: 40,
      eligibleBase: 0,
      expiredBase: 40,
      status: 'expired_only',
    });
  });
});

describe('stock adjustments (INV-08)', () => {
  it('records an audited decrease with reason and keeps the ledger reconciled', async () => {
    const op = await t.ok('recordOpeningStock', opening());
    const r = await t.ok('postAdjustment', {
      requestId: randomUUID(),
      batchId: op.batchId,
      direction: 'decrease',
      unitId: product.unitIds.tab,
      quantity: 3,
      reasonCode: 'damaged',
      note: 'Crushed strip',
    });
    expect(r).toMatchObject({ quantityBase: -3, balanceAfterBase: 37 });
    const audit = t.db
      .prepare(
        "SELECT summary, user_id IS NOT NULL AS has_user FROM audit_log WHERE action = 'stock.adjustment'",
      )
      .get() as { summary: string; has_user: number };
    expect(audit.summary).toMatch(/\(40 → 37 tablets\)\. Damaged: Crushed strip/);
    expect(audit.has_user).toBe(1);
    const moves = await t.ok('listMovements', { batchId: op.batchId });
    expect(moves.items.map((m) => [m.kind, m.quantityBase, m.balanceAfterBase])).toEqual([
      ['adjustment', -3, 37],
      ['opening', 40, 40],
    ]);
    expect((await t.ok('checkStockIntegrity')).mismatches).toEqual([]);
  });

  it('never lets stock go negative and writes nothing on refusal', async () => {
    const op = await t.ok('recordOpeningStock', opening());
    const r = await t.call('postAdjustment', {
      requestId: randomUUID(),
      batchId: op.batchId,
      direction: 'decrease',
      unitId: product.unitIds.box,
      quantity: 1,
      reasonCode: 'lost',
      note: 'Missing box',
    });
    expect(r).toMatchObject({
      ok: false,
      error: { fieldErrors: { quantity: expect.stringMatching(/Only 40 tablets/) } },
    });
    expect(t.db.prepare('SELECT count(*) AS n FROM stock_adjustments').get()).toEqual({ n: 0 });
  });

  it('requires a reason note', async () => {
    const op = await t.ok('recordOpeningStock', opening());
    const r = await t.call('postAdjustment', {
      requestId: randomUUID(),
      batchId: op.batchId,
      direction: 'increase',
      unitId: product.unitIds.tab,
      quantity: 1,
      reasonCode: 'found',
      note: '',
    });
    expect(r).toMatchObject({ ok: false, error: { fieldErrors: { note: expect.any(String) } } });
  });

  it('rejects a unit from another product', async () => {
    const other = productInput({ brandName: 'Other', barcodes: [] });
    await t.ok('saveProduct', other);
    const op = await t.ok('recordOpeningStock', opening());
    const r = await t.call('postAdjustment', {
      requestId: randomUUID(),
      batchId: op.batchId,
      direction: 'increase',
      unitId: other.unitIds.tab,
      quantity: 1,
      reasonCode: 'found',
      note: 'found one',
    });
    expect(r).toMatchObject({ ok: false, error: { fieldErrors: { unitId: expect.any(String) } } });
  });
});

describe('stock views and FEFO batch selection (A-06)', () => {
  it('lists batches by expiry and FEFO picks the earliest eligible batch', async () => {
    await t.ok(
      'recordOpeningStock',
      opening({ batchNo: 'LATE', expiryDate: '2028-01-31', quantity: 10 }),
    );
    await t.ok(
      'recordOpeningStock',
      opening({ batchNo: 'SOON', expiryDate: '2026-12-31', quantity: 2 }),
    );
    await t.ok(
      'recordOpeningStock',
      opening({ batchNo: 'GONE', expiryDate: '2026-09-30', quantity: 5, acknowledgeExpired: true }),
    );
    const list = await t.ok('listBatchStock', { filter: 'with_stock' });
    expect(list.items.map((b) => [b.batchNo, b.status])).toEqual([
      ['GONE', 'expired'],
      ['SOON', 'expiring'],
      ['LATE', 'ok'],
    ]);
    const fefo = allocateFefo(
      list.items.map((b) => ({
        batchId: b.batchId,
        batchNo: b.batchNo,
        expiryDate: b.expiryDate,
        quantityBase: b.quantityBase,
      })),
      25,
      list.today,
    );
    expect(fefo).toMatchObject({
      ok: true,
      allocations: [
        { batchNo: 'SOON', quantityBase: 20 },
        { batchNo: 'LATE', quantityBase: 5 },
      ],
    });
    expect(
      (await t.ok('listBatchStock', { filter: 'expired' })).items.map((b) => b.batchNo),
    ).toEqual(['GONE']);
    expect(
      (await t.ok('listBatchStock', { filter: 'expiring' })).items.map((b) => b.batchNo),
    ).toEqual(['SOON']);
  });

  it('flags low stock against the product threshold', async () => {
    await t.ok('recordOpeningStock', opening({ quantity: 4 })); // 40 tablets, threshold 50
    expect(
      (await t.ok('listProductStock', { filter: 'low_stock' })).items.map((r) => r.status),
    ).toEqual(['low']);
  });
});
