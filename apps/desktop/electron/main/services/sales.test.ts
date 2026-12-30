import { randomUUID } from 'node:crypto';
import type { IpcInput } from '@pharmapro/contracts';
import { GS } from '@pharmapro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

let t: TestBackend;
let product: ReturnType<typeof productInput>;
const NOW = '2026-10-21T05:00:00Z'; // 10:00 in Karachi, business date 2026-10-21

const count = (table: string) =>
  (t.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const SALE_TABLES = [
  'sales',
  'sale_items',
  'sale_allocations',
  'sale_item_codes',
  'payments',
  'print_jobs',
  'outbox_events',
  'stock_movements',
  'audit_log',
];
const snapshot = () => Object.fromEntries(SALE_TABLES.map((x) => [x, count(x)]));
const receiptCounter = () =>
  (t.db.prepare("SELECT value FROM sequences WHERE name = 'receipt'").get() as { value: number })
    .value;

async function stock(batchNo: string, expiryDate: string, tablets: number, p = product) {
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: p.id,
    unitId: p.unitIds.tab,
    quantity: tablets,
    batchNo,
    expiryDate,
    unitCostPaisa: 200,
    sourceNote: 'Shelf count',
    acknowledgeExpired: true,
  });
}

function batchBalance(batchNo: string): number {
  return (
    t.db
      .prepare(
        `SELECT s.quantity_base AS q FROM stock_balances s JOIN stock_batches b ON b.id = s.batch_id WHERE b.batch_no = ?`,
      )
      .get(batchNo) as { q: number }
  ).q;
}

type Line = IpcInput<'completeSale'>['lines'][number];
const line = (unit: 'tab' | 'strip' | 'box', quantity: number, extra: Partial<Line> = {}): Line => {
  const price = { tab: 350, strip: 3_200, box: 30_000 }[unit];
  return {
    productId: product.id,
    unitId: product.unitIds[unit],
    quantity,
    unitPricePaisa: price,
    ...extra,
  };
};
function sale(lines: Line[], tenderedPaisa?: number, saleId = randomUUID()) {
  const total = lines.reduce((s, l) => s + l.unitPricePaisa * l.quantity, 0);
  return {
    saleId,
    lines,
    payment: { method: 'cash' as const, tenderedPaisa: tenderedPaisa ?? total },
    expectedTotalPaisa: total,
  };
}

async function addCashier(username = 'cash1', displayName = 'Cashier One') {
  await t.ok('createUser', {
    username,
    displayName,
    role: 'cashier',
    password: 'cashier-pass',
    confirmPassword: 'cashier-pass',
  });
}
async function signInAs(username: string, password = 'cashier-pass') {
  await t.ok('signOut');
  await t.ok('signIn', { username, password });
}

beforeEach(async () => {
  t = makeBackend(NOW);
  await signInAdmin(t);
  product = productInput({ barcodes: [{ code: '4006381333931', unitId: '' }] });
  product.barcodes = [{ code: '4006381333931', unitId: product.unitIds.box }];
  await t.ok('saveProduct', product);
});

