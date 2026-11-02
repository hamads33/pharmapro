import { useCallback, useEffect, useRef, useState } from 'react';
import type { CheckoutDraftState, ClockStatus, IpcError, SaleDetail } from '@pharmapro/contracts';
import { call } from '../../lib/bridge';
import { newId } from '../../lib/ids';
import { applyCartAction, cartTotals, newCart, toDraftLines, toSaleLines } from './cart';
import type { CartAction, CartResult, CartState } from './cart';

const SAVE_DEBOUNCE_MS = 300;
const CLOCK_POLL_MS = 60_000;

export type DraftSaveState = 'idle' | 'saving' | 'saved' | 'failed';
export type CompleteOutcome = { ok: true; sale: SaleDetail } | { ok: false; error: IpcError };

export interface CheckoutNotices {
  /** Set when this user's unfinished bill was brought back. */
  restored: { lineCount: number; dropped: CheckoutDraftState['droppedLines'] } | null;
  /** Other users' parked bills (shown, never opened here). */
  otherParked: CheckoutDraftState['otherParked'];
}

export interface CheckoutSession {
  cart: CartState;
  /** The bill as of the latest dispatch, even before React re-renders (fast scan + F4). */
  currentCart: () => CartState;
  dispatch: (action: CartAction) => CartResult;
  /** False until the saved draft (if any) has been restored; the bill is not saved before that. */
  ready: boolean;
  saveState: DraftSaveState;
  notices: CheckoutNotices;
  dismissRestored: () => void;
  clock: ClockStatus | null;
  refreshClock: () => Promise<void>;
  completing: boolean;
  complete: (
    tenderedPaisa: number,
    khata?: { customerId: string | null; onAccountPaisa: number },
  ) => Promise<CompleteOutcome>;
  /** The sale just completed, shown until the next item is scanned (survives page changes). */
  lastSale: SaleDetail | null;
  dismissLastSale: () => void;
  /** Clears the bill on purpose (audited by the main process) and starts a new one. */
  clearBill: () => Promise<boolean>;
  /** Saves the bill now (before lock / sign-out). False when it could not be saved. */
  flush: () => Promise<boolean>;
  /** Re-reads current prices for the items on the bill. */
  refreshPrices: () => Promise<string>;
}

/**
 * The cashier's bill, kept in the main process as a draft so locking the screen, signing out, a
 * crash or a restart never loses it, and never hands it to another cashier (Q-13, R-04).
 * Completion is one idempotent call: retrying after an error re-sends the same sale id.
 */
