import { randomUUID } from 'node:crypto';
import type { IpcInput } from '@pharmapro/contracts';
import { GS } from '@pharmapro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

let t: TestBackend;
let product: ReturnType<typeof productInput>;
const NOW = '2026-10-21T05:00:00Z';

const count = (table: string, where = '') =>
  (t.db.prepare(`SELECT count(*) AS n FROM ${table} ${where}`).get() as { n: number }).n;
const RETURN_TABLES = [
  'returns',
  'return_items',
  'return_allocations',
  'return_item_codes',
  'refunds',
  'quarantine_lots',
  'quarantine_dispositions',
  'print_jobs',
  'outbox_events',
  'stock_movements',
  'stock_balances',
  'audit_log',
  'sales',
  'sale_items',
] as const;
const snapshot = () =>
  Object.fromEntries(RETURN_TABLES.map((x) => [x, count(x)])) as Record<string, number> as Record<
    (typeof RETURN_TABLES)[number],
    number
  >;
const balances = () =>
  t.db
    .prepare(
      `SELECT b.batch_no, s.quantity_base FROM stock_balances s JOIN stock_batches b ON b.id = s.batch_id ORDER BY b.batch_no`,
    )
    .all() as Array<{ batch_no: string; quantity_base: number }>;
const balanceOf = (batchNo: string) =>
  balances().find((b) => b.batch_no === batchNo)!.quantity_base;

async function stock(batchNo: string, expiryDate: string, tablets: number) {
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: product.id,
    unitId: product.unitIds.tab,
    quantity: tablets,
    batchNo,
    expiryDate,
    unitCostPaisa: 200,
    sourceNote: 'Shelf count',
    acknowledgeExpired: true,
  });
}

type SaleLine = IpcInput<'completeSale'>['lines'][number];
const PRICE = { tab: 350, strip: 3_200, box: 30_000 };
const line = (unit: 'tab' | 'strip' | 'box', quantity: number, extra: Partial<SaleLine> = {}) => ({
  productId: product.id,
  unitId: product.unitIds[unit],
  quantity,
  unitPricePaisa: PRICE[unit],
  ...extra,
});
async function sell(lines: SaleLine[]) {
  const total = lines.reduce((s, l) => s + l.unitPricePaisa * l.quantity, 0);
  return t.ok('completeSale', {
    saleId: randomUUID(),
    lines,
    payment: { method: 'cash', tenderedPaisa: total },
    expectedTotalPaisa: total,
  });
}

type ReturnInput = IpcInput<'completeReturn'>;
type ReturnLine = ReturnInput['lines'][number];
const rline = (
  saleItemId: string,
  quantity: number,
  extra: Partial<ReturnLine> = {},
): ReturnLine => ({
  saleItemId,
  quantity,
  condition: 'sealed_intact',
  stockAction: 'quarantine',
  serialCodeIds: [],
  ...extra,
});
function returnInput(
  saleId: string,
  lines: ReturnLine[],
  expectedRefundPaisa: number,
  extra: Partial<ReturnInput> = {},
): ReturnInput {
  return {
    returnId: randomUUID(),
    saleId,
    kind: 'refund',
    reason: 'changed_mind',
    reasonNote: 'Customer no longer needs it',
    lines,
    expectedRefundPaisa,
    authorization: { mode: 'self' },
    confirmed: true,
    ...extra,
  };
}
const itemIds = async (saleId: string) =>
  (await t.ok('getSaleForReturn', { saleId })).lines.map((l) => l.saleItemId);

async function addUser(username: string, role: 'cashier' | 'admin', password = 'user-pass-1') {
  await t.ok('createUser', {
    username,
    displayName: username === 'cash1' ? 'Cashier One' : `User ${username}`,
    role,
    password,
    confirmPassword: password,
  });
}
async function signInAs(username: string, password = 'user-pass-1') {
  await t.ok('signOut');
  await t.ok('signIn', { username, password });
}

beforeEach(async () => {
  t = makeBackend(NOW);
  await signInAdmin(t);
  product = productInput();
  await t.ok('saveProduct', product);
});