it('keeps historical numbers and limits counter settings to administrators', async () => {
  await stock('COUNTER', '2030-01-31', 10);
  const old = await t.ok('completeSale', sale([line('tab', 1)]));
  const config = {
    kind: 'number' as const,
    prefix: 'rx',
    digits: 5,
    includeYear: true,
    separator: '/' as const,
    nextNumber: 100,
    expectedNext: 2,
  };
  await t.ok('saveCounterSettings', config);
  const changed = await t.ok('completeSale', sale([line('tab', 1)]));
  expect(changed.receiptNo).toBe('RX/2026/00100');
  expect((await t.ok('getQuickPicks')).recentSales.map((s) => s.receiptNo)).toContain(
    old.receiptNo,
  );
  expect((await t.call('saveCounterSettings', config)).ok).toBe(false);
  await addCashier();
  await signInAs('cash1');
  expect((await t.call('getCounterSettings', {})).ok).toBe(false);
  expect((await t.call('saveCounterSettings', { kind: 'pins', ids: [] })).ok).toBe(false);
});
it('includes existing racks, protects assignments and prioritises selected products', async () => {
  await t.ok('setProductRack', { id: product.id, rack: 'A1' });
  await t.ok('saveCounterSettings', { kind: 'rack', name: 'B2' });
  await t.ok('saveCounterSettings', { kind: 'rack', previous: 'A1', name: 'A2' });
  expect(await t.ok('listRacks', {})).toEqual(['A2', 'B2']);
  expect((await t.call('saveCounterSettings', { kind: 'remove', name: 'A2' })).ok).toBe(false);
  await t.ok('saveCounterSettings', { kind: 'remove', name: 'B2' });
  expect((await t.ok('getCounterSettings', {})).racks).toEqual([{ name: 'A2', count: 1 }]);
  const second = productInput({ brandName: 'Zeta' });
  await t.ok('saveProduct', second);
  await t.ok('saveCounterSettings', { kind: 'pins', ids: [second.id] });
  expect((await t.ok('getQuickPicks')).picks[0]?.id).toBe(second.id);
  await t.ok('saveCounterSettings', { kind: 'pins', ids: [] });
  expect((await t.ok('getQuickPicks')).source).toBe('alphabetical');
});
describe('completing a cash sale (SAL-01…SAL-04)', () => {
  it('falls back to alphabetical with no history, then ranks last-30-day best sellers first', async () => {
    const before = await t.ok('getQuickPicks');
    expect(before.source).toBe('alphabetical');
    expect(before.activeProducts).toBeGreaterThan(0);
    expect(before.picks.map((p) => p.id)).toContain(product.id);
    expect(before.recentSales).toEqual([]);
    await stock('QP1', '2030-01-31', 100);
    await t.ok('completeSale', sale([line('strip', 2)], 10_000));
    const after = await t.ok('getQuickPicks');
    expect(after.source).toBe('sales');
    expect(after.picks[0]!.id).toBe(product.id);
    expect(after.picks.length).toBeLessThanOrEqual(12);
    expect(after.recentSales).toHaveLength(1);
    t.setNow('2026-11-20T05:00:00Z');
    expect((await t.ok('getQuickPicks')).source).toBe('sales');
    t.setNow('2026-11-20T05:00:00.001Z');
    expect((await t.ok('getQuickPicks')).source).toBe('alphabetical');
  });

  it('writes header, line snapshots, FEFO allocation, movements, payment, print job, outbox and audit atomically', async () => {
    await stock('LATE', '2027-12-31', 100);
    await stock('EARLY', '2027-01-31', 100);
    const before = snapshot();
    const r = await t.ok('completeSale', sale([line('strip', 2)], 10_000));

    expect(r).toMatchObject({
      receiptNo: expect.stringMatching(/^[0-9A-F]{4}-000001$/),
      businessDate: '2026-10-21',
      cashierName: 'Owner',
      subtotalPaisa: 6_400,
      totalPaisa: 6_400,
      tenderedPaisa: 10_000,
      changePaisa: 3_600,
      paymentMethod: 'cash',
      printJob: { status: 'pending', attempts: 0, lastError: null },
      alreadyCompleted: false,
    });
    expect(r.lines).toEqual([
      expect.objectContaining({
        productName: 'Paramol 500 mg Tablet',
        unitLabel: 'Strip',
        quantity: 2,
        baseQuantity: 20,
        unitPricePaisa: 3_200,
        lineTotalPaisa: 6_400,
        pinned: false,
        allocations: [{ batchNo: 'EARLY', expiryDate: '2027-01-31', quantityBase: 20 }],
      }),
    ]);
    expect(batchBalance('EARLY')).toBe(80);
    expect(batchBalance('LATE')).toBe(100);

    const after = snapshot();
    expect(after).toEqual({
      ...before,
      sales: 1,
      sale_items: 1,
      sale_allocations: 1,
      payments: 1,
      print_jobs: 1,
      outbox_events: 1,
      stock_movements: before.stock_movements! + 1,
      audit_log: before.audit_log! + 1,
    });
    const move = t.db.prepare("SELECT * FROM stock_movements WHERE kind = 'sale'").get() as Record<
      string,
      unknown
    >;
    expect(move).toMatchObject({
      quantity_base: -20,
      balance_after_base: 80,
      source_id: r.id,
      unit_id: product.unitIds.tab,
      unit_quantity: 20,
    });
    const outbox = t.db.prepare('SELECT * FROM outbox_events').get() as Record<string, string>;
    expect(outbox).toMatchObject({
      event_type: 'sale.completed',
      aggregate_id: r.id,
      status: 'pending',
    });
    expect(JSON.parse(outbox['payload']!)).toMatchObject({
      saleId: r.id,
      receiptNo: r.receiptNo,
      totalPaisa: 6_400,
      lines: [{ allocations: [{ batchNo: 'EARLY', quantityBase: 20 }] }],
    });
    const job = t.db.prepare('SELECT payload FROM print_jobs').get() as { payload: string };
    expect(JSON.parse(job.payload)).toMatchObject({
      receiptNumber: r.receiptNo,
      totalPaisa: 6_400,
      changePaisa: 3_600,
      lines: [{ description: 'Paramol 500 mg Tablet', unitLabel: 'Strip', quantity: 2 }],
    });

    const sync = await t.ok('getSyncStatus');
    // Not paired: every change (here the sale's rows) waits in the sync journal.
    expect(sync).toMatchObject({ state: 'not_configured', phase: 'not_configured' });
    expect(sync.pendingEvents).toBeGreaterThan(0);
    expect(
      t.db
        .prepare(
          "SELECT count(*) AS n FROM sync_journal WHERE table_name = 'sales' AND row_key = ?",
        )
        .get(r.id),
    ).toEqual({ n: 1 });
    expect((await t.ok('checkStockIntegrity')).mismatches).toEqual([]);
  });

  it('spans several batches in expiry order when one batch is not enough', async () => {
    await stock('B3', '2028-06-30', 50);
    await stock('B1', '2027-01-31', 15);
    await stock('B2', '2027-03-31', 15);
    const r = await t.ok('completeSale', sale([line('tab', 40)]));
    expect(r.lines[0]!.allocations).toEqual([
      { batchNo: 'B1', expiryDate: '2027-01-31', quantityBase: 15 },
      { batchNo: 'B2', expiryDate: '2027-03-31', quantityBase: 15 },
      { batchNo: 'B3', expiryDate: '2028-06-30', quantityBase: 10 },
    ]);
    expect([batchBalance('B1'), batchBalance('B2'), batchBalance('B3')]).toEqual([0, 0, 40]);
    expect(count('stock_movements')).toBe(3 + 3);
  });

  it('converts box, strip and tablet quantities to base units and keeps independent prices (Q-03)', async () => {
    await stock('B1', '2027-06-30', 200);
    const r = await t.ok('completeSale', sale([line('box', 1), line('strip', 3), line('tab', 7)]));
    expect(r.lines.map((l) => [l.unitLabel, l.quantity, l.baseQuantity, l.lineTotalPaisa])).toEqual(
      [
        ['Box', 1, 100, 30_000],
        ['Strip', 3, 30, 9_600],
        ['Tablet', 7, 7, 2_450],
      ],
    );
    expect(r.totalPaisa).toBe(42_050);
    expect(batchBalance('B1')).toBe(200 - 137);
  });

  it('deducts mixed selling units and keeps the physical rack off the sale', async () => {
    await t.ok('setProductRack', { id: product.id, rack: 'Private-Rack-17' });
    await stock('V2', '2027-06-30', 1000);
    const saleResult = await t.ok(
      'completeSale',
      sale([line('box', 1), line('strip', 2), line('tab', 3)]),
    );
    expect(batchBalance('V2')).toBe(877);
    expect(JSON.stringify(saleResult)).not.toContain('Private-Rack-17');
  });
  it('never counts the same stock twice for two lines of one product', async () => {
    await stock('B1', '2027-01-31', 25);
    await stock('B2', '2027-02-28', 25);
    const r = await t.ok('completeSale', sale([line('strip', 2), line('tab', 25)]));
    expect(r.lines[0]!.allocations).toEqual([
      { batchNo: 'B1', expiryDate: '2027-01-31', quantityBase: 20 },
    ]);
    expect(r.lines[1]!.allocations).toEqual([
      { batchNo: 'B1', expiryDate: '2027-01-31', quantityBase: 5 },
      { batchNo: 'B2', expiryDate: '2027-02-28', quantityBase: 20 },
    ]);
    const tooMuch = await t.call('completeSale', sale([line('strip', 1), line('tab', 21)]));
    expect(tooMuch).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        fieldErrors: { 'lines.1.quantity': expect.stringMatching(/Only 0|Only 5/) },
      },
    });
  });
});

