import { describe, expect, it } from 'vitest';
import type { CheckoutProduct } from '@pharmapro/contracts';
import { paisa } from '@pharmapro/domain';
import { applyCartAction, cartTotals, EMPTY_CART, quickTenders } from './cart';
import type { CartState } from './cart';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const product = (overrides: Partial<CheckoutProduct> = {}): CheckoutProduct => ({
  id: id(1),
  brandName: 'Paramol',
  strength: '500 mg',
  dosageForm: 'Tablet',
  genericName: 'Paracetamol',
  baseUnitPlural: 'tablets',
  units: [
    { id: id(10), label: 'Box', baseUnitsPerUnit: 100, pricePaisa: 30_000 },
    { id: id(11), label: 'Strip', baseUnitsPerUnit: 10, pricePaisa: 3_000 },
    { id: id(12), label: 'Tablet', baseUnitsPerUnit: 1, pricePaisa: 300 },
  ],
  defaultUnitId: id(11),
  eligibleBaseQuantity: 1_240,
  expiredBaseQuantity: 0,
  nearestEligibleExpiry: '2027-08-31',
  availability: 'in_stock',
  ...overrides,
});

const run = (state: CartState, ...actions: Parameters<typeof applyCartAction>[1][]) =>
  actions.reduce((s, a) => applyCartAction(s, a).state, state);

describe('checkout bill (in memory)', () => {
  it('merges repeat scans of the same product+unit into one line (BAR-03)', () => {
    const p = product();
    const s = run(
      EMPTY_CART,
      ...Array.from({ length: 3 }, () => ({ type: 'add' as const, product: p, unitId: id(11) })),
    );
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]?.quantity).toBe(3);
  });

  it('keeps different units of the same product as separate lines and totals in exact paisa', () => {
    const p = product();
    const s = run(
      EMPTY_CART,
      { type: 'add', product: p, unitId: id(11), quantity: 3 },
      { type: 'add', product: p, unitId: id(12), quantity: 7 },
    );
    expect(s.lines.map((l) => l.unit.label)).toEqual(['Strip', 'Tablet']);
    expect(cartTotals(s.lines)).toEqual({ subtotal: 11_100, unitCount: 10 });
  });

  it('blocks expired-only and out-of-stock products with plain language (UX-11)', () => {
    const expired = product({
      eligibleBaseQuantity: 0,
      expiredBaseQuantity: 30,
      availability: 'expired_only',
    });
    expect(
      applyCartAction(EMPTY_CART, { type: 'add', product: expired, unitId: id(11) }).message,
    ).toMatch(/^No eligible stock — only expired/);
    const out = product({ eligibleBaseQuantity: 0, availability: 'out_of_stock' });
    expect(
      applyCartAction(EMPTY_CART, { type: 'add', product: out, unitId: id(11) }).message,
    ).toMatch(/out of stock/);
  });

  it('prevents exceeding eligible stock across units of the same product', () => {
    const p = product({ eligibleBaseQuantity: 15 });
    const s = run(EMPTY_CART, { type: 'add', product: p, unitId: id(11) });
    const r = applyCartAction(s, { type: 'add', product: p, unitId: id(11) });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/5 tablets left/);
    expect(applyCartAction(s, { type: 'add', product: p, unitId: id(12), quantity: 5 }).ok).toBe(
      true,
    );
  });

  it('rejects fractional / zero quantity edits and removes lines explicitly', () => {
    const s = run(EMPTY_CART, { type: 'add', product: product(), unitId: id(11) });
    const lineId = s.lines[0]?.id ?? '';
    expect(applyCartAction(s, { type: 'setQuantity', lineId, quantity: 0 }).ok).toBe(false);
    expect(applyCartAction(s, { type: 'setQuantity', lineId, quantity: 1.5 }).ok).toBe(false);
    expect(
      applyCartAction(s, { type: 'setQuantity', lineId, quantity: 5 }).state.lines[0]?.quantity,
    ).toBe(5);
    expect(applyCartAction(s, { type: 'remove', lineId }).state.lines).toHaveLength(0);
  });

  it('suggests exact and round cash tenders', () => {
    expect(quickTenders(paisa(123_450))).toEqual([123_450, 130_000, 150_000, 200_000]);
    expect(quickTenders(paisa(0))).toEqual([]);
  });
});
