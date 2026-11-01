import { randomUUID } from 'node:crypto';
import { IPC_SCHEMAS } from '@pharmapro/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';
import { attribution } from './shifts';
import type { Place } from './shifts';

/** M6B: shifts and cash drawer (Q-87), counter attribution, per-counter unfinished bills. */
const NOW = '2026-11-01T05:00:00Z';
let t: TestBackend;
let product: ReturnType<typeof productInput>;
let main: string;
let counter2: string;

const count = (sql: string, ...p: unknown[]) =>
  (t.db.prepare(sql).get(...(p as never[])) as { n: number }).n;
const onHand = () =>
  count(
    'SELECT coalesce(sum(quantity_base), 0) AS n FROM stock_balances WHERE product_id = ?',
    product.id,
  );
const saleInput = (quantity = 1) => ({
  saleId: randomUUID(),
  lines: [{ productId: product.id, unitId: product.unitIds.tab, quantity, unitPricePaisa: 350 }],
  payment: { method: 'cash' as const, tenderedPaisa: 350 * quantity },
  expectedTotalPaisa: 350 * quantity,
});
const actor = (username: string) => {
  const u = t.db
    .prepare('SELECT id, username, display_name, role FROM users WHERE username = ?')
    .get(username) as {
    id: string;
    username: string;
    display_name: string;
    role: 'admin' | 'cashier';
  };
  return { id: u.id, username: u.username, displayName: u.display_name, role: u.role };
};
const ctxOf = (username: string) => ({ actor: actor(username), now: new Date(NOW) });
/** A sale as the branch engine makes it for a LAN counter. */
const remoteSale = (username: string, place: Place, input = saleInput()) =>
  t.backend.services.sales!.complete(
    ctxOf(username),
    IPC_SCHEMAS.completeSale.input.parse(input),
    attribution(t.db, place, actor(username), 'sale_attribution'),
  );
async function addCashier(username: string) {
  await t.ok('createUser', {
    username,
    displayName: `Cashier ${username}`,
    role: 'cashier',
    password: 'user-pass-1',
    confirmPassword: 'user-pass-1',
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
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: product.id,
    unitId: product.unitIds.tab,
    quantity: 100,
    batchNo: 'B1',
    expiryDate: '2028-01-31',
    unitCostPaisa: 200,
    sourceNote: 'count',
  });
  await addCashier('cash1');
  await addCashier('cash2');
  const org = await t.ok('createCounter', { code: '2', name: 'Counter 2' });
  main = org.localCounterId;
  counter2 = org.counters.find((c) => c.code === '2')!.id;
  t.db.prepare("UPDATE counters SET status = 'active' WHERE id = ?").run(counter2); // paired
});

describe('single-counter pharmacies are unchanged', () => {
  it('the main counter sells without a shift; each sale is attributed to the main counter', async () => {
    await signInAs('cash1');
    const sale = await t.ok('completeSale', saleInput(2));
    expect(
      t.db
        .prepare('SELECT counter_id, shift_id FROM sale_attribution WHERE sale_id = ?')
        .get(sale.id),
    ).toEqual({
      counter_id: main,
      shift_id: null,
    });
    expect((await t.ok('getCurrentShift')).shift).toBeNull();
  });
});

describe('shifts and the cash drawer', () => {
  it('expected cash = float + cash sales − refunds of the shift; an exact count closes it; a closed shift is final', async () => {
    const shift = await t.ok('openShift', { openingFloatPaisa: 500_000 });
    expect(shift).toMatchObject({ status: 'open', counterId: main, openingFloatPaisa: 500_000 });
    const a = await t.ok('completeSale', saleInput(2)); // 700
    await t.ok('completeSale', saleInput(1)); // 350
    const [line] = (await t.ok('getSaleForReturn', { saleId: a.id })).lines;
    await t.ok('completeReturn', {
      returnId: randomUUID(),
      saleId: a.id,
      kind: 'refund',
      reason: 'changed_mind',
      reasonNote: 'Not needed',
      lines: [
        {
          saleItemId: line!.saleItemId,
          quantity: 1,
          condition: 'sealed_intact',
          stockAction: 'quarantine',
        },
      ],
      expectedRefundPaisa: 350,
      authorization: { mode: 'self' },
      confirmed: true,
    });
    const now = (await t.ok('getCurrentShift')).shift!;
    expect(now).toMatchObject({
      saleCount: 2,
      cashSalesPaisa: 1_050,
      refundCount: 1,
      refundsPaisa: 350,
      expectedCashPaisa: 500_700,
    });
    const closed = await t.ok('closeShift', { shiftId: shift.id, countedCashPaisa: 500_700 });
    expect(closed).toMatchObject({ status: 'closed', variancePaisa: 0, approvedByName: null });
    expect(() =>
      t.db.prepare("UPDATE cashier_shifts SET close_note = 'x' WHERE id = ?").run(shift.id),
    ).toThrow(/final/);
    expect((await t.ok('getCurrentShift')).shift).toBeNull();
  });

  it('a variance above the threshold needs a manager’s approval and an explanation', async () => {
    await signInAs('cash1');
    const shift = await t.ok('openShift', { openingFloatPaisa: 100_000 });
    await t.ok('completeSale', saleInput(1));
    const short = { shiftId: shift.id, countedCashPaisa: 100_350 - 60_000 };
    const refused = await t.call('closeShift', short);
    expect(refused.ok === false && refused.error.code).toBe('FORBIDDEN');
    const wrongPassword = await t.call('closeShift', {
      ...short,
      note: 'Short',
      approval: { username: 'owner', password: 'nope' },
    });
    expect(wrongPassword.ok).toBe(false);
    const noNote = await t.call('closeShift', {
      ...short,
      approval: { username: 'owner', password: 'correct horse' },
    });
    expect(noNote.ok === false && noNote.error.code).toBe('VALIDATION');
    const ok = await t.ok('closeShift', {
      ...short,
      note: 'Rs 600 paid to the courier from the drawer',
      approval: { username: 'owner', password: 'correct horse' },
    });
    expect(ok).toMatchObject({ variancePaisa: -60_000, approvedByName: 'Owner', status: 'closed' });
    // A small difference (within the threshold) closes without approval.
    const s2 = await t.ok('openShift', { openingFloatPaisa: 0 });
    expect(
      (await t.ok('closeShift', { shiftId: s2.id, countedCashPaisa: 10_000 })).variancePaisa,
    ).toBe(10_000);
  });

  it('one open shift per counter: another cashier cannot sell or open a shift there meanwhile', async () => {
    await signInAs('cash1');
    await t.ok('openShift', { openingFloatPaisa: 0 });
    await signInAs('cash2');
    const sale = await t.call('completeSale', saleInput());
    expect(sale.ok === false && sale.error.message).toMatch(/open shift for Cashier cash1/);
    const open = await t.call('openShift', { openingFloatPaisa: 0 });
    expect(open.ok === false && open.error.code).toBe('CONFLICT');
    expect(count('SELECT count(*) AS n FROM sales')).toBe(0);
  });
});