describe('stock safety', () => {
  it('refuses insufficient stock and writes nothing (not even a receipt number)', async () => {
    await stock('B1', '2027-01-31', 15);
    const before = snapshot();
    const r = await t.call('completeSale', sale([line('strip', 2)]));
    expect(r).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        fieldErrors: {
          'lines.0.quantity': 'Only 1 Strip (15 tablets) of Paramol 500 mg Tablet in stock',
        },
      },
    });
    expect(snapshot()).toEqual(before);
    expect(receiptCounter()).toBe(0);
    expect(batchBalance('B1')).toBe(15);
  });

  it('never sells expired batches and says so', async () => {
    await stock('OLD', '2026-10-20', 100); // expired yesterday
    await stock('OK', '2026-10-21', 5); // expires today: still sellable through its expiry date
    const r = await t.call('completeSale', sale([line('tab', 6)]));
    expect(r).toMatchObject({
      ok: false,
      error: {
        fieldErrors: { 'lines.0.quantity': expect.stringContaining('100 tablets are expired') },
      },
    });
    const ok = await t.ok('completeSale', sale([line('tab', 5)]));
    expect(ok.lines[0]!.allocations).toEqual([
      { batchNo: 'OK', expiryDate: '2026-10-21', quantityBase: 5 },
    ]);
    expect(batchBalance('OLD')).toBe(100);
  });

  it('keeps receipt numbers gapless across refused sales', async () => {
    await stock('B1', '2027-01-31', 30);
    const a = await t.ok('completeSale', sale([line('tab', 1)]));
    await t.call('completeSale', sale([line('tab', 1000)]));
    await t.call('completeSale', { ...sale([line('tab', 1)]), expectedTotalPaisa: 1 });
    const b = await t.ok('completeSale', sale([line('tab', 1)]));
    expect([a.receiptNo.slice(-6), b.receiptNo.slice(-6)]).toEqual(['000001', '000002']);
  });
});

