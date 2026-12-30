import type {
  CheckoutProduct,
  CheckoutUnit,
  DraftLine,
  PinnedBatch,
  SaleLineInput,
  ScannedPack,
} from '@pharmapro/contracts';
import {
  addPaisa,
  displayName,
  multiplyPaisa,
  paisa,
  toBaseUnits,
  ZERO_PAISA,
} from '@pharmapro/domain';
import type { Paisa, SellingUnit } from '@pharmapro/domain';

/**
 * The checkout bill. Products, prices and stock come from the real catalog (IPC). The bill carries
 * a client sale id from the moment it starts: the main process saves it as the cashier's draft and
 * completes it exactly once under that id. Stock figures are a snapshot from the lookup; the main
 * process re-checks everything when the sale is completed.
 */
export const MAX_LINE_QUANTITY = 999;

export interface CartLine {
  id: string;
  product: CheckoutProduct;
  unit: CheckoutUnit;
  quantity: number;
  /** Batch named by a 2D scan: this line is sold from that batch only. */
  pinnedBatch: PinnedBatch | null;
  /** Serialized packs scanned for this line; when present, quantity = packs.length. */
  packs: ScannedPack[];
}

export interface CartState {
  /** Idempotency key of this bill; a new one is issued when the bill is completed or cleared. */
  saleId: string;
  lines: CartLine[];
  /** Line most recently added/changed, for highlight + scroll-into-view. */
  lastTouchedId: string | null;
  touchSeq: number;
}

export const newCart = (saleId: string): CartState => ({
  saleId,
  lines: [],
  lastTouchedId: null,
  touchSeq: 0,
});

export type CartAction =
  | {
      type: 'add';
      product: CheckoutProduct;
      unitId: string;
      quantity?: number;
      pinnedBatch?: PinnedBatch | null;
      pack?: ScannedPack | null;
    }
  | { type: 'setQuantity'; lineId: string; quantity: number }
  | { type: 'remove'; lineId: string }
  /** Start a new bill (after completion, or when the cashier clears it). */
  | { type: 'reset'; saleId: string }
  /** Bring back a saved draft (after lock, sign-in or restart). */
  | { type: 'restore'; saleId: string; lines: DraftLine[] }
  /** Replace product snapshots (current prices and stock) without touching quantities. */
  | { type: 'refresh'; products: CheckoutProduct[] };

export type CartResult = { ok: boolean; state: CartState; message: string };

export const productTitle = (p: Pick<CheckoutProduct, 'brandName' | 'strength'>) =>
  [p.brandName, p.strength].filter(Boolean).join(' ');
const asUnit = (u: CheckoutUnit): SellingUnit => ({
  code: u.id,
  label: u.label,
  baseUnitsPerUnit: u.baseUnitsPerUnit,
});
const lineKey = (productId: string, unitId: string, batchId: string | null) =>
  `${productId}::${unitId}::${batchId ?? 'fefo'}`;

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

export function baseUnitsInCart(lines: CartLine[], productId: string, excludeLineId?: string): number {
  return lines
    .filter((l) => l.product.id === productId && l.id !== excludeLineId)
    .reduce((sum, l) => sum + toBaseUnits(l.quantity, asUnit(l.unit)), 0);
}

function pinnedBaseInCart(lines: CartLine[], batchId: string, excludeLineId?: string): number {
  return lines
    .filter((l) => l.pinnedBatch?.id === batchId && l.id !== excludeLineId)
    .reduce((sum, l) => sum + toBaseUnits(l.quantity, asUnit(l.unit)), 0);
}

function pinnedError(
  line: Pick<CartLine, 'pinnedBatch' | 'product'>,
  wantedBase: number,
  alreadyBase: number,
): string | null {
  const b = line.pinnedBatch;
  if (!b || alreadyBase + wantedBase <= b.availableBase) return null;
  return `Only ${Math.max(0, b.availableBase - alreadyBase)} ${line.product.baseUnitPlural} left in batch ${b.batchNo}`;
}

/** Display name for messages ("Brufen DS Suspension 120 ml"); stored names are unchanged. */
const shortName = (p: Pick<CheckoutProduct, 'brandName' | 'strength'>) =>
  displayName(productTitle(p)).name;

function availabilityError(
  product: CheckoutProduct,
  unit: CheckoutUnit,
  wantedBase: number,
  alreadyBase: number,
): string | null {
  if (!isSellable(product)) {
    return product.availability === 'expired_only'
      ? `${shortName(product)} has only expired stock`
      : `${shortName(product)} is out of stock`;
  }
  if (alreadyBase + wantedBase > product.eligibleBaseQuantity) {
    const left = Math.max(0, product.eligibleBaseQuantity - alreadyBase);
    return `Only ${left} ${product.baseUnitPlural} of ${shortName(product)} left (1 ${unit.label.toLowerCase()} = ${unit.baseUnitsPerUnit})`;
  }
  return null;
}