describe('LAN counters (as the branch engine books them)', () => {
  const at2: () => Place = () => ({ counterId: counter2, remote: true });

  it('a LAN counter must sell inside an open shift; the sale is attributed to that counter and shift', () => {
    expect(() => remoteSale('cash1', at2())).toThrow(/Open a shift/);
    expect(count('SELECT count(*) AS n FROM sales')).toBe(0);
    const shift = t.backend.services.shifts!.open(ctxOf('cash1'), counter2, 50_000);
    const sale = remoteSale('cash1', at2());
    expect(
      t.db
        .prepare('SELECT counter_id, shift_id, cashier_id FROM sale_attribution WHERE sale_id = ?')
        .get(sale.id),
    ).toEqual({ counter_id: counter2, shift_id: shift.id, cashier_id: actor('cash1').id });
    expect(t.backend.services.shifts!.current(counter2)).toMatchObject({
      saleCount: 1,
      expectedCashPaisa: 50_350,
    });
  });

  it('a sale arriving after its shift was closed is refused as a whole: no sale, no stock change', async () => {
    const shifts = t.backend.services.shifts!;
    const s = shifts.open(ctxOf('cash1'), counter2, 0);
    remoteSale('cash1', at2());
    const before = onHand();
    await shifts.close(ctxOf('cash1'), counter2, {
      shiftId: s.id,
      countedCashPaisa: 350,
      note: '',
      approval: null,
    });
    const late = saleInput();
    expect(() => remoteSale('cash1', at2(), late)).toThrow(/Open a shift/);
    expect(count('SELECT count(*) AS n FROM sales WHERE id = ?', late.saleId)).toBe(0);
    expect(onHand()).toBe(before);
    // The closed shift's totals did not change.
    expect(shifts.get(s.id)).toMatchObject({ saleCount: 1, variancePaisa: 0 });
  });

  it('a revoked counter cannot sell, even with an open shift', async () => {
    t.backend.services.shifts!.open(ctxOf('cash1'), counter2, 0);
    await t.ok('revokeCounter', { counterId: counter2, reason: 'PC stolen' });
    expect(() => remoteSale('cash1', at2())).toThrow(/not active/);
  });

  it('unfinished bills are kept per counter: the same cashier at two counters never sees the other bill', async () => {
    await signInAs('cash1');
    const drafts = t.backend.services.drafts!;
    const lines = [
      {
        id: randomUUID(),
        product: (await t.ok('refreshCheckoutProducts', { productIds: [product.id] })).items[0]!,
        unitId: product.unitIds.tab,
        quantity: 1,
        pinnedBatchId: null,
        packs: [],
      },
    ];
    const atMain = randomUUID();
    await t.ok('saveCheckoutDraft', { saleId: atMain, lines });
    const atTwo = randomUUID();
    drafts.save(
      ctxOf('cash1'),
      IPC_SCHEMAS.saveCheckoutDraft.input.parse({ saleId: atTwo, lines }),
      at2(),
    );
    expect(drafts.get(ctxOf('cash1'), at2()).draft?.saleId).toBe(atTwo);
    expect((await t.ok('getCheckoutDraft')).draft?.saleId).toBe(atMain);
    // Counter 2 cannot take over the main counter's bill id, nor complete it there.
    expect(() =>
      drafts.save(
        ctxOf('cash1'),
        IPC_SCHEMAS.saveCheckoutDraft.input.parse({ saleId: atMain, lines }),
        at2(),
      ),
    ).toThrow(/another user or counter/);
    t.backend.services.shifts!.open(ctxOf('cash1'), counter2, 0);
    // Another cashier cannot complete counter 2's bill there.
    expect(() => remoteSale('cash2', at2(), { ...saleInput(), saleId: atTwo })).toThrow();
    // Completing it at its own counter removes it from that counter only.
    remoteSale('cash1', at2(), { ...saleInput(), saleId: atTwo });
    expect(drafts.get(ctxOf('cash1'), at2()).draft).toBeNull();
    expect((await t.ok('getCheckoutDraft')).draft?.saleId).toBe(atMain);
  });
});