describe('payment accuracy', () => {
  beforeEach(() => stock('B1', '2027-01-31', 500));

  it('computes exact integer-paisa totals and change', async () => {
    const r = await t.ok('completeSale', sale([line('tab', 3), line('strip', 1)], 5_000));
    expect(r).toMatchObject({
      subtotalPaisa: 4_250,
      totalPaisa: 4_250,
      tenderedPaisa: 5_000,
      changePaisa: 750,
    });
    const row = t.db.prepare('SELECT * FROM payments').get() as Record<string, number>;
    expect(row).toMatchObject({ amount_paisa: 4_250, tendered_paisa: 5_000, change_paisa: 750 });
  });

  it('accepts exact cash and refuses short cash', async () => {
    expect((await t.ok('completeSale', sale([line('tab', 1)], 350))).changePaisa).toBe(0);
    expect(await t.call('completeSale', sale([line('tab', 1)], 349))).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        fieldErrors: { 'payment.tenderedPaisa': 'Cash received must be at least Rs 3.50' },
      },
    });
  });

  it('refuses a total that differs from what the cashier showed', async () => {
    const r = await t.call('completeSale', { ...sale([line('tab', 2)]), expectedTotalPaisa: 600 });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(count('sales')).toBe(0);
  });

  it('refuses a price that changed after the item was added (no silent repricing)', async () => {
    await t.ok('saveProduct', {
      ...product,
      units: product.units.map((u) =>
        u.id === product.unitIds.strip ? { ...u, pricePaisa: 3_500 } : u,
      ),
    });
    const r = await t.call('completeSale', sale([line('strip', 1)]));
    expect(r).toMatchObject({
      ok: false,
      error: {
        code: 'CONFLICT',
        fieldErrors: {
          'lines.0.unitPricePaisa':
            'Paramol 500 mg Tablet (Strip) now costs Rs 35.00, not Rs 32.00',
        },
      },
    });
    expect(count('sales')).toBe(0);
    const fresh = await t.ok('refreshCheckoutProducts', { productIds: [product.id] });
    expect(fresh.items[0]!.units.find((u) => u.id === product.unitIds.strip)!.pricePaisa).toBe(
      3_500,
    );
  });
});

