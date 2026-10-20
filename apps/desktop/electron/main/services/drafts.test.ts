import { randomUUID } from 'node:crypto';
import type { CheckoutProduct, DraftLine } from '@pharmapro/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

let t: TestBackend;
let product: ReturnType<typeof productInput>;
let checkoutProduct: CheckoutProduct;

async function signInAs(username: string, password = 'cashier-pass') {
  await t.ok('signOut');
  await t.ok('signIn', { username, password });
}
const draftLine = (quantity = 2): DraftLine => ({
  product: checkoutProduct,
  unitId: product.unitIds.strip,
  quantity,
  pinnedBatch: null,
  packs: [],
});

beforeEach(async () => {
  t = makeBackend('2026-10-21T05:00:00Z');
  await signInAdmin(t);
  product = productInput();
  await t.ok('saveProduct', product);
  for (const [username, displayName] of [
    ['ayesha', 'Ayesha'],
    ['bilal', 'Bilal'],
  ] as const)
    await t.ok('createUser', {
      username,
      displayName,
      role: 'cashier',
      password: 'cashier-pass',
      confirmPassword: 'cashier-pass',
    });
  checkoutProduct = (await t.ok('refreshCheckoutProducts', { productIds: [product.id] })).items[0]!;
});

describe('unfinished bills survive lock and stay with their cashier (Q-13, R-04)', () => {
  it('restores the own bill after lock/sign-in; others only see that a bill is parked', async () => {
    await signInAs('ayesha');
    const saleId = randomUUID();
    await t.ok('saveCheckoutDraft', { saleId, lines: [draftLine(2)] });

    // Lock screen = sign out. Bilal signs in at the same counter.
    await signInAs('bilal');
    const bilal = await t.ok('getCheckoutDraft');
    expect(bilal).toEqual({
      draft: null,
      droppedLines: [],
      otherParked: [{ cashierName: 'Ayesha', lineCount: 1, updatedAt: '2026-10-21T05:00:00.000Z' }],
    });
    // Bilal cannot overwrite, discard or complete Ayesha's bill.
    expect(await t.call('saveCheckoutDraft', { saleId, lines: [draftLine(9)] })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    await t.ok('discardCheckoutDraft', { saleId }); // no-op: not his
    expect(
      await t.call('completeSale', {
        saleId,
        lines: [
          {
            productId: product.id,
            unitId: product.unitIds.strip,
            quantity: 2,
            unitPricePaisa: 3_200,
          },
        ],
        payment: { method: 'cash', tenderedPaisa: 6_400 },
        expectedTotalPaisa: 6_400,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN', message: expect.stringContaining('Ayesha') },
    });

    await signInAs('ayesha');
    const back = await t.ok('getCheckoutDraft');
    expect(back.draft).toMatchObject({
      saleId,
      lines: [{ quantity: 2, unitId: product.unitIds.strip }],
    });
    expect(back.otherParked).toEqual([]);
  });

  it('refreshes prices on restore and drops lines that can no longer be sold', async () => {
    await signInAs('ayesha');
    const saleId = randomUUID();
    await t.ok('saveCheckoutDraft', { saleId, lines: [draftLine(1)] });
    await signInAs('owner', 'correct horse');
    await t.ok('saveProduct', {
      ...product,
      units: product.units.map((u) =>
        u.id === product.unitIds.strip ? { ...u, pricePaisa: 3_300 } : u,
      ),
    });
    await signInAs('ayesha');
    const r = await t.ok('getCheckoutDraft');
    expect(
      r.draft!.lines[0]!.product.units.find((u) => u.id === product.unitIds.strip)!.pricePaisa,
    ).toBe(3_300);

    await signInAs('owner', 'correct horse');
    await t.ok('saveProduct', { ...product, isActive: false });
    await signInAs('ayesha');
    expect(await t.ok('getCheckoutDraft')).toMatchObject({
      draft: { saleId, lines: [] },
      droppedLines: [{ productName: 'Paramol 500 mg Tablet', reason: 'is no longer sold' }],
    });
  });

  it('is removed by completing the sale, and a deliberate clear is audited', async () => {
    await t.ok('recordOpeningStock', {
      requestId: randomUUID(),
      productId: product.id,
      unitId: product.unitIds.tab,
      quantity: 100,
      batchNo: 'B1',
      expiryDate: '2027-06-30',
      unitCostPaisa: 100,
      sourceNote: 'Count',
    });
    await signInAs('ayesha');
    const saleId = randomUUID();
    await t.ok('saveCheckoutDraft', { saleId, lines: [draftLine(1)] });
    await t.ok('completeSale', {
      saleId,
      lines: [
        {
          productId: product.id,
          unitId: product.unitIds.strip,
          quantity: 1,
          unitPricePaisa: 3_200,
        },
      ],
      payment: { method: 'cash', tenderedPaisa: 3_200 },
      expectedTotalPaisa: 3_200,
    });
    expect((await t.ok('getCheckoutDraft')).draft).toBeNull();
    // A late debounced save of the completed bill must not resurrect it.
    expect(await t.call('saveCheckoutDraft', { saleId, lines: [draftLine(1)] })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });

    const next = randomUUID();
    await t.ok('saveCheckoutDraft', { saleId: next, lines: [draftLine(3)] });
    await t.ok('discardCheckoutDraft', { saleId: next });
    expect((await t.ok('getCheckoutDraft')).draft).toBeNull();
    const audit = t.db
      .prepare("SELECT summary FROM audit_log WHERE action = 'sale.draft_discard'")
      .all() as { summary: string }[];
    expect(audit).toEqual([{ summary: 'Cleared an unfinished bill with 1 line' }]);
  });

  it('an empty save removes the draft without an audit entry (bill emptied line by line)', async () => {
    const saleId = randomUUID();
    await t.ok('saveCheckoutDraft', { saleId, lines: [draftLine(1)] });
    await t.ok('saveCheckoutDraft', { saleId, lines: [] });
    expect((await t.ok('getCheckoutDraft')).draft).toBeNull();
  });
});