export function useCheckoutSession(onSaleCompleted: () => void): CheckoutSession {
  const [cart, setCart] = useState<CartState>(() => newCart(newId()));
  const cartRef = useRef(cart);
  const [ready, setReady] = useState(false);
  const [saveState, setSaveState] = useState<DraftSaveState>('idle');
  const [notices, setNotices] = useState<CheckoutNotices>({ restored: null, otherParked: [] });
  const [clock, setClock] = useState<ClockStatus | null>(null);
  const [completing, setCompleting] = useState(false);
  const [lastSale, setLastSale] = useState<SaleDetail | null>(null);
  const completingRef = useRef(false);
  const timer = useRef<number | null>(null);
  /** What the main process holds for this bill, to skip redundant saves. */
  const saved = useRef<{ saleId: string; json: string } | null>(null);

  const dispatch = useCallback((action: CartAction) => {
    const result = applyCartAction(cartRef.current, action);
    cartRef.current = result.state;
    setCart(result.state);
    if (result.ok && result.state.lines.length > 0) setLastSale(null);
    return result;
  }, []);

  const save = useCallback(async (): Promise<boolean> => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const c = cartRef.current;
    const lines = toDraftLines(c.lines);
    const json = JSON.stringify(lines);
    const prev = saved.current;
    if (prev?.saleId === c.saleId && prev.json === json) return true;
    if (!prev && lines.length === 0) return true;
    setSaveState('saving');
    const r = await call('saveCheckoutDraft', { saleId: c.saleId, lines });
    // A late save of a bill that was just completed is refused (CONFLICT): nothing to keep.
    if (r.ok || r.error.code === 'CONFLICT') {
      saved.current = lines.length ? { saleId: c.saleId, json } : null;
      setSaveState(lines.length ? 'saved' : 'idle');
      return true;
    }
    setSaveState('failed');
    return false;
  }, []);

  // Restore this user's unfinished bill once, before anything is saved.
  useEffect(() => {
    let cancelled = false;
    void call('getCheckoutDraft').then((r) => {
      if (cancelled) return;
      if (r.ok) {
        const { draft, droppedLines, otherParked } = r.data;
        if (draft) {
          dispatch({ type: 'restore', saleId: draft.saleId, lines: draft.lines });
          saved.current = {
            saleId: draft.saleId,
            json: JSON.stringify(toDraftLines(cartRef.current.lines)),
          };
          setSaveState('saved');
        }
        setNotices({
          restored:
            draft && (draft.lines.length > 0 || droppedLines.length > 0)
              ? { lineCount: draft.lines.length, dropped: droppedLines }
              : null,
          otherParked,
        });
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [dispatch]);

  // Debounced save on every change of the bill.
  useEffect(() => {
    if (!ready || completingRef.current) return;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), SAVE_DEBOUNCE_MS);
  }, [cart.lines, cart.saleId, ready, save]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const refreshClock = useCallback(async () => {
    const r = await call('getClockStatus');
    if (r.ok) setClock(r.data);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void call('getClockStatus').then((r) => {
        if (!cancelled && r.ok) setClock(r.data);
      });
    load();
    const id = window.setInterval(load, CLOCK_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const complete = useCallback(
    async (
      tenderedPaisa: number,
      khata?: { customerId: string | null; onAccountPaisa: number },
    ): Promise<CompleteOutcome> => {
      if (completingRef.current)
        return { ok: false, error: { code: 'CONFLICT', message: 'Already completing this sale.' } };
      const c = cartRef.current;
      completingRef.current = true;
      setCompleting(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      try {
        const r = await call('completeSale', {
          saleId: c.saleId,
          lines: toSaleLines(c.lines),
          payment: {
            method: 'cash',
            tenderedPaisa,
            customerId: khata?.customerId ?? null,
            onAccountPaisa: khata?.onAccountPaisa ?? 0,
          },
          expectedTotalPaisa: cartTotals(c.lines).subtotal,
        });
        if (!r.ok) {
          if (r.error.code === 'BLOCKED') void refreshClock();
          return { ok: false, error: r.error };
        }
        saved.current = null;
        dispatch({ type: 'reset', saleId: newId() });
        setLastSale(r.data);
        setSaveState('idle');
        onSaleCompleted();
        return { ok: true, sale: r.data };
      } finally {
        completingRef.current = false;
        setCompleting(false);
      }
    },
    [dispatch, onSaleCompleted, refreshClock],
  );

  const clearBill = useCallback(async () => {
    const c = cartRef.current;
    if (timer.current !== null) window.clearTimeout(timer.current);
    if (saved.current?.saleId === c.saleId) {
      const r = await call('discardCheckoutDraft', { saleId: c.saleId });
      if (!r.ok) {
        setSaveState('failed');
        return false;
      }
    }
    saved.current = null;
    dispatch({ type: 'reset', saleId: newId() });
    setSaveState('idle');
    return true;
  }, [dispatch]);

  const refreshPrices = useCallback(async () => {
    const ids = [...new Set(cartRef.current.lines.map((l) => l.product.id))];
    if (ids.length === 0) return 'The bill is empty';
    const r = await call('refreshCheckoutProducts', { productIds: ids });
    if (!r.ok) return r.error.message;
    return dispatch({ type: 'refresh', products: r.data.items }).message;
  }, [dispatch]);

  return {
    cart,
    currentCart: useCallback(() => cartRef.current, []),
    dispatch,
    ready,
    saveState,
    notices,
    dismissRestored: useCallback(() => setNotices((n) => ({ ...n, restored: null })), []),
    clock,
    refreshClock,
    completing,
    complete,
    lastSale,
    dismissLastSale: useCallback(() => setLastSale(null), []),
    clearBill,
    flush: save,
    refreshPrices,
  };
}