describe('idempotency and concurrency (SAL-05)', () => {
  beforeEach(() => stock('B1', '2027-01-31', 100));

  it('a repeated submission returns the original sale and writes nothing', async () => {
    const input = sale([line('strip', 1)], 5_000);
    const first = await t.ok('completeSale', input);
    const before = snapshot();
    const again = await t.ok('completeSale', input);
    expect(again).toEqual({ ...first, alreadyCompleted: true });
    expect(snapshot()).toEqual(before);
    expect(batchBalance('B1')).toBe(90);
  });

  it('the same sale id with different content is refused', async () => {
    const input = sale([line('strip', 1)]);
    await t.ok('completeSale', input);
    const r = await t.call('completeSale', {
      ...input,
      lines: [line('strip', 2)],
      expectedTotalPaisa: 6_400,
      payment: { method: 'cash', tenderedPaisa: 6_400 },
    });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(count('sales')).toBe(1);
  });

  it('simultaneous double clicks create exactly one sale', async () => {
    const input = sale([line('tab', 10)]);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => t.call('completeSale', input)),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && !r.data.alreadyCompleted)).toHaveLength(1);
    expect(count('sales')).toBe(1);
    expect(batchBalance('B1')).toBe(90);
  });

  it('two different bills racing for the last stock: one succeeds, the other is refused', async () => {
    const results = await Promise.all([
      t.call('completeSale', sale([line('tab', 70)])),
      t.call('completeSale', sale([line('tab', 70)])),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toHaveLength(1);
    expect(batchBalance('B1')).toBe(30);
  });
});

