import type { CheckoutProduct, CheckoutUnit } from '@pharmapro/contracts';
import { addPaisa, multiplyPaisa, paisa, toBaseUnits, ZERO_PAISA } from '@pharmapro/domain';
import type { Paisa, SellingUnit } from '@pharmapro/domain';

/**
 * In-memory checkout bill. Products, prices and stock come from the real catalog (IPC), but the
 * bill lives only in React state: it is never saved, and no sale can be completed until M2.
 * Stock figures are a snapshot from the moment the item was looked up.
 */
export const MAX_LINE_QUANTITY = 999;

export interface CartLine {
  id: string;
  product: CheckoutProduct;
  unit: CheckoutUnit;
  quantity: number;
}

export interface CartState {
  lines: CartLine[];
  /** Line most recently added/changed, for highlight + scroll-into-view. */
  lastTouchedId: string | null;
  touchSeq: number;
}

export const EMPTY_CART: CartState = { lines: [], lastTouchedId: null, touchSeq: 0 };

export type CartAction =
  | { type: 'add'; product: CheckoutProduct; unitId: string; quantity?: number }
  | { type: 'setQuantity'; lineId: string; quantity: number }
  | { type: 'remove'; lineId: string }
  | { type: 'clear' };

export type CartResult = { ok: boolean; state: CartState; message: string };

export const productTitle = (p: Pick<CheckoutProduct, 'brandName' | 'strength'>) =>
  [p.brandName, p.strength].filter(Boolean).join(' ');
const asUnit = (u: CheckoutUnit): SellingUnit => ({
  code: u.id,
  label: u.label,
  baseUnitsPerUnit: u.baseUnitsPerUnit,
});
const lineKey = (productId: string, unitId: string) => `${productId}::${unitId}`;

export function findUnit(product: CheckoutProduct, unitId: string): CheckoutUnit {
  const unit =
    product.units.find((u) => u.id === unitId) ??
    product.units.find((u) => u.id === product.defaultUnitId) ??
    product.units[0];
  if (!unit) throw new Error(`Product ${product.id} has no sellable units`);
  return unit;
}

export function isSellable(p: CheckoutProduct): boolean {
  return p.eligibleBaseQuantity > 0;
}

function baseUnitsInCart(lines: CartLine[], productId: string, excludeLineId?: string): number {
  return lines
    .filter((l) => l.product.id === productId && l.id !== excludeLineId)
    .reduce((sum, l) => sum + toBaseUnits(l.quantity, asUnit(l.unit)), 0);
}

function availabilityError(
  product: CheckoutProduct,
  unit: CheckoutUnit,
  wantedBase: number,
  alreadyBase: number,
): string | null {
  if (!isSellable(product)) {
    return product.availability === 'expired_only'
      ? `No eligible stock — only expired batches of ${productTitle(product)}`
      : `No eligible stock — ${productTitle(product)} is out of stock`;
  }
  if (alreadyBase + wantedBase > product.eligibleBaseQuantity) {
    const left = Math.max(0, product.eligibleBaseQuantity - alreadyBase);
    return `Not enough stock — ${left} ${product.baseUnitPlural} left for ${productTitle(product)} (${unit.label.toLowerCase()} = ${unit.baseUnitsPerUnit})`;
  }
  return null;
}

/** Pure reducer returning a cashier-facing message; refusals leave state unchanged. */
export function applyCartAction(state: CartState, action: CartAction): CartResult {
  switch (action.type) {
    case 'add': {
      const unit = findUnit(action.product, action.unitId);
      const qty = action.quantity ?? 1;
      const id = lineKey(action.product.id, unit.id);
      const existing = state.lines.find((l) => l.id === id);
      const nextQty = (existing?.quantity ?? 0) + qty;
      if (nextQty > MAX_LINE_QUANTITY)
        return { ok: false, state, message: `Quantity limit is ${MAX_LINE_QUANTITY} per line` };
      const error = availabilityError(
        action.product,
        unit,
        toBaseUnits(qty, asUnit(unit)),
        baseUnitsInCart(state.lines, action.product.id),
      );
      if (error) return { ok: false, state, message: error };
      const lines = existing
        ? state.lines.map((l) => (l.id === id ? { ...l, quantity: nextQty } : l))
        : [...state.lines, { id, product: action.product, unit, quantity: qty }];
      return {
        ok: true,
        state: { lines, lastTouchedId: id, touchSeq: state.touchSeq + 1 },
        message: `${existing ? 'Updated' : 'Added'} ${productTitle(action.product)} · ${unit.label} × ${nextQty}`,
      };
    }
    case 'setQuantity': {
      const line = state.lines.find((l) => l.id === action.lineId);
      if (!line) return { ok: false, state, message: 'Line not found' };
      if (!Number.isInteger(action.quantity) || action.quantity < 1) {
        return {
          ok: false,
          state,
          message: 'Quantity must be a whole number of at least 1. Use Remove to delete a line.',
        };
      }
      if (action.quantity > MAX_LINE_QUANTITY)
        return { ok: false, state, message: `Quantity limit is ${MAX_LINE_QUANTITY} per line` };
      const error = availabilityError(
        line.product,
        line.unit,
        toBaseUnits(action.quantity, asUnit(line.unit)),
        baseUnitsInCart(state.lines, line.product.id, line.id),
      );
      if (error) return { ok: false, state, message: error };
      return {
        ok: true,
        state: {
          lines: state.lines.map((l) =>
            l.id === line.id ? { ...l, quantity: action.quantity } : l,
          ),
          lastTouchedId: line.id,
          touchSeq: state.touchSeq + 1,
        },
        message: `${productTitle(line.product)} · ${line.unit.label} × ${action.quantity}`,
      };
    }
    case 'remove': {
      const line = state.lines.find((l) => l.id === action.lineId);
      if (!line) return { ok: false, state, message: 'Line not found' };
      return {
        ok: true,
        state: {
          ...state,
          lines: state.lines.filter((l) => l.id !== action.lineId),
          lastTouchedId: null,
        },
        message: `Removed ${productTitle(line.product)} · ${line.unit.label}`,
      };
    }
    case 'clear':
      return {
        ok: true,
        state: { ...EMPTY_CART, touchSeq: state.touchSeq + 1 },
        message: 'Bill cleared',
      };
  }
}

export function lineTotal(line: CartLine): Paisa {
  return multiplyPaisa(paisa(line.unit.pricePaisa), line.quantity);
}

export function cartTotals(lines: CartLine[]): { subtotal: Paisa; unitCount: number } {
  return {
    subtotal: lines.length ? addPaisa(...lines.map(lineTotal)) : ZERO_PAISA,
    unitCount: lines.reduce((n, l) => n + l.quantity, 0),
  };
}

/** Quick-tender suggestions for cash: exact, then the next round notes above the total. */
export function quickTenders(total: Paisa): Paisa[] {
  if (total <= 0) return [];
  const steps = [10_000, 50_000, 100_000, 500_000]; // Rs 100, 500, 1,000, 5,000
  const options = new Set<number>([total]);
  for (const step of steps) {
    const rounded = Math.ceil(total / step) * step;
    if (rounded > total) options.add(rounded);
  }
  return [...options].sort((a, b) => a - b).slice(0, 4) as Paisa[];
}