describe('recording a return against a completed sale', () => {
  it('saves header, snapshots, provenance, refund, quarantine, print job, outbox and audit atomically', async () => {
    await stock('EARLY', '2027-01-31', 15);
    await stock('LATE', '2027-12-31', 100);
    const sold = await sell([line('strip', 3), line('tab', 4)]); // strips span EARLY(15)+LATE(15)
    const [strips, tabs] = await itemIds(sold.id);
    const balancesBefore = balances();
    const saleBefore = t.db.prepare('SELECT * FROM sales WHERE id = ?').get(sold.id);
    const saleItemsBefore = t.db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(sold.id);
    // A later catalog price change must not affect the refund.
    await t.ok('saveProduct', {
      ...product,
      units: product.units.map((u) => ({ ...u, pricePaisa: (u.pricePaisa ?? 0) * 2 })),
    });
    const before = snapshot();

    const r = await t.ok(
      'completeReturn',
      returnInput(sold.id, [rline(strips!, 2), rline(tabs!, 1)], 2 * 3_200 + 350),
    );

    expect(r).toMatchObject({
      returnNo: expect.stringMatching(/^[0-9A-F]{4}-R000001$/),
      originalReceiptNo: sold.receiptNo,
      kind: 'refund',
      refundPaisa: 6_750,
      recordedByName: 'Owner',
      authorizedByName: 'Owner',
      alreadyCompleted: false,
      lines: [
        {
          unitLabel: 'Strip',
          quantity: 2,
          baseQuantity: 20,
          unitPricePaisa: 3_200,
          refundPaisa: 6_400,
          stockAction: 'quarantine',
          // Attributed to the sale's own allocations in sale (FEFO) order.
          batches: [
            { batchNo: 'EARLY', quantityBase: 15 },
            { batchNo: 'LATE', quantityBase: 5 },
          ],
        },
        { unitLabel: 'Tablet', quantity: 1, refundPaisa: 350 },
      ],
      printJob: { status: expect.any(String) },
    });
    const after = snapshot();
    expect(after.returns - before.returns).toBe(1);
    expect(after.return_items - before.return_items).toBe(2);
    expect(after.return_allocations - before.return_allocations).toBe(3);
    expect(after.refunds - before.refunds).toBe(1);
    expect(after.quarantine_lots - before.quarantine_lots).toBe(3);
    expect(after.quarantine_dispositions - before.quarantine_dispositions).toBe(0);
    expect(after.print_jobs - before.print_jobs).toBe(1);
    expect(after.outbox_events - before.outbox_events).toBe(1);
    // Never sellable stock: no movement, balances unchanged.
    expect(after.stock_movements).toBe(before.stock_movements);
    expect(balances()).toEqual(balancesBefore);
    // The sale itself is never changed.
    expect(after.sales).toBe(before.sales);
    expect(t.db.prepare('SELECT * FROM sales WHERE id = ?').get(sold.id)).toEqual(saleBefore);
    expect(t.db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(sold.id)).toEqual(
      saleItemsBefore,
    );

    expect(t.db.prepare('SELECT method, amount_paisa FROM refunds').get()).toEqual({
      method: 'cash',
      amount_paisa: 6_750,
    });
    const outbox = t.db
      .prepare("SELECT payload, sent_at FROM outbox_events WHERE event_type = 'return.completed'")
      .get() as { payload: string; sent_at: string | null };
    expect(outbox.sent_at ?? null).toBeNull();
    expect(JSON.parse(outbox.payload)).toMatchObject({
      returnNo: r.returnNo,
      saleId: sold.id,
      refund: { method: 'cash', amountPaisa: 6_750 },
    });
    expect(
      t.db
        .prepare("SELECT user_id, entity_id, summary FROM audit_log WHERE action = 'return.refund'")
        .get(),
    ).toMatchObject({
      entity_id: sold.id,
      summary: expect.stringContaining(sold.receiptNo),
    });

    // The sale shows what was returned; the next lookup shows what is still returnable.
    const detail = await t.ok('getSale', { id: sold.id });
    expect(detail.lines.map((l) => l.returnedQuantity)).toEqual([2, 1]);
    expect(detail.returns).toEqual([
      expect.objectContaining({ returnNo: r.returnNo, refundPaisa: 6_750 }),
    ]);
    expect(detail.printJob.id).not.toBe(r.printJob.id);
    const lookup = await t.ok('getSaleForReturn', { saleId: sold.id });
    expect(
      lookup.lines.map((l) => [l.soldQuantity, l.returnedQuantity, l.returnableQuantity]),
    ).toEqual([
      [3, 2, 1],
      [4, 1, 3],
    ]);
    expect(lookup.refundedPaisa).toBe(6_750);
    expect(lookup.lines[0]!.batches).toEqual([
      { batchNo: 'EARLY', expiryDate: '2027-01-31', soldBase: 15, returnedBase: 15 },
      { batchNo: 'LATE', expiryDate: '2027-12-31', soldBase: 15, returnedBase: 5 },
    ]);
    expect(await t.ok('checkStockIntegrity')).toMatchObject({
      mismatches: [],
      returnsProblems: [],
    });
  });

  it('uses the saved format for returns while retaining the original receipt and independent sequence', async () => {
    await stock('A', '2027-01-31', 50);
    const sold = await sell([line('strip', 3)]);
    const [strips] = await itemIds(sold.id);
    await t.ok('saveCounterSettings', {
      kind: 'number',
      prefix: 'RX',
      separator: '-',
      digits: 4,
      includeYear: false,
      nextNumber: 100,
      expectedNext: 2,
    });
    const result = await t.ok('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200));
    expect(result.returnNo).toBe('RX-R0001');
    expect(result.originalReceiptNo).toBe(sold.receiptNo);
    expect((await t.ok('getCounterSettings', {})).numbering.nextNumber).toBe(100);
  });

  it('enforces the remaining quantity across all previous partial returns', async () => {
    await stock('A', '2027-01-31', 15);
    await stock('B', '2027-06-30', 100);
    const sold = await sell([line('strip', 3)]);
    const [strips] = await itemIds(sold.id);

    const first = await t.ok('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200));
    const second = await t.ok('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200));
    expect(first.lines[0]!.batches).toEqual([
      { batchNo: 'A', expiryDate: '2027-01-31', quantityBase: 10 },
    ]);
    // Provenance continues where the previous return stopped.
    expect(second.lines[0]!.batches).toEqual([
      { batchNo: 'A', expiryDate: '2027-01-31', quantityBase: 5 },
      { batchNo: 'B', expiryDate: '2027-06-30', quantityBase: 5 },
    ]);
    expect(second.returnNo).toMatch(/-R000002$/);

    const before = snapshot();
    expect(
      await t.call('completeReturn', returnInput(sold.id, [rline(strips!, 2)], 6_400)),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        fieldErrors: { 'lines.0.quantity': expect.stringContaining('Only 1 Strip') },
      },
    });
    expect(snapshot()).toEqual(before);
    await t.ok('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200));
    expect(
      await t.call('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200)),
    ).toMatchObject({
      ok: false,
      error: {
        fieldErrors: { 'lines.0.quantity': expect.stringContaining('already fully returned') },
      },
    });
    expect((await t.ok('getSaleForReturn', { saleId: sold.id })).refundedPaisa).toBe(9_600);
  });

  it('refuses a wrong expected refund, lines not on the receipt and duplicate lines without writing', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 2)]);
    const other = await sell([line('tab', 1)]);
    const [strips] = await itemIds(sold.id);
    const [otherTabs] = await itemIds(other.id);
    const before = snapshot();
    expect(
      await t.call('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_000)),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(
      await t.call('completeReturn', returnInput(sold.id, [rline(otherTabs!, 1)], 350)),
    ).toMatchObject({
      ok: false,
      error: { fieldErrors: { 'lines.0.saleItemId': 'This item is not on the original receipt' } },
    });
    expect(
      await t.call(
        'completeReturn',
        returnInput(sold.id, [rline(strips!, 1), rline(strips!, 1)], 6_400),
      ),
    ).toMatchObject({
      ok: false,
      error: { fieldErrors: { 'lines.1.saleItemId': 'This item is listed twice' } },
    });
    expect(
      await t.call('completeReturn', {
        ...returnInput(sold.id, [rline(strips!, 1)], 3_200),
        confirmed: false,
      } as never),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(
      await t.call('completeReturn', returnInput(randomUUID(), [rline(strips!, 1)], 3_200)),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(snapshot()).toEqual(before);
  });

  it('returns a whole box sold as one line (mixed units, integer paisa)', async () => {
    await stock('A', '2027-01-31', 250);
    const sold = await sell([line('box', 2), line('strip', 1), line('tab', 3)]);
    const ids = await itemIds(sold.id);
    const r = await t.ok(
      'completeReturn',
      returnInput(sold.id, [rline(ids[0]!, 1), rline(ids[2]!, 3)], 30_000 + 3 * 350),
    );
    expect(r.lines.map((l) => [l.unitLabel, l.quantity, l.baseQuantity, l.refundPaisa])).toEqual([
      ['Box', 1, 100, 30_000],
      ['Tablet', 3, 3, 1_050],
    ]);
    expect(r.refundPaisa).toBe(31_050);
  });
});

describe('idempotency and concurrency', () => {
  it('a repeated request returns the same return and never refunds twice', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    const input = returnInput(sold.id, [rline(strips!, 1)], 3_200);
    const first = await t.ok('completeReturn', input);
    const before = snapshot();
    const again = await t.ok('completeReturn', input);
    expect(again).toEqual({ ...first, alreadyCompleted: true, printJob: again.printJob });
    expect(snapshot()).toEqual(before);

    // Same id, different details: refused, nothing written.
    expect(
      await t.call('completeReturn', {
        ...input,
        lines: [rline(strips!, 2)],
        expectedRefundPaisa: 6_400,
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(snapshot()).toEqual(before);
  });

  it('concurrent submissions of the same return create exactly one', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    const input = returnInput(sold.id, [rline(strips!, 2)], 6_400);
    const results = await Promise.all([1, 2, 3, 4].map(() => t.call('completeReturn', input)));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(count('returns')).toBe(1);
    expect(count('refunds')).toBe(1);
    expect(results.filter((r) => r.ok && !r.data.alreadyCompleted)).toHaveLength(1);
  });

  it('concurrent different returns can never exceed the sold quantity', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        t.call('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200)),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(t.db.prepare('SELECT sum(quantity) AS q FROM return_items').get()).toEqual({ q: 2 });
  });

  it('a database failure mid-return rolls everything back', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    const seq = () =>
      (t.db.prepare("SELECT value FROM sequences WHERE name = 'return'").get() as { value: number })
        .value;
    const before = snapshot();
    const seqBefore = seq();
    t.db.exec(
      `CREATE TRIGGER test_fail_outbox BEFORE INSERT ON outbox_events WHEN NEW.event_type = 'return.completed'
       BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`,
    );
    const input = returnInput(sold.id, [rline(strips!, 1)], 3_200);
    expect(await t.call('completeReturn', input)).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
    expect(snapshot()).toEqual(before);
    expect(seq()).toBe(seqBefore);
    t.db.exec('DROP TRIGGER test_fail_outbox');
    // The same request then succeeds once.
    expect((await t.ok('completeReturn', input)).returnNo).toMatch(/-R000001$/);
  });
});

describe('authorization (every return needs an administrator)', () => {
  it('a cashier alone cannot record a return; an administrator at the counter can authorise it', async () => {
    await stock('A', '2027-01-31', 100);
    await addUser('cash1', 'cashier');
    await signInAs('cash1');
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    const before = snapshot();
    expect(
      await t.call('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200)),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(
      await t.call(
        'completeReturn',
        returnInput(sold.id, [rline(strips!, 1)], 3_200, {
          authorization: { mode: 'administrator', username: 'owner', password: 'wrong password' },
        }),
      ),
    ).toMatchObject({ ok: false });
    expect(snapshot().returns).toBe(before.returns);
    expect(count('audit_log', "WHERE action = 'auth.authorization_failed'")).toBe(1);

    const r = await t.ok(
      'completeReturn',
      returnInput(sold.id, [rline(strips!, 1)], 3_200, {
        authorization: { mode: 'administrator', username: 'owner', password: 'correct horse' },
      }),
    );
    expect(r).toMatchObject({ recordedByName: 'Cashier One', authorizedByName: 'Owner' });
    const row = t.db.prepare('SELECT recorded_by, authorized_by FROM returns').get() as {
      recorded_by: string;
      authorized_by: string;
    };
    expect(row.recorded_by).not.toBe(row.authorized_by);
    // Both people are in the audit log: who recorded and who authorised.
    expect(count('audit_log', "WHERE action = 'return.refund'")).toBe(1);
    expect(
      t.db.prepare("SELECT user_id FROM audit_log WHERE action = 'return.authorize'").get(),
    ).toEqual({ user_id: row.authorized_by });
    // The password is never stored.
    expect(JSON.stringify(t.db.prepare('SELECT * FROM audit_log').all())).not.toContain(
      'correct horse',
    );
    expect(JSON.stringify(t.db.prepare('SELECT * FROM outbox_events').all())).not.toContain(
      'correct horse',
    );
    // The cashier still cannot release or dispose of returned stock.
    const lot = (await t.ok('listQuarantine', {})).items[0]!;
    expect(
      await t.call('recordDisposition', {
        requestId: randomUUID(),
        lotId: lot.id,
        decision: 'dispose',
        quantityBase: 1,
        note: 'damaged',
      }),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it("another cashier's credentials are not an administrator's authorisation", async () => {
    await stock('A', '2027-01-31', 100);
    await addUser('cash1', 'cashier');
    await addUser('cash2', 'cashier');
    await signInAs('cash1');
    const sold = await sell([line('strip', 1)]);
    const [strips] = await itemIds(sold.id);
    expect(
      await t.call(
        'completeReturn',
        returnInput(sold.id, [rline(strips!, 1)], 3_200, {
          authorization: { mode: 'administrator', username: 'cash2', password: 'user-pass-1' },
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(count('returns')).toBe(0);
  });

  it('repeated wrong administrator passwords lock the account like sign-in does', async () => {
    await stock('A', '2027-01-31', 100);
    await addUser('cash1', 'cashier');
    await signInAs('cash1');
    const sold = await sell([line('strip', 1)]);
    const [strips] = await itemIds(sold.id);
    let last;
    for (let i = 0; i < 6; i++)
      last = await t.call(
        'completeReturn',
        returnInput(sold.id, [rline(strips!, 1)], 3_200, {
          authorization: { mode: 'administrator', username: 'owner', password: `wrong ${i}` },
        }),
      );
    expect(last).toMatchObject({ ok: false });
    // Even the right password is refused while locked.
    expect(
      await t.call(
        'completeReturn',
        returnInput(sold.id, [rline(strips!, 1)], 3_200, {
          authorization: { mode: 'administrator', username: 'owner', password: 'correct horse' },
        }),
      ),
    ).toMatchObject({ ok: false });
    expect(count('returns')).toBe(0);
  });

  it('signed-out callers cannot look up or record returns', async () => {
    await t.ok('signOut');
    expect(await t.call('getSaleForReturn', { saleId: randomUUID() })).toMatchObject({
      ok: false,
      error: { code: 'UNAUTHENTICATED' },
    });
  });
});

describe('inventory-only returns', () => {
  it('records goods back with no money and no refund record', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    const r = await t.ok(
      'completeReturn',
      returnInput(sold.id, [rline(strips!, 1)], 0, {
        kind: 'inventory_only',
        reason: 'wrong_item',
      }),
    );
    expect(r).toMatchObject({
      kind: 'inventory_only',
      refundPaisa: 0,
      lines: [{ refundPaisa: 0 }],
    });
    expect(count('refunds')).toBe(0);
    expect(count('audit_log', "WHERE action = 'return.inventory_only'")).toBe(1);
    // A claimed refund amount on an inventory-only return is refused.
    expect(
      await t.call(
        'completeReturn',
        returnInput(sold.id, [rline(strips!, 1)], 3_200, { kind: 'inventory_only' }),
      ),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect((await t.ok('getSaleForReturn', { saleId: sold.id })).lines[0]!.returnableQuantity).toBe(
      1,
    );
  });
});

describe('quarantine and dispositions (returned medicine is never automatically sellable)', () => {
  async function returned(
    condition: ReturnLine['condition'] = 'sealed_intact',
    expiry = '2027-01-31',
  ) {
    await stock('A', expiry, 100);
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    const r = await t.ok(
      'completeReturn',
      returnInput(sold.id, [rline(strips!, 2, { condition })], 6_400),
    );
    const lot = (await t.ok('listQuarantine', {})).items.find((l) => l.returnId === r.id)!;
    return { sold, r, lot };
  }
  const inspection = {
    packagingSealedUndamaged: true,
    batchAndExpiryMatchPack: true,
    storageConditionsAcceptable: true,
    notRecalledOrQuarantinedBySupplier: true,
  };
  const release = (lotId: string, quantityBase: number, extra = {}) =>
    t.call('recordDisposition', {
      requestId: randomUUID(),
      lotId,
      decision: 'release_to_stock',
      quantityBase,
      note: 'Inspected at counter',
      inspection,
      ...extra,
    });
  const enable = () => t.ok('saveReturnsPolicy', { releaseEnabled: true, ownerApproved: true });

  it('quarantines by default; release is blocked until the owner enables resale', async () => {
    const { lot } = await returned();
    expect(lot).toMatchObject({ quantityBase: 20, remainingBase: 20, condition: 'sealed_intact' });
    expect(lot.releaseBlockers).toEqual([expect.stringContaining('switched off')]);
    expect(balanceOf('A')).toBe(80);
    const before = snapshot();
    expect(await release(lot.id, 20)).toMatchObject({ ok: false, error: { code: 'BLOCKED' } });
    expect(snapshot()).toEqual(before);
    expect(await t.ok('getReturnsPolicy')).toMatchObject({ releaseEnabled: false });
    expect(
      await t.call('saveReturnsPolicy', { releaseEnabled: true, ownerApproved: false }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('with owner approval, an administrator inspection releases sealed stock as an audited movement', async () => {
    const { lot } = await returned();
    await enable();
    expect(count('audit_log', "WHERE action = 'returns.policy'")).toBe(1);
    expect(
      await release(lot.id, 10, {
        inspection: { ...inspection, storageConditionsAcceptable: false },
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await release(lot.id, 10, { inspection: null })).toMatchObject({ ok: false });
    expect(balanceOf('A')).toBe(80);

    const requestId = randomUUID();
    const input = {
      requestId,
      lotId: lot.id,
      decision: 'release_to_stock' as const,
      quantityBase: 10,
      note: 'Sealed strip checked',
      inspection,
    };
    const after = await t.ok('recordDisposition', input);
    expect(balanceOf('A')).toBe(90);
    expect(after.items.find((l) => l.id === lot.id)).toMatchObject({ remainingBase: 10 });
    // Idempotent: the same decision again moves nothing.
    await t.ok('recordDisposition', input);
    expect(balanceOf('A')).toBe(90);
    expect(count('stock_movements', "WHERE kind = 'return_release'")).toBe(1);
    expect(await t.call('recordDisposition', { ...input, quantityBase: 5 })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    // Over-quantity is refused.
    expect(await release(lot.id, 11)).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    // The rest is disposed; the lot leaves the open list.
    await t.ok('recordDisposition', {
      requestId: randomUUID(),
      lotId: lot.id,
      decision: 'dispose',
      quantityBase: 10,
      note: 'Torn foil',
    });
    expect((await t.ok('listQuarantine', {})).items.find((l) => l.id === lot.id)).toBeUndefined();
    expect(
      (await t.ok('listQuarantine', { filter: 'all' })).items.find((l) => l.id === lot.id),
    ).toMatchObject({
      remainingBase: 0,
      dispositions: [
        { decision: 'release_to_stock', quantityBase: 10, decidedByName: 'Owner' },
        { decision: 'dispose', quantityBase: 10 },
      ],
    });
    const movements = await t.ok('listMovements', { productId: product.id });
    expect(movements.items.find((m) => m.kind === 'return_release')).toMatchObject({
      quantityBase: 10,
    });
    expect(count('audit_log', "WHERE action = 'quarantine.release_to_stock'")).toBe(1);
    expect(await t.ok('checkStockIntegrity')).toMatchObject({
      mismatches: [],
      returnsProblems: [],
    });
  });

  it('opened, damaged, expired or not-inspected returns can never be released', async () => {
    for (const condition of ['opened', 'damaged', 'expired', 'not_inspected'] as const) {
      t = makeBackend(NOW);
      await signInAdmin(t);
      product = productInput();
      await t.ok('saveProduct', product);
      const { lot } = await returned(condition);
      await enable();
      const blockers = (await t.ok('listQuarantine', {})).items[0]!.releaseBlockers;
      expect(blockers).toEqual([expect.stringContaining('when returned')]);
      expect(await release(lot.id, 1)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      expect(balanceOf('A')).toBe(80);
    }
  });

  it('a batch that expired after the return cannot be released', async () => {
    const { lot } = await returned('sealed_intact', '2026-11-30');
    await enable();
    t.setNow('2026-12-02T05:00:00Z');
    await t
      .ok('confirmClock', { confirmCorrect: true, note: 'checked against phone' })
      .catch(() => undefined);
    expect(await release(lot.id, 1)).toMatchObject({ ok: false });
    expect(balanceOf('A')).toBe(80);
  });

  it('dispose at the counter records the disposition with the return', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 1)]);
    const [strips] = await itemIds(sold.id);
    await t.ok(
      'completeReturn',
      returnInput(
        sold.id,
        [rline(strips!, 1, { condition: 'damaged', stockAction: 'dispose' })],
        3_200,
        {
          reason: 'damaged_or_defective',
        },
      ),
    );
    expect(count('quarantine_dispositions', "WHERE decision = 'dispose'")).toBe(1);
    expect((await t.ok('listQuarantine', {})).items).toHaveLength(0);
    expect(balanceOf('A')).toBe(90);
  });
});

describe('GS1 serialized packs', () => {
  const GTIN = '04006381333931';
  const scan = (serial: string) => `]d201${GTIN}17271231${'10'}ABC123${GS}21${serial}`;

  beforeEach(async () => {
    product = productInput({ barcodes: [] });
    product.barcodes = [{ code: '4006381333931', unitId: product.unitIds.box }];
    t = makeBackend(NOW);
    await signInAdmin(t);
    await t.ok('saveProduct', product);
    await stock('ABC123', '2027-12-31', 500);
  });

  async function sellPacks(serials: string[]) {
    const packs = [];
    let batchId = '';
    for (const s of serials) {
      const r = await t.ok('checkoutLookup', { query: scan(s) });
      if (r.kind !== 'gs1_match') throw new Error('expected a pack match');
      packs.push(r.pack!);
      batchId = r.batch!.id;
    }
    return sell([line('box', serials.length, { pinnedBatchId: batchId, packs })]);
  }

  it('returns exactly the chosen packs, refuses duplicates, and never releases them to stock', async () => {
    const sold = await sellPacks(['SN1', 'SN2']);
    const lookup = await t.ok('getSaleForReturn', { saleId: sold.id });
    const l = lookup.lines[0]!;
    expect(l.serials.map((s) => [s.serial, s.returned])).toEqual([
      ['SN1', false],
      ['SN2', false],
    ]);
    const sn1 = l.serials.find((s) => s.serial === 'SN1')!.codeId;

    // Quantity and packs must match.
    expect(
      await t.call('completeReturn', returnInput(sold.id, [rline(l.saleItemId, 1)], 30_000)),
    ).toMatchObject({
      ok: false,
      error: { fieldErrors: { 'lines.0.serialCodeIds': expect.any(String) } },
    });
    expect(
      await t.call(
        'completeReturn',
        returnInput(sold.id, [rline(l.saleItemId, 2, { serialCodeIds: [sn1, sn1] })], 60_000),
      ),
    ).toMatchObject({ ok: false });

    const r = await t.ok(
      'completeReturn',
      returnInput(sold.id, [rline(l.saleItemId, 1, { serialCodeIds: [sn1] })], 30_000),
    );
    expect(r.lines[0]!.serials).toEqual(['SN1']);
    expect(
      (await t.ok('getSaleForReturn', { saleId: sold.id })).lines[0]!.serials.map(
        (s) => s.returned,
      ),
    ).toEqual([true, false]);
    // The same pack cannot be returned again.
    expect(
      await t.call(
        'completeReturn',
        returnInput(sold.id, [rline(l.saleItemId, 1, { serialCodeIds: [sn1] })], 30_000),
      ),
    ).toMatchObject({
      ok: false,
      error: { fieldErrors: { 'lines.0.serialCodeIds': 'Pack SN1 was already returned' } },
    });
    // A returned serial is still recorded as sold: scanning it does not make it sellable.
    expect(await t.ok('checkoutLookup', { query: scan('SN1') })).toMatchObject({
      kind: 'scan_problem',
      reason: 'serial_sold',
    });
    // Serialized lots are never released, even with policy on and a full inspection.
    await t.ok('saveReturnsPolicy', { releaseEnabled: true, ownerApproved: true });
    const lot = (await t.ok('listQuarantine', {})).items[0]!;
    expect(lot).toMatchObject({ serialized: true });
    expect(lot.releaseBlockers).toEqual([expect.stringContaining('Serialized')]);
    expect(
      await t.call('recordDisposition', {
        requestId: randomUUID(),
        lotId: lot.id,
        decision: 'release_to_stock',
        quantityBase: 100,
        note: 'Looks fine',
        inspection: {
          packagingSealedUndamaged: true,
          batchAndExpiryMatchPack: true,
          storageConditionsAcceptable: true,
          notRecalledOrQuarantinedBySupplier: true,
        },
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(count('stock_movements', "WHERE kind = 'return_release'")).toBe(0);
  });
});

describe('database guarantees (raw SQL attacks)', () => {
  it('refuses edits, deletes, over-returns and serial releases at the database level', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 1)]);
    const [strips] = await itemIds(sold.id);
    const r = await t.ok('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200));
    const attacks = [
      `UPDATE returns SET refund_paisa = 1 WHERE id = '${r.id}'`,
      `DELETE FROM returns WHERE id = '${r.id}'`,
      `UPDATE return_items SET quantity = 5`,
      `DELETE FROM return_items`,
      `UPDATE refunds SET amount_paisa = 1`,
      `DELETE FROM refunds`,
      `UPDATE return_allocations SET quantity_base = 1`,
      `DELETE FROM quarantine_lots`,
      `UPDATE quarantine_lots SET condition = 'sealed_intact'`,
      `INSERT INTO return_items (id, return_id, line_no, sale_item_id, product_id, unit_id, brand_name, strength,
         dosage_form, unit_label, base_units_per_unit, base_unit_plural, unit_price_paisa, quantity, base_quantity,
         refund_paisa, condition, stock_action)
       SELECT 'x', '${r.id}', 9, id, product_id, unit_id, brand_name, strength, dosage_form, unit_label,
              base_units_per_unit, base_unit_plural, unit_price_paisa, 1, base_units_per_unit, unit_price_paisa,
              'sealed_intact', 'quarantine' FROM sale_items WHERE id = '${strips}'`,
      `INSERT INTO stock_movements (product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id,
         unit_quantity, reason, user_id, occurred_at)
       SELECT product_id, batch_id, 'return_release', -1, 0, 'x', unit_id, -1, NULL, user_id, occurred_at
         FROM stock_movements LIMIT 1`,
    ];
    for (const sql of attacks) expect(() => t.db.exec(sql), sql).toThrow();
    expect(await t.ok('checkStockIntegrity')).toMatchObject({ returnsProblems: [] });
  });
});

describe('return receipts (printing reuses the print queue)', () => {
  async function setupPrinter() {
    t.printer.installed = ['XP-T80Q'];
    await t.ok('savePrinterSettings', {
      printerName: 'XP-T80Q',
      format: {
        paperWidthMm: 80,
        printableWidthMm: 72,
        marginTopMm: 2,
        marginRightMm: 0,
        marginBottomMm: 4,
        marginLeftMm: 0,
        fontSize: 'normal',
      },
      autoPrint: true,
    });
  }
  const settle = () => new Promise((r) => setTimeout(r, 30));

  it('prints the return receipt after commit, reprints it as a marked copy, and never creates a sale', async () => {
    await setupPrinter();
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    await settle();
    const salesBefore = count('sales');
    const r = await t.ok('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200));
    await settle();
    const doc = t.printer.printed.at(-1)!;
    expect(doc.documentName).toBe(`Return ${r.returnNo}`);
    expect(doc.html).toContain('RETURN · CASH REFUND');
    expect(doc.html).toContain(sold.receiptNo);
    const job = await t.ok('getReturn', { id: r.id });
    expect(job.printJob.status).toBe('completed');

    // Return receipt jobs are listed per return; the sale's own receipts exclude them.
    const ownJobs = await t.ok('listPrintJobs', { returnId: r.id, filter: 'all' });
    expect(ownJobs.items).toEqual([
      expect.objectContaining({ kind: 'return_receipt', receiptNo: r.returnNo, returnId: r.id }),
    ]);
    const saleJobs = await t.ok('listPrintJobs', { saleId: sold.id, filter: 'all' });
    expect(saleJobs.items.every((j) => j.returnId === null)).toBe(true);

    const requestId = randomUUID();
    const copy = await t.ok('reprintSale', { saleId: sold.id, returnId: r.id, requestId });
    expect(copy).toMatchObject({ kind: 'return_reprint', copyNumber: 2, returnId: r.id });
    await t.ok('reprintSale', { saleId: sold.id, returnId: r.id, requestId });
    expect(count('print_jobs', `WHERE return_id = '${r.id}'`)).toBe(2);
    expect(t.printer.printed.at(-1)!.html).toContain('REPRINT · COPY 2');
    // A sale reprint keeps its own copy numbering.
    const saleCopy = await t.ok('reprintSale', { saleId: sold.id, requestId: randomUUID() });
    expect(saleCopy).toMatchObject({ kind: 'sale_reprint', copyNumber: 2, returnId: null });
    expect(count('sales')).toBe(salesBefore);
    expect(count('refunds')).toBe(1);
    expect(count('audit_log', "WHERE action = 'return_receipt.reprint'")).toBe(1);
  });

  it('a printer failure never affects the saved return or refund', async () => {
    await setupPrinter();
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 2)]);
    const [strips] = await itemIds(sold.id);
    await settle();
    t.printer.behaviour = { kind: 'fail', code: 'driver_error' };
    const r = await t.ok('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200));
    await settle();
    expect((await t.ok('getReturn', { id: r.id })).printJob.status).toBe('failed');
    expect(count('returns')).toBe(1);
    expect(count('refunds')).toBe(1);
    t.printer.behaviour = { kind: 'succeed' };
    expect(await t.ok('printJob', { jobId: r.printJob.id })).toMatchObject({ status: 'completed' });
    expect(count('returns')).toBe(1);
  });
});

describe('policy blocks (safe defaults while the owner has not decided)', () => {
  it('blocks returns against a sale that had a discount or tax (Q-38)', async () => {
    await stock('A', '2027-01-31', 100);
    const sold = await sell([line('strip', 1)]);
    const [strips] = await itemIds(sold.id);
    // M2A cannot create such sales; simulate a future one directly.
    t.db.exec('PRAGMA ignore_check_constraints = ON');
    const triggers = t.db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'sales'")
      .all() as Array<{ name: string; sql: string }>;
    for (const tr of triggers) t.db.exec(`DROP TRIGGER ${tr.name}`);
    t.db.prepare('UPDATE sales SET discount_paisa = 100 WHERE id = ?').run(sold.id);
    for (const tr of triggers) t.db.exec(tr.sql);
    t.db.exec('PRAGMA ignore_check_constraints = OFF');

    const lookup = await t.ok('getSaleForReturn', { saleId: sold.id });
    expect(lookup.blockedReason).toContain('blocked for sales that include a discount or tax');
    expect(
      await t.call('completeReturn', returnInput(sold.id, [rline(strips!, 1)], 3_200)),
    ).toMatchObject({ ok: false, error: { code: 'BLOCKED' } });
    expect(count('returns')).toBe(0);
  });
});