describe('roles and audit attribution', () => {
  it('a cashier completes sales; every record names the cashier', async () => {
    await stock('B1', '2027-01-31', 100);
    await addCashier();
    await signInAs('cash1');
    const r = await t.ok('completeSale', sale([line('tab', 2)]));
    expect(r.cashierName).toBe('Cashier One');
    const cashierId = (
      t.db.prepare("SELECT id FROM users WHERE username = 'cash1'").get() as { id: string }
    ).id;
    expect(t.db.prepare('SELECT cashier_id AS u FROM sales').get()).toEqual({ u: cashierId });
    expect(
      t.db.prepare("SELECT user_id AS u FROM stock_movements WHERE kind = 'sale'").get(),
    ).toEqual({ u: cashierId });
    expect(t.db.prepare('SELECT received_by AS u FROM payments').get()).toEqual({ u: cashierId });
    expect(
      t.db
        .prepare(
          "SELECT user_id AS u, entity_id AS e FROM audit_log WHERE action = 'sale.complete'",
        )
        .get(),
    ).toEqual({
      u: cashierId,
      e: r.id,
    });
    // Cashiers still cannot change prices or stock directly.
    expect((await t.call('postAdjustment', {} as never)).ok).toBe(false);
    expect(await t.call('saveProduct', product)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
  });
});

describe('clock integrity', () => {
  beforeEach(() => stock('B1', '2027-01-31', 100));

  it('blocks sales after an unexplained clock rollback until an administrator confirms the time', async () => {
    await t.ok('completeSale', sale([line('tab', 1)]));
    t.setNow('2026-10-21T04:55:00Z'); // 5 minutes back: within tolerance
    expect((await t.ok('getClockStatus')).state).toBe('ok');
    await t.ok('completeSale', sale([line('tab', 1)]));

    t.setNow('2026-10-20T05:00:00Z'); // a day back
    expect(await t.ok('getClockStatus')).toMatchObject({
      state: 'rolled_back',
      behindMinutes: 1440,
    });
    const before = snapshot();
    expect(await t.call('completeSale', sale([line('tab', 1)]))).toMatchObject({
      ok: false,
      error: { code: 'BLOCKED', message: expect.stringContaining('1440 minutes behind') },
    });
    expect(snapshot()).toEqual(before);
    // Signing in again does not clear it.
    await addCashier();
    await signInAs('cash1');
    expect(await t.call('completeSale', sale([line('tab', 1)]))).toMatchObject({
      ok: false,
      error: { code: 'BLOCKED' },
    });
    expect(await t.call('confirmClock', { confirmCorrect: true, note: 'checked' })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    await signInAs('owner', 'correct horse');
    expect(
      (await t.ok('confirmClock', { confirmCorrect: true, note: 'Checked against phone' })).state,
    ).toBe('ok');
    const audit = t.db
      .prepare("SELECT details FROM audit_log WHERE action = 'clock.confirm'")
      .get() as { details: string };
    expect(JSON.parse(audit.details)).toMatchObject({
      previousHighWaterUtc: '2026-10-21T05:00:00.000Z',
      note: 'Checked against phone',
    });
    expect((await t.ok('completeSale', sale([line('tab', 1)]))).businessDate).toBe('2026-10-20');
  });
});

describe('2D GS1 DataMatrix packs', () => {
  const GTIN = '04006381333931';
  const scan = (batch: string, expiry: string, serial?: string) =>
    `]d201${GTIN}17${expiry}10${batch}${serial ? `${GS}21${serial}` : ''}`;

  beforeEach(async () => {
    await stock('EARLY', '2027-01-31', 500);
    await stock('ABC123', '2027-12-31', 500);
  });

  it('matches the pack, pins its batch and sells from that batch instead of FEFO', async () => {
    const r = await t.ok('checkoutLookup', { query: scan('ABC123', '271231', 'SN0001') });
    expect(r).toMatchObject({
      kind: 'gs1_match',
      unitId: product.unitIds.box,
      batch: { batchNo: 'ABC123', expiryDate: '2027-12-31', availableBase: 500 },
      pack: { gtin: GTIN, serial: 'SN0001', batchNo: 'ABC123', expiryDate: '2027-12-31' },
    });
    if (r.kind !== 'gs1_match') throw new Error('unreachable');
    const sold = await t.ok(
      'completeSale',
      sale([line('box', 1, { pinnedBatchId: r.batch!.id, packs: [r.pack!] })]),
    );
    expect(sold.lines[0]).toMatchObject({
      pinned: true,
      serials: ['SN0001'],
      allocations: [{ batchNo: 'ABC123', quantityBase: 100 }],
    });
    expect(batchBalance('EARLY')).toBe(500);

    // The same physical pack cannot be sold twice.
    expect(
      await t.ok('checkoutLookup', { query: scan('ABC123', '271231', 'SN0001') }),
    ).toMatchObject({
      kind: 'scan_problem',
      reason: 'serial_sold',
      message: expect.stringContaining(sold.receiptNo),
    });
    expect(
      await t.call(
        'completeSale',
        sale([line('box', 1, { pinnedBatchId: r.batch!.id, packs: [r.pack!] })]),
      ),
    ).toMatchObject({
      ok: false,
      error: { fieldErrors: { 'lines.0.packs.0': expect.stringContaining('already sold') } },
    });
  });

  it('refuses unknown batches, conflicting expiry, expired packs and unreadable codes', async () => {
    const reasons = async (q: string) => {
      const r = await t.ok('checkoutLookup', { query: q });
      return r.kind === 'scan_problem' ? r.reason : r.kind;
    };
    expect(await reasons(scan('NOPE', '271231'))).toBe('batch_unknown');
    expect(await reasons(scan('ABC123', '280131'))).toBe('expiry_mismatch');
    expect(await reasons(scan('ABC123', '260930'))).toBe('expired');
    expect(await reasons(`]d201${GTIN.slice(0, 13)}517271231`)).toBe('unreadable');
    expect(await reasons(`]d20109501101530003${GS}17271231`)).toBe('gtin_unknown');
    // GTIN-only 2D code: matches the product, no batch pinned (FEFO applies).
    expect(await t.ok('checkoutLookup', { query: `]d201${GTIN}` })).toMatchObject({
      kind: 'gs1_match',
      batch: null,
      pack: null,
    });
  });

  it('validates scanned packs on completion (count, batch, duplicates)', async () => {
    const r = await t.ok('checkoutLookup', { query: scan('ABC123', '271231', 'SN1') });
    if (r.kind !== 'gs1_match') throw new Error('unreachable');
    const pack = r.pack!;
    const bad = async (l: Line, field: string) =>
      expect(await t.call('completeSale', sale([l]))).toMatchObject({
        ok: false,
        error: { fieldErrors: { [field]: expect.any(String) } },
      });
    await bad(line('box', 2, { pinnedBatchId: r.batch!.id, packs: [pack] }), 'lines.0.quantity');
    await bad(
      line('box', 2, { pinnedBatchId: r.batch!.id, packs: [pack, pack] }),
      'lines.0.packs.1',
    );
    await bad(line('box', 1, { packs: [pack] }), 'lines.0.packs');
    const early = t.db.prepare("SELECT id FROM stock_batches WHERE batch_no = 'EARLY'").get() as {
      id: string;
    };
    await bad(line('box', 1, { pinnedBatchId: early.id, packs: [pack] }), 'lines.0.packs.0');
    await bad(
      line('strip', 1, { pinnedBatchId: r.batch!.id, packs: [{ ...pack, serial: 'X' }] }),
      'lines.0.packs.0',
    );
    expect(count('sales')).toBe(0);
  });

  it('accepts a 1D scan of the same GTIN in another length (UPC/EAN padding)', async () => {
    expect(await t.ok('checkoutLookup', { query: GTIN })).toMatchObject({
      kind: 'barcode_match',
      unitId: product.unitIds.box,
    });
  });
});

describe('immutability of sales records (database level)', () => {
  it('rejects edits and deletes of completed sales, payments, allocations and outbox payloads', async () => {
    await stock('B1', '2027-01-31', 100);
    const r = await t.ok('completeSale', sale([line('tab', 1)]));
    const attempts = [
      'UPDATE sales SET total_paisa = 0',
      'DELETE FROM sales',
      'UPDATE sale_items SET unit_price_paisa = 1',
      'DELETE FROM sale_allocations',
      'UPDATE payments SET tendered_paisa = 0',
      "UPDATE print_jobs SET payload = '{}'",
      'DELETE FROM print_jobs',
      "UPDATE outbox_events SET payload = '{}'",
      'DELETE FROM outbox_events',
      "UPDATE sequences SET value = 0 WHERE name = 'receipt'",
      "UPDATE stock_movements SET quantity_base = -1 WHERE kind = 'sale'",
    ];
    for (const sql of attempts) expect(() => t.db.exec(sql), sql).toThrow();
    // Delivery fields may change (print queue, sync in later milestones).
    t.db.exec("UPDATE print_jobs SET status = 'failed', attempts = 1, last_error = 'offline'");
    t.db.exec('UPDATE outbox_events SET attempts = 1');
    expect((await t.ok('getSale', { id: r.id })).printJob).toMatchObject({
      status: 'failed',
      attempts: 1,
      lastError: 'offline',
    });
    // A positive "sale" movement is impossible.
    expect(() =>
      t.db.exec(
        `INSERT INTO stock_movements (product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id, unit_quantity, user_id, occurred_at)
         SELECT product_id, batch_id, 'sale', 5, balance_after_base + 5, 'x', unit_id, 5, user_id, occurred_at FROM stock_movements LIMIT 1`,
      ),
    ).toThrow(/CHECK/);
  });
});

describe('sales history', () => {
  it('lists newest first with totals, filters by receipt and date, and shows detail', async () => {
    await stock('B1', '2027-01-31', 100);
    const a = await t.ok('completeSale', sale([line('tab', 1)]));
    t.setNow('2026-10-22T05:00:00Z');
    const b = await t.ok('completeSale', sale([line('strip', 1), line('tab', 2)]));
    const all = await t.ok('listSales', {});
    expect(all).toMatchObject({ total: 2, totalPaisa: 350 + 3_200 + 700 });
    expect(all.items.map((s) => s.receiptNo)).toEqual([b.receiptNo, a.receiptNo]);
    expect(all.items[0]).toMatchObject({
      lineCount: 2,
      cashierName: 'Owner',
      printStatus: 'pending',
      businessDate: '2026-10-22',
    });
    expect(
      (await t.ok('listSales', { businessDate: '2026-10-21' })).items.map((s) => s.id),
    ).toEqual([a.id]);
    expect((await t.ok('listSales', { query: '000002' })).items.map((s) => s.id)).toEqual([b.id]);
    expect(await t.ok('getSale', { id: b.id })).toEqual({ ...b, alreadyCompleted: false });
    expect(await t.call('getSale', { id: randomUUID() })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    const moves = await t.ok('listMovements', {});
    expect(moves.items.filter((m) => m.kind === 'sale')).toHaveLength(3);
  });
});