/** Pure reducer returning a cashier-facing message; refusals leave state unchanged. */
export function applyCartAction(state: CartState, action: CartAction): CartResult {
  switch (action.type) {
    case 'add': {
      const unit = findUnit(action.product, action.unitId);
      const pinnedBatch = action.pinnedBatch ?? null;
      const pack = action.pack ?? null;
      const qty = pack ? 1 : (action.quantity ?? 1);
      const id = lineKey(action.product.id, unit.id, pinnedBatch?.id ?? null);
      const existing = state.lines.find((l) => l.id === id);
      if (
        pack &&
        state.lines.some((l) =>
          l.packs.some((p) => p.gtin === pack.gtin && p.serial === pack.serial),
        )
      )
        return {
          ok: false,
          state,
          message: `This exact pack (serial ${pack.serial}) is already on the bill`,
        };
      if (existing && !pack && existing.packs.length > 0)
        return {
          ok: false,
          state,
          message: 'Serialized packs are added by scanning each pack',
        };
      const nextQty = (existing?.quantity ?? 0) + qty;
      if (nextQty > MAX_LINE_QUANTITY)
        return { ok: false, state, message: `Quantity limit is ${MAX_LINE_QUANTITY} per line` };
      const wantedBase = toBaseUnits(qty, asUnit(unit));
      const error =
        availabilityError(
          action.product,
          unit,
          wantedBase,
          baseUnitsInCart(state.lines, action.product.id),
        ) ??
        (pinnedBatch
          ? pinnedError(
              { pinnedBatch, product: action.product },
              wantedBase,
              pinnedBaseInCart(state.lines, pinnedBatch.id),
            )
          : null);
      if (error) return { ok: false, state, message: error };
      const lines = existing
        ? state.lines.map((l) =>
            l.id === id
              ? { ...l, quantity: nextQty, packs: pack ? [...l.packs, pack] : l.packs }
              : l,
          )
        : [
            ...state.lines,
            {
              id,
              product: action.product,
              unit,
              quantity: qty,
              pinnedBatch,
              packs: pack ? [pack] : [],
            },
          ];
      const batchNote = pinnedBatch ? ` · batch ${pinnedBatch.batchNo}` : '';
      return {
        ok: true,
        state: { ...state, lines, lastTouchedId: id, touchSeq: state.touchSeq + 1 },
        message: `${existing ? 'Updated' : 'Added'} ${shortName(action.product)} · ${unit.label} × ${nextQty}${batchNote}`,
      };
    }
    case 'setQuantity': {
      const line = state.lines.find((l) => l.id === action.lineId);
      if (!line) return { ok: false, state, message: 'Line not found' };
      if (line.packs.length > 0)
        return {
          ok: false,
          state,
          message:
            'This line follows the scanned packs. Scan another pack to add one, or remove the line.',
        };
      if (!Number.isInteger(action.quantity) || action.quantity < 1) {
        return {
          ok: false,
          state,
          message: 'Quantity must be a whole number of at least 1. Use Remove to delete a line.',
        };
      }
      if (action.quantity > MAX_LINE_QUANTITY)
        return { ok: false, state, message: `Quantity limit is ${MAX_LINE_QUANTITY} per line` };
      const wantedBase = toBaseUnits(action.quantity, asUnit(line.unit));
      const error =
        availabilityError(
          line.product,
          line.unit,
          wantedBase,
          baseUnitsInCart(state.lines, line.product.id, line.id),
        ) ??
        (line.pinnedBatch
          ? pinnedError(
              line,
              wantedBase,
              pinnedBaseInCart(state.lines, line.pinnedBatch.id, line.id),
            )
          : null);
      if (error) return { ok: false, state, message: error };
      return {
        ok: true,
        state: {
          ...state,
          lines: state.lines.map((l) =>
            l.id === line.id ? { ...l, quantity: action.quantity } : l,
          ),
          lastTouchedId: line.id,
          touchSeq: state.touchSeq + 1,
        },
        message: `${shortName(line.product)} · ${line.unit.label} × ${action.quantity}`,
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
        message: `Removed ${shortName(line.product)} · ${line.unit.label}`,
      };
    }
    case 'reset':
      return {
        ok: true,
        state: { ...newCart(action.saleId), touchSeq: state.touchSeq + 1 },
        message: 'New bill',
      };
    case 'restore': {
      const lines: CartLine[] = [];
      for (const d of action.lines) {
        const unit = d.product.units.find((u) => u.id === d.unitId);
        if (!unit) continue;
        lines.push({
          id: lineKey(d.product.id, unit.id, d.pinnedBatch?.id ?? null),
          product: d.product,
          unit,
          quantity: d.quantity,
          pinnedBatch: d.pinnedBatch,
          packs: d.packs,
        });
      }
      return {
        ok: true,
        state: { saleId: action.saleId, lines, lastTouchedId: null, touchSeq: state.touchSeq + 1 },
        message: `Restored your unfinished bill (${lines.length} ${lines.length === 1 ? 'line' : 'lines'})`,
      };
    }
    case 'refresh': {
      const byId = new Map(action.products.map((p) => [p.id, p]));
      let changed = 0;
      const lines = state.lines.map((l) => {
        const product = byId.get(l.product.id);
        const unit = product?.units.find((u) => u.id === l.unit.id);
        if (!product || !unit) return l;
        if (unit.pricePaisa !== l.unit.pricePaisa) changed += 1;
        return { ...l, product, unit };
      });
      return {
        ok: true,
        state: { ...state, lines, touchSeq: state.touchSeq + 1 },
        message:
          changed > 0
            ? `Updated ${changed} ${changed === 1 ? 'price' : 'prices'} — check the new total with the customer`
            : 'Prices are up to date',
      };
    }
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

/** What the main process stores as the cashier's unfinished bill. */
export function toDraftLines(lines: CartLine[]): DraftLine[] {
  return lines.map((l) => ({
    product: l.product,
    unitId: l.unit.id,
    quantity: l.quantity,
    pinnedBatch: l.pinnedBatch,
    packs: l.packs,
  }));
}

/** The sale lines sent for completion: the main process re-validates every value. */
export function toSaleLines(lines: CartLine[]): SaleLineInput[] {
  return lines.map((l) => ({
    productId: l.product.id,
    unitId: l.unit.id,
    quantity: l.quantity,
    unitPricePaisa: l.unit.pricePaisa,
    pinnedBatchId: l.pinnedBatch?.id ?? null,
    packs: l.packs,
  }));
}
