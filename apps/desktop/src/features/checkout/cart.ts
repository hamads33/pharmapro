import { addPaisa, multiplyPaisa, toBaseUnits, ZERO_PAISA } from '@pharmapro/domain';
import type { Paisa } from '@pharmapro/domain';
import { findUnit, isSellable, medicineTitle } from './previewCatalog';
import type { PreviewMedicine, PreviewUnit } from './previewCatalog';

/**
 * In-memory preview cart. Lives only in React state: never persisted, never sent anywhere.
 * Real cart/checkout rules (batches, FEFO, pricing policy) are built in M2.
 */
export const MAX_LINE_QUANTITY = 999;

export interface CartLine {
  id: string;
  medicine: PreviewMedicine;
  unit: PreviewUnit;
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
  | { type: 'add'; medicine: PreviewMedicine; unitCode: string; quantity?: number }
  | { type: 'setQuantity'; lineId: string; quantity: number }
  | { type: 'remove'; lineId: string }
  | { type: 'clear' };

export type CartResult =
  | { ok: true; state: CartState; message: string }
  | { ok: false; state: CartState; message: string };

const lineId = (medicineId: string, unitCode: string) => `${medicineId}::${unitCode}`;

function baseUnitsInCart(lines: CartLine[], medicineId: string, excludeLineId?: string): number {
  return lines
    .filter((l) => l.medicine.id === medicineId && l.id !== excludeLineId)
    .reduce((sum, l) => sum + toBaseUnits(l.quantity, l.unit), 0);
}

function availabilityError(
  medicine: PreviewMedicine,
  unit: PreviewUnit,
  wantedBase: number,
  alreadyBase: number,
) {
  if (!isSellable(medicine)) {
    return medicine.availability === 'expired_only'
      ? `No eligible stock — only expired batches of ${medicineTitle(medicine)}`
      : `No eligible stock — ${medicineTitle(medicine)} is out of stock`;
  }
  if (alreadyBase + wantedBase > medicine.eligibleBaseQuantity) {
    const left = Math.max(0, medicine.eligibleBaseQuantity - alreadyBase);
    return `Not enough stock — ${left} ${medicine.baseUnitPlural} left for ${medicineTitle(medicine)} (${unit.label.toLowerCase()} = ${unit.baseUnitsPerUnit})`;
  }
  return null;
}

/** Pure reducer returning a cashier-facing message; refusals leave state unchanged. */
export function applyCartAction(state: CartState, action: CartAction): CartResult {
  switch (action.type) {
    case 'add': {
      const unit = findUnit(action.medicine, action.unitCode);
      const qty = action.quantity ?? 1;
      const id = lineId(action.medicine.id, unit.code);
      const existing = state.lines.find((l) => l.id === id);
      const nextQty = (existing?.quantity ?? 0) + qty;
      if (nextQty > MAX_LINE_QUANTITY)
        return { ok: false, state, message: `Quantity limit is ${MAX_LINE_QUANTITY} per line` };
      const error = availabilityError(
        action.medicine,
        unit,
        toBaseUnits(qty, unit),
        baseUnitsInCart(state.lines, action.medicine.id),
      );
      if (error) return { ok: false, state, message: error };
      const lines = existing
        ? state.lines.map((l) => (l.id === id ? { ...l, quantity: nextQty } : l))
        : [...state.lines, { id, medicine: action.medicine, unit, quantity: qty }];
      return {
        ok: true,
        state: { lines, lastTouchedId: id, touchSeq: state.touchSeq + 1 },
        message: `${existing ? 'Updated' : 'Added'} ${medicineTitle(action.medicine)} · ${unit.label} × ${nextQty}`,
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
        line.medicine,
        line.unit,
        toBaseUnits(action.quantity, line.unit),
        baseUnitsInCart(state.lines, line.medicine.id, line.id),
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
        message: `${medicineTitle(line.medicine)} · ${line.unit.label} × ${action.quantity}`,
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
        message: `Removed ${medicineTitle(line.medicine)} · ${line.unit.label}`,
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
  return multiplyPaisa(line.unit.pricePaisa, line.quantity);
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
