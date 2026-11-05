import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

/** Customers and credit (khata): limits, honest cash, payments, returns, cashiers. */
let t: TestBackend;
let product: ReturnType<typeof productInput>;

const val = (sql: string, ...p: unknown[]) =>
  (t.db.prepare(sql).get(...(p as never[])) as { v: number }).v;

const sale = (quantity: number, tendered: number, customerId: string | null, onAccount = 0) => ({
  saleId: randomUUID(),
  lines: [{ productId: product.id, unitId: product.unitIds.tab, quantity, unitPricePaisa: 350 }],
  payment: {
    method: 'cash' as const,
    tenderedPaisa: tendered,
    customerId,
    onAccountPaisa: onAccount,
  },
  expectedTotalPaisa: 350 * quantity,
});

async function customer(limit: number, name = 'Bashir Ahmed', phone: string | null = null) {
  return t.ok('saveCustomer', {
    id: randomUUID(),
    name,
    phone,
    notes: null,
    creditLimitPaisa: limit,
  });
}

beforeEach(async () => {
  t = makeBackend('2026-11-01T05:00:00Z');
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
});

describe('customers and credit (khata)', () => {
  it('puts part of a bill on account: payments still add up, only cash counts as cash', async () => {
    const c = await customer(5_000);
    const s = await t.ok('completeSale', sale(4, 500, c.id, 900)); // total 1,400: 500 cash + 900 khata
    expect(s).toMatchObject({
      totalPaisa: 1_400,
      cashPaisa: 500,
      onAccountPaisa: 900,
      tenderedPaisa: 500,
      changePaisa: 0,
      customer: { id: c.id, name: 'Bashir Ahmed' },
    });
    expect(val('SELECT sum(amount_paisa) AS v FROM payments WHERE sale_id = ?', s.id)).toBe(1_400);
    expect(
      val(
        "SELECT sum(amount_paisa) AS v FROM payments WHERE sale_id = ? AND method = 'cash'",
        s.id,
      ),
    ).toBe(500);
    const list = await t.ok('listCustomers', { query: 'bashir' });
    expect(list.items[0]!.balancePaisa).toBe(900);
    expect(list.totalOwedPaisa).toBe(900);
    // The printed receipt shows the khata part and the customer.
    const job = t.db.prepare('SELECT payload FROM print_jobs WHERE sale_id = ?').get(s.id) as {
      payload: string;
    };
    expect(JSON.parse(job.payload)).toMatchObject({
      customerName: 'Bashir Ahmed',
      onAccountPaisa: 900,
    });
  });

  it('refuses credit over the limit, without a customer, or for a customer with no credit', async () => {
    const c = await customer(1_000);
    await t.ok('completeSale', sale(2, 0, c.id, 700)); // owes 700
    const over = await t.call('completeSale', sale(1, 0, c.id, 350)); // 1,050 > 1,000
    expect(over).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(JSON.stringify(over)).toMatch(/over the limit/);
    expect(await t.call('completeSale', sale(1, 0, null, 350))).toMatchObject({ ok: false });
    const cashOnly = await customer(0, 'Walk-in Regular');
    expect(await t.call('completeSale', sale(1, 0, cashOnly.id, 350))).toMatchObject({ ok: false });
    // A cash sale can still be linked to that customer for their history.
    const linked = await t.ok('completeSale', sale(1, 350, cashOnly.id));
    expect(linked.customer?.name).toBe('Walk-in Regular');
    expect(val('SELECT count(*) AS v FROM customer_ledger')).toBe(1);
  });

  it('receives a payment once, never more than owed, and it goes into the expected cash', async () => {
    const c = await customer(5_000);
    await t.ok('completeSale', sale(4, 0, c.id, 1_400));
    const requestId = randomUUID();
    const after = await t.ok('receiveCustomerPayment', {
      requestId,
      customerId: c.id,
      amountPaisa: 1_000,
      note: null,
    });
    expect(after.customer.balancePaisa).toBe(400);
    expect(after.entries.map((e) => [e.kind, e.amountPaisa, e.balanceAfterPaisa])).toEqual([
      ['payment', -1_000, 400],
      ['sale', 1_400, 1_400],
    ]);
    // Repeating the same request records nothing new.
    await t.ok('receiveCustomerPayment', {
      requestId,
      customerId: c.id,
      amountPaisa: 1_000,
      note: null,
    });
    expect((await t.ok('getCustomerStatement', { customerId: c.id })).customer.balancePaisa).toBe(
      400,
    );
    expect(
      await t.call('receiveCustomerPayment', {
        requestId: randomUUID(),
        customerId: c.id,
        amountPaisa: 500,
        note: null,
      }),
    ).toMatchObject({ ok: false });
  });

  it.each(['customer', 'amount', 'note', 'kind'] as const)(
    'refuses a payment request id reused with a different %s without changing the ledger',
    async (changed) => {
      const c = await customer(5_000);
      const other = await customer(5_000, 'Other customer');
      await t.ok('completeSale', sale(4, 0, c.id, 1_400));
      const input = { requestId: randomUUID(), customerId: c.id, amountPaisa: 500, note: null };
      await t.ok('receiveCustomerPayment', input);
      const result =
        changed === 'kind'
          ? await t.call('adjustCustomerBalance', {
              ...input,
              amountPaisa: -500,
              note: 'Correction',
            })
          : await t.call('receiveCustomerPayment', {
              ...input,
              ...(changed === 'customer' ? { customerId: other.id } : {}),
              ...(changed === 'amount' ? { amountPaisa: 600 } : {}),
              ...(changed === 'note' ? { note: 'Different payment' } : {}),
            });
      expect(result).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      expect((await t.ok('getCustomerStatement', { customerId: c.id })).customer.balancePaisa).toBe(
        900,
      );
      expect((await t.ok('getCustomerStatement', { customerId: other.id })).entries).toEqual([]);
      expect(val('SELECT count(*) AS v FROM customer_ledger')).toBe(2);
    },
  );

  it('replays an identical adjustment but refuses changed details and payment collisions', async () => {
    const c = await customer(5_000);
    const input = {
      requestId: randomUUID(),
      customerId: c.id,
      amountPaisa: 1_000,
      note: 'Paper khata',
    };
    await t.ok('adjustCustomerBalance', input);
    await t.ok('adjustCustomerBalance', input);
    expect(await t.call('adjustCustomerBalance', { ...input, amountPaisa: 2_000 })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(await t.call('receiveCustomerPayment', input)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect((await t.ok('getCustomerStatement', { customerId: c.id })).customer.balancePaisa).toBe(
      1_000,
    );
    expect(val('SELECT count(*) AS v FROM customer_ledger')).toBe(1);
  });

  it("does not book a customer payment into another cashier's open drawer", async () => {
    const c = await customer(5_000);
    await t.ok('completeSale', sale(4, 0, c.id, 1_400));
    const shift = await t.ok('openShift', { openingFloatPaisa: 1_000 });
    await t.ok('createUser', {
      username: 'cash1',
      displayName: 'Cashier One',
      role: 'cashier',
      password: 'user-pass-1',
      confirmPassword: 'user-pass-1',
    });
    await t.ok('signOut');
    await t.ok('signIn', { username: 'cash1', password: 'user-pass-1' });
    expect(
      await t.call('receiveCustomerPayment', {
        requestId: randomUUID(),
        customerId: c.id,
        amountPaisa: 500,
        note: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect((await t.ok('getCustomerStatement', { customerId: c.id })).customer.balancePaisa).toBe(
      1_400,
    );
    expect(
      val('SELECT count(*) AS v FROM customer_payment_attribution WHERE shift_id = ?', shift.id),
    ).toBe(0);
  });

  it('refuses oversized adjustments before writing any ledger or audit entry', async () => {
    const c = await customer(5_000);
    await t.ok('completeSale', sale(1, 0, c.id, 350));
    const before = val('SELECT count(*) AS v FROM audit_log');
    expect(
      await t.call('adjustCustomerBalance', {
        requestId: randomUUID(),
        customerId: c.id,
        amountPaisa: Number.MAX_SAFE_INTEGER,
        note: 'Oversized adjustment',
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(val('SELECT count(*) AS v FROM audit_log')).toBe(before);
    expect((await t.ok('getCustomerStatement', { customerId: c.id })).customer.balancePaisa).toBe(
      350,
    );
  });

  it('refuses an adjustment that would overflow an existing balance', async () => {
    const c = await customer(5_000);
    t.db
      .prepare(
        `INSERT INTO customer_ledger (id, customer_id, kind, amount_paisa, note, created_at, created_by)
      SELECT ?, ?, 'adjustment', ?, 'Imported balance', '2026-11-01T05:00:00Z', id FROM users WHERE username = 'owner'`,
      )
      .run(randomUUID(), c.id, Number.MAX_SAFE_INTEGER - 100);
    expect(
      await t.call('adjustCustomerBalance', {
        requestId: randomUUID(),
        customerId: c.id,
        amountPaisa: 500,
        note: 'Would overflow',
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(val('SELECT count(*) AS v FROM customer_ledger')).toBe(1);
  });

  it('a return on a khata sale credits the account instead of paying cash', async () => {
    const c = await customer(5_000);
    const s = await t.ok('completeSale', sale(4, 0, c.id, 1_400));
    const item = (await t.ok('getSaleForReturn', { saleId: s.id })).lines[0]!.saleItemId;
    await t.ok('completeReturn', {
      returnId: randomUUID(),
      saleId: s.id,
      kind: 'refund',
      reason: 'changed_mind',
      reasonNote: 'Not needed any more',
      lines: [
        {
          saleItemId: item,
          quantity: 2,
          condition: 'sealed_intact',
          stockAction: 'quarantine',
          serialCodeIds: [],
        },
      ],
      expectedRefundPaisa: 700,
      authorization: { mode: 'self' },
      confirmed: true,
    });
    expect(val("SELECT count(*) AS v FROM refunds WHERE method = 'account'")).toBe(1);
    expect((await t.ok('getCustomerStatement', { customerId: c.id })).customer.balancePaisa).toBe(
      700,
    );
  });

  it('cashiers add customers but cannot give credit; admins adjust with a reason', async () => {
    await t.ok('createUser', {
      username: 'cash1',
      displayName: 'Cashier One',
      role: 'cashier',
      password: 'user-pass-1',
      confirmPassword: 'user-pass-1',
    });
    const c = await customer(2_000, 'Nadia', '0300-1112223');
    await t.ok('signOut');
    await t.ok('signIn', { username: 'cash1', password: 'user-pass-1' });
    expect(
      await t.call('saveCustomer', {
        id: randomUUID(),
        name: 'X',
        phone: null,
        notes: null,
        creditLimitPaisa: 500,
      }),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    await t.ok('saveCustomer', {
      id: randomUUID(),
      name: 'Y',
      phone: null,
      notes: null,
      creditLimitPaisa: 0,
    });
    expect(
      await t.call('saveCustomer', {
        id: randomUUID(),
        name: 'Z',
        phone: '0300-1112223',
        notes: null,
        creditLimitPaisa: 0,
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(
      await t.call('adjustCustomerBalance', {
        requestId: randomUUID(),
        customerId: c.id,
        amountPaisa: 100,
        note: 'old khata',
      }),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    await t.ok('signOut');
    await t.ok('signIn', { username: 'owner', password: 'correct horse' });
    const adj = await t.ok('adjustCustomerBalance', {
      requestId: randomUUID(),
      customerId: c.id,
      amountPaisa: 1_500,
      note: 'Balance from the paper khata',
    });
    expect(adj.customer.balancePaisa).toBe(1_500);
    // Cannot deactivate a customer who owes money; ledger rows can never be edited.
    expect(
      await t.call('saveCustomer', {
        id: c.id,
        name: 'Nadia',
        phone: '0300-1112223',
        notes: null,
        creditLimitPaisa: 2_000,
        isActive: false,
      }),
    ).toMatchObject({ ok: false });
    expect(() => t.db.prepare('UPDATE customer_ledger SET amount_paisa = 1').run()).toThrow(
      /immutable/,
    );
  });
});
