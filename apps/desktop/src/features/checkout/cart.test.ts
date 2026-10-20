import { describe, expect, it } from 'vitest';
import { applyCartAction, cartTotals, EMPTY_CART, quickTenders } from './cart';
import type { CartState } from './cart';
import { PREVIEW_CATALOG } from './previewCatalog';
import { paisa } from '@pharmapro/domain';

const byId = (id: string) => {
  const m = PREVIEW_CATALOG.find((x) => x.id === id);
  if (!m) throw new Error(id);
  return m;
};
const paramol = byId('pv-paramol-500');
const esomep = byId('pv-esomep-40'); // 9 capsules eligible, strip = 7
const diclo = byId('pv-diclo-50'); // expired only

function run(state: CartState, ...actions: Parameters<typeof applyCartAction>[1][]) {
  return actions.reduce((s, a) => applyCartAction(s, a).state, state);
}

describe('preview cart', () => {
  it('merges repeat scans of the same product+unit into one line (BAR-03)', () => {
    const s = run(
      EMPTY_CART,
      ...Array.from({ length: 3 }, () => ({
        type: 'add' as const,
        medicine: paramol,
        unitCode: 'STRIP',
      })),
    );
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]?.quantity).toBe(3);
  });

  it('keeps different units of the same product as separate lines', () => {
    const s = run(
      EMPTY_CART,
      { type: 'add', medicine: paramol, unitCode: 'STRIP' },
      { type: 'add', medicine: paramol, unitCode: 'TAB' },
    );
    expect(s.lines.map((l) => l.unit.code)).toEqual(['STRIP', 'TAB']);
  });

  it('totals in exact paisa', () => {
    const s = run(
      EMPTY_CART,
      { type: 'add', medicine: paramol, unitCode: 'STRIP', quantity: 3 }, // 3 x 30.00
      { type: 'add', medicine: paramol, unitCode: 'TAB', quantity: 7 }, // 7 x 3.00
    );
    expect(cartTotals(s.lines)).toEqual({ subtotal: 11100, unitCount: 10 });
  });

  it('blocks expired-only stock with plain language (UX-11)', () => {
    const r = applyCartAction(EMPTY_CART, { type: 'add', medicine: diclo, unitCode: 'STRIP' });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^No eligible stock/);
    expect(r.state).toBe(EMPTY_CART);
  });

  it('prevents exceeding eligible stock across units', () => {
    const s = run(EMPTY_CART, { type: 'add', medicine: esomep, unitCode: 'STRIP' }); // 7 of 9
    const r = applyCartAction(s, { type: 'add', medicine: esomep, unitCode: 'STRIP' });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/2 capsules left/);
  });

  it('rejects fractional / zero quantity edits and removes lines explicitly', () => {
    const s = run(EMPTY_CART, { type: 'add', medicine: paramol, unitCode: 'STRIP' });
    const id = s.lines[0]?.id ?? '';
    expect(applyCartAction(s, { type: 'setQuantity', lineId: id, quantity: 0 }).ok).toBe(false);
    expect(applyCartAction(s, { type: 'setQuantity', lineId: id, quantity: 1.5 }).ok).toBe(false);
    expect(
      applyCartAction(s, { type: 'setQuantity', lineId: id, quantity: 5 }).state.lines[0]?.quantity,
    ).toBe(5);
    expect(applyCartAction(s, { type: 'remove', lineId: id }).state.lines).toHaveLength(0);
  });

  it('suggests exact and round cash tenders', () => {
    expect(quickTenders(paisa(123_450))).toEqual([123_450, 130_000, 150_000, 200_000]);
    expect(quickTenders(paisa(0))).toEqual([]);
  });
});
