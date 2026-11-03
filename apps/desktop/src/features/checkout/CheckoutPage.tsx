import {
  CircleAlert,
  CircleCheck,
  Pill,
  QrCode,
  ScanBarcode,
  Search,
  TriangleAlert,
  ChevronDown,
} from 'lucide-react';
import type { Khata } from './CartPanel';
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import type { CheckoutLookupResult, CheckoutProduct, QuickPicks } from '@pharmapro/contracts';
import {
  displayName,
  formatExpiry,
  formatPaisa,
  GS,
  looksLikeBarcode,
  paisa,
} from '@pharmapro/domain';
import type { Paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState';
import { FormIcon } from '../../components/FormIcon';
import { Kbd } from '../../components/Kbd';
import { ProductName } from '../../components/ProductName';
import { useAuth } from '../../lib/auth';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { productTitle } from './cart';
import type { CompletionProblem, PanelMode } from './CartPanel';
import { CartPanel } from './CartPanel';
import { CheckoutNoticeStrip } from './CheckoutNotices';
import { MedicineSearch } from './MedicineSearch';
import { SearchResultRow } from './SearchResultRow';
import type { CheckoutSession } from './useCheckoutSession';

export interface CheckoutHandle {
  focusSearch: () => void;
  openPayment: () => void;
}

type Feedback = { tone: 'ok' | 'warn'; message: string } | null;
type Lookup = { query: string; result: CheckoutLookupResult } | null;

const LISTBOX_ID = 'medicine-results';
const TYPING_DEBOUNCE_MS = 120;

function unavailableMessage(
  r: Extract<CheckoutLookupResult, { kind: 'barcode_unavailable' }>,
): string {
  return r.reason === 'product_inactive'
    ? `${r.productName} is disabled in Products and cannot be sold`
    : `This barcode's pack size of ${r.productName} is not sold separately`;
}

export function CheckoutPage({
  session,
  handleRef,
  onManageProducts,
}: {
  session: CheckoutSession;
  handleRef: Ref<CheckoutHandle>;
  onManageProducts: () => void;
}) {
  const { isAdmin } = useAuth();
  const { cart, dispatch, lastSale, dismissLastSale, completing } = session;
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState<Lookup>(null);
  /** True while a scan's 'not found' answer is shown in the empty search box. */
  const showingScanAnswer = useRef(false);
  const [highlight, setHighlight] = useState(0);
  const [unitChoice, setUnitChoice] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Feedback>(null);
  // Confirmations fade after ~2.5 s so they never sit beside an unrelated search answer;
  // warnings stay until the next action.
  useEffect(() => {
    if (feedback?.tone !== 'ok') return;
    const t = window.setTimeout(() => setFeedback((f) => (f === feedback ? null : f)), 2500);
    return () => window.clearTimeout(t);
  }, [feedback]);
  const [requestedMode, setMode] = useState<PanelMode>('bill');
  const [flashLineId, setFlashLineId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  // A refused completion, valid only for the bill exactly as it was (touchSeq) when refused.
  const [problem, setProblem] = useState<{ seq: number; value: CompletionProblem } | null>(null);
  const seq = useRef(0);
  const empty = cart.lines.length === 0;
  // Payment needs something to pay for; an empty bill shows the last receipt or the bill view.
  const mode: PanelMode = empty ? (lastSale ? 'done' : 'bill') : requestedMode;
  const salesBlocked =
    session.clock?.state === 'rolled_back'
      ? 'Sales are paused: the computer clock went back. An administrator must check the date and time.'
      : null;
  const currentProblem = problem && problem.seq === cart.touchSeq ? problem.value : null;

  /** Real catalog lookup in the main process. Stale responses are ignored. */
  const runLookup = useCallback(async (q: string): Promise<CheckoutLookupResult | null> => {
    const id = ++seq.current;
    const r = await call('checkoutLookup', { query: q });
    if (id !== seq.current) return null;
    if (!r.ok) {
      setFeedback({ tone: 'warn', message: r.error.message });
      return null;
    }
    setLookup({ query: q, result: r.data });
    return r.data;
  }, []);

  // Debounced lookup while typing; Enter (scanner or keyboard) looks up immediately instead.
  useEffect(() => {
    const timer = window.setTimeout(
      // While a scan's "not found / cannot be sold" answer is shown in the empty box, keep it.
      () => (query === '' && showingScanAnswer.current ? undefined : void runLookup(query)),
      query.trim() ? TYPING_DEBOUNCE_MS : 0,
    );
    return () => window.clearTimeout(timer);
  }, [query, runLookup]);

  const outcome = lookup?.result ?? null;
  const results = outcome?.kind === 'results' ? outcome.items : [];
  const active = results[Math.min(highlight, results.length - 1)];

  useImperativeHandle(handleRef, () => ({
    // Synchronous on purpose: called from keydown so the keystroke itself lands in the input.
    focusSearch: () => {
      setMode('bill');
      searchRef.current?.focus();
    },
    openPayment: () => {
      if (session.currentCart().lines.length > 0) setMode('payment');
    },
  }));

  const focusSearch = () => searchRef.current?.focus();

  const completeSale = async (tenderedPaisa: Paisa, khata?: Khata) => {
    const lines = cart.lines;
    const r = await session.complete(tenderedPaisa, khata);
    if (r.ok) {
      setProblem(null);
      setMode('bill');
      setFeedback({ tone: 'ok', message: `Sale ${r.sale.receiptNo} saved` });
      focusSearch();
      return r;
    }
    const byLine: Record<string, string> = {};
    let tendered: string | null = null;
    for (const [key, message] of Object.entries(r.error.fieldErrors ?? {})) {
      const m = /^lines\.(\d+)\./.exec(key);
      const line = m ? lines[Number(m[1])] : undefined;
      if (line) byLine[line.id] = byLine[line.id] ? `${byLine[line.id]}; ${message}` : message;
      else if (key.startsWith('payment')) tendered = message;
    }
    setProblem({ seq: cart.touchSeq, value: { error: r.error, lines: byLine, tendered } });
    return r;
  };

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  // Workspace content (read-only): quick picks, recent sales, low stock. Refreshed after a sale.
  const home = useIpcQuery('getQuickPicks', undefined);
  const reloadHome = home.reload;
  useEffect(() => {
    if (lastSale) reloadHome();
  }, [lastSale, reloadHome]);
  // Stay current when products change elsewhere (another screen, import, sync, another counter).
  useEffect(() => {
    const onFocus = () => reloadHome();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [reloadHome]);
  const homeEmpty = home.data?.activeProducts === 0;
  useEffect(() => {
    // Typing while the workspace believes the catalogue is empty: check again.
    if (query && (home.data?.picks.length ?? 0) === 0) reloadHome();
  }, [query, home.data, reloadHome]);
  useEffect(() => {
    // Something reached the bill while the workspace still believed the catalogue was empty.
    if (cart.lines.length > 0 && (home.data?.picks.length ?? 0) === 0) reloadHome();
  }, [cart.lines.length, home.data, reloadHome]);

  // Leaving payment returns the cashier to scanning (deliberate focus return, UX-04).
  useEffect(() => {
    if (mode === 'bill') searchRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (mode === 'bill') return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]'))
        return;
      if (mode === 'done') {
        dismissLastSale();
        searchRef.current?.focus();
      } else if (!completing) setMode('bill');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, completing, dismissLastSale]);

  // Counts edits to the search box, so a finished lookup knows whether newer input arrived.
  const typedSince = useRef(0);
  const scanQueue = useRef<Promise<void>>(Promise.resolve());
  const submittedAt = useRef(0);

  const unitFor = (p: CheckoutProduct) => unitChoice[p.id] ?? p.defaultUnitId;
  /** Quick picks add one strip when the product sells strips, else its default unit. */
  const quickUnit = (p: CheckoutProduct) =>
    p.units.find((u) => /^strip$/i.test(u.label))?.id ?? p.defaultUnitId;

  const add = (
    product: CheckoutProduct,
    unitId: string,
    via: 'scan' | 'search',
    scan?: Extract<CheckoutLookupResult, { kind: 'gs1_match' }>,
  ) => {
    const result = dispatch({
      type: 'add',
      product,
      unitId,
      pinnedBatch: scan?.batch ?? null,
      pack: scan?.pack ?? null,
    });
    setFeedback({
      tone: result.ok ? 'ok' : 'warn',
      message: via === 'scan' && result.ok ? `Scanned · ${result.message}` : result.message,
    });
    if (result.ok) {
      session.dismissLastSale();
      setFlashLineId(result.state.lastTouchedId);
      // Never wipe what the scanner has typed since (the next code arriving during a lookup).
      if (typedSince.current === submittedAt.current) setQuery('');
      setHighlight(0);
    }
    searchRef.current?.focus();
  };

  const cycleUnit = (direction: 1 | -1) => {
    if (!active) return;
    const ids = active.units.map((u) => u.id);
    const index = ids.indexOf(unitFor(active));
    const next = ids[(index + direction + ids.length) % ids.length];
    if (next) setUnitChoice((c) => ({ ...c, [active.id]: next }));
  };

  const submit = () => {
    const q = query;
    const shown = lookup && lookup.query === q ? lookup.result : null;
    submittedAt.current = typedSince.current;
    // A scanned code leaves the box at once, so the next scan starts in an empty box even
    // while this one is still being looked up.
    if (looksLikeBarcode(q.trim()) || q.includes(GS)) {
      setQuery('');
      setHighlight(0);
    }
    // Scans are handled one after another, in the order they were made, and their lookups
    // are never cancelled by later typing (fast scanner input must not lose a pack).
    scanQueue.current = scanQueue.current.then(() => handle(q, shown)).catch(() => undefined);
  };

  const handle = async (q: string, shown: CheckoutLookupResult | null) => {
    let current = shown;
    if (!current) {
      const r = await call('checkoutLookup', { query: q });
      if (!r.ok) {
        setFeedback({ tone: 'warn', message: r.error.message });
        return;
      }
      current = r.data;
    }
    // A scan that adds nothing shows why (and, for an unknown code, "Add as new product"),
    // unless the cashier has typed something new since.
    if (
      (current.kind === 'barcode_unknown' ||
        current.kind === 'barcode_unavailable' ||
        current.kind === 'scan_problem') &&
      typedSince.current === submittedAt.current
    ) {
      seq.current += 1; // a background lookup still in flight must not replace this
      showingScanAnswer.current = true;
      setLookup({ query: '', result: current });
    }
    switch (current.kind) {
      case 'barcode_match':
        add(current.product, current.unitId, 'scan');
        break;
      case 'barcode_unknown':
        setFeedback({ tone: 'warn', message: `Barcode not found: ${current.code}` });
        break;
      case 'barcode_unavailable':
        setFeedback({ tone: 'warn', message: unavailableMessage(current) });
        break;
      case 'gs1_match':
        add(current.product, current.unitId, 'scan', current);
        break;
      case 'scan_problem':
        setFeedback({ tone: 'warn', message: current.message });
        if (typedSince.current === submittedAt.current) setQuery('');
        break;
      case 'results': {
        const pick = lookup?.query === q ? (active ?? current.items[0]) : current.items[0];
        if (pick) add(pick, unitFor(pick), 'search');
        break;
      }
      default:
        break;
    }
  };

  const homeView = outcome === null || outcome.kind === 'idle' || outcome.kind === 'no_results';

  // Alt+1…9 adds the matching quick pick (only while the bill is being built).
  const quickAdd = useRef<(n: number) => void>(() => {});
  useEffect(() => {
    quickAdd.current = (n: number) => {
      const p = orderedPicks(home.data?.picks ?? []).filter((x) => x.eligibleBaseQuantity > 0)[n];
      if (p) add(p, quickUnit(p), 'search');
      else if ((home.data?.picks.length ?? 0) === 0) reloadHome(); // picks not loaded yet
    };
  });
  useEffect(() => {
    if (mode !== 'bill') return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || !/^Digit[1-9]$/.test(e.code)) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      quickAdd.current(Number(e.code.slice(5)) - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Keyboard-wedge scanners send the GS1 group separator (FNC1) as Ctrl+] (W-19, W-20).
    if (e.ctrlKey && (e.key === ']' || e.code === 'BracketRight')) {
      e.preventDefault();
      const input = e.currentTarget;
      const start = input.selectionStart ?? query.length;
      const end = input.selectionEnd ?? query.length;
      setQuery(query.slice(0, start) + GS + query.slice(end));
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (results.length) setHighlight((h) => Math.min(h + 1, results.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlight((h) => Math.max(h - 1, 0));
        break;
      case 'ArrowRight':
      case 'ArrowLeft':
        // Only steal arrows when a result is highlighted and the caret is at the end of the text.
        if (active && e.currentTarget.selectionStart === query.length) {
          e.preventDefault();
          cycleUnit(e.key === 'ArrowRight' ? 1 : -1);
        }
        break;
      case 'Enter':
        e.preventDefault();
        if (query.trim()) submit();
        break;
      case 'Tab':
        // Scanners set to a Tab suffix (instead of Enter) must still add the item rather than
        // move focus away and lose the scan. Typed names keep normal Tab navigation.
        if (!e.shiftKey && query.trim() && (looksLikeBarcode(query.trim()) || query.includes(GS))) {
          e.preventDefault();
          submit();
        }
        break;
      case 'Escape':
        if (query) {
          e.preventDefault();
          e.stopPropagation();
          setQuery('');
          setHighlight(0);
        }
        break;
    }
  };

  return (
    <div className="flex h-full min-h-0 max-w-[1840px] gap-4 pr-6 pb-3 pl-5">
      <section aria-label="Find medicine" className="flex min-w-0 flex-1 flex-col @container">
        <CheckoutNoticeStrip session={session} isAdmin={isAdmin} />

        <div className="shrink-0 pb-4">
          <MedicineSearch
            ref={searchRef}
            value={query}
            onChange={(v) => {
              typedSince.current += 1;
              showingScanAnswer.current = false;
              setQuery(v);
              setHighlight(0);
            }}
            onKeyDown={onSearchKeyDown}
            activeOptionId={active ? `opt-${active.id}` : undefined}
            listboxId={LISTBOX_ID}
            expanded={results.length > 0}
            paused={mode === 'payment'}
          />
          <div aria-live="polite" className="relative h-0">
            {feedback && (
              <p
                key={feedback.message}
                className={cx(
                  'absolute -top-[21px] right-0 inline-flex max-w-[55%] animate-toast-in items-center gap-1.5 text-[13px]',
                  feedback.tone === 'ok' ? 'text-ok-700' : 'text-warn-700',
                )}
              >
                {feedback.tone === 'ok' ? (
                  <CircleCheck aria-hidden className="size-4 shrink-0" />
                ) : (
                  <TriangleAlert aria-hidden className="size-4 shrink-0" />
                )}
                <span className="truncate">{feedback.message}</span>
              </p>
            )}
          </div>
        </div>

        <div
          className={cx(
            'flex min-h-0 flex-1 flex-col',
            homeView
              ? 'overflow-y-auto [scrollbar-width:none]'
              : 'overflow-hidden rounded-[16px] bg-surface',
          )}
        >
          {outcome?.kind === 'results' && (
            <>
              <div className="flex h-12 shrink-0 items-center justify-between px-6 pt-2 text-[13px] text-ink-subtle">
                <span>
                  <span className="font-semibold text-ink-muted">{results.length}</span>{' '}
                  {results.length === 1 ? 'match' : 'matches'} for “{lookup?.query.trim()}”
                  {outcome.truncated && ' — refine the search to see more'}
                </span>
                <span className="hidden items-center gap-1 lg:flex">
                  Stock excludes expired batches
                </span>
              </div>
              <ul
                id={LISTBOX_ID}
                role="listbox"
                aria-label="Search results"
                className="min-h-0 flex-1 overflow-y-auto @container"
              >
                {results.map((m, i) => (
                  <SearchResultRow
                    key={m.id}
                    optionId={`opt-${m.id}`}
                    medicine={m}
                    highlighted={m.id === active?.id}
                    selectedUnitId={unitFor(m)}
                    onHover={() => setHighlight(i)}
                    onAdd={() => add(m, unitFor(m), 'search')}
                    onSelectUnit={(unitId) => {
                      setUnitChoice((c) => ({ ...c, [m.id]: unitId }));
                      setHighlight(i);
                      searchRef.current?.focus();
                    }}
                  />
                ))}
              </ul>
            </>
          )}

          {outcome?.kind === 'no_results' && (
            <div className="mb-4 flex shrink-0 items-center gap-3 rounded-[16px] bg-surface px-5 py-3">
              <Search aria-hidden className="size-5 shrink-0 text-ink-subtle" strokeWidth={1.75} />
              <p className="min-w-0 flex-1 text-[15px] text-ink">
                <span className="font-medium">No medicine matches “{outcome.query}”.</span>{' '}
                <span className="text-ink-muted">Unknown items are never added.</span>
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  showingScanAnswer.current = false;
                  setQuery('');
                  setLookup(null);
                  setFeedback({ tone: 'warn', message: 'Type the generic name, e.g. paracetamol' });
                  searchRef.current?.focus();
                }}
              >
                Search by generic name
              </Button>
            </div>
          )}

          {homeView && (
            <HomeWorkspace
              data={home.data}
              showStrips
              catalogEmpty={homeEmpty && cart.lines.length === 0}
              isAdmin={isAdmin}
              onManageProducts={onManageProducts}
              unitLabel={(p) => p.units.find((u) => u.id === quickUnit(p))?.label ?? ''}
              onAdd={(p) => add(p, quickUnit(p), 'search')}
            />
          )}

          {outcome?.kind === 'barcode_match' && (
            <EmptyState
              icon={<ScanBarcode aria-hidden />}
              title={productTitle(outcome.product)}
              className="flex-1"
              action={
                <span className="inline-flex items-center gap-1.5 text-xs text-ink-subtle">
                  <Kbd>Enter</Kbd> adds 1{' '}
                  {outcome.product.units
                    .find((u) => u.id === outcome.unitId)
                    ?.label.toLowerCase() ?? 'unit'}{' '}
                  — scanners send Enter automatically
                </span>
              }
            >
              Barcode {outcome.code} is set up for this product.
            </EmptyState>
          )}

          {outcome?.kind === 'gs1_match' && (
            <EmptyState
              icon={<QrCode aria-hidden />}
              title={productTitle(outcome.product)}
              className="flex-1"
              action={
                <span className="inline-flex items-center gap-1.5 text-xs text-ink-subtle">
                  <Kbd>Enter</Kbd> adds this pack — scanners send Enter automatically
                </span>
              }
            >
              2D code read: product {outcome.code}
              {outcome.batch
                ? `, batch ${outcome.batch.batchNo}, expiry ${formatExpiry(outcome.batch.expiryDate)}`
                : ', no batch on the code (earliest-expiry stock is used)'}
              {outcome.pack && `, serial ${outcome.pack.serial}`}.
            </EmptyState>
          )}

          {outcome?.kind === 'scan_problem' && (
            <EmptyState
              tone="warning"
              icon={<CircleAlert aria-hidden />}
              title={
                outcome.productName
                  ? `Cannot sell this pack of ${outcome.productName}`
                  : 'Code could not be used'
              }
              className="flex-1"
            >
              {outcome.message} Nothing was added.
            </EmptyState>
          )}

          {outcome?.kind === 'barcode_unavailable' && (
            <EmptyState
              tone="warning"
              icon={<CircleAlert aria-hidden />}
              title="Barcode cannot be sold"
              className="flex-1"
            >
              {unavailableMessage(outcome)}. Nothing was added.
            </EmptyState>
          )}

          {outcome?.kind === 'barcode_unknown' && (
            <EmptyState
              tone="warning"
              icon={<CircleAlert aria-hidden />}
              title="Barcode not found"
              className="flex-1"
              action={
                <>
                  <Button
                    variant="secondary"
                    icon={<Search aria-hidden className="size-4" />}
                    onClick={() => {
                      showingScanAnswer.current = false;
                      setQuery('');
                      setLookup(null);
                      setFeedback(null);
                      searchRef.current?.focus();
                    }}
                  >
                    Search by name
                  </Button>
                  {isAdmin ? (
                    <Button
                      variant="secondary"
                      icon={<Pill aria-hidden className="size-4" />}
                      onClick={onManageProducts}
                    >
                      Set up in Products
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      disabled
                      title="Only an administrator can set up products"
                    >
                      Set up new product
                    </Button>
                  )}
                </>
              }
            >
              <span className="font-medium text-ink-muted tabular">{outcome.code}</span> is not in
              the catalog. Nothing was added. Search by name instead, or ask an administrator to add
              this barcode to the product.
            </EmptyState>
          )}
        </div>
      </section>

      <CartPanel
        cart={cart}
        mode={mode}
        flashLineId={flashLineId}
        saveState={session.saveState}
        completing={session.completing}
        salesBlocked={salesBlocked}
        problem={currentProblem}
        lastSale={lastSale}
        onModeChange={setMode}
        onSetQuantity={(lineId, quantity) => {
          const r = dispatch({ type: 'setQuantity', lineId, quantity });
          if (!r.ok) setFeedback({ tone: 'warn', message: r.message });
        }}
        onRemove={(lineId) => {
          const r = dispatch({ type: 'remove', lineId });
          setFeedback({ tone: 'ok', message: r.message });
          focusSearch();
        }}
        onClear={() => setConfirmClear(true)}
        onReturnFocus={focusSearch}
        onComplete={completeSale}
        onRefreshPrices={() => {
          void session.refreshPrices().then((message) => {
            setFeedback({ tone: 'warn', message });
            setMode('bill');
          });
        }}
        onNewSale={() => {
          session.dismissLastSale();
          focusSearch();
        }}
      />
      <ConfirmDialog
        open={confirmClear}
        title="Clear this bill?"
        confirmLabel="Clear bill"
        tone="danger"
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          setConfirmClear(false);
          void session.clearBill().then((ok) => {
            setFeedback(
              ok
                ? { tone: 'ok', message: 'Bill cleared' }
                : { tone: 'warn', message: 'The bill could not be cleared. Try again.' },
            );
            focusSearch();
          });
        }}
      >
        <p>
          All {cart.lines.length} {cart.lines.length === 1 ? 'line' : 'lines'} will be removed and
          nothing is sold. Clearing a bill is recorded in the activity log.
        </p>
      </ConfirmDialog>
    </div>
  );
}

type PickOrder = 'top' | 'az' | 'stock';

/** On-shelf picks first (server order kept); out of stock last. Alt+1…9 uses this order. */
export function orderedPicks(picks: readonly CheckoutProduct[]): CheckoutProduct[] {
  return [
    ...picks.filter((p) => p.eligibleBaseQuantity > 0),
    ...picks.filter((p) => p.eligibleBaseQuantity <= 0),
  ];
}

/** "451F-005609" → "#5609" (full number in the tooltip). */
export function shortReceipt(no: string): string {
  const tail = no.split('-').pop() ?? no;
  return `#${tail.replace(/^0+(?=\d)/, '')}`;
}

function HomeWorkspace({
  data,
  showStrips,
  catalogEmpty,
  isAdmin,
  onManageProducts,
  unitLabel,
  onAdd,
}: {
  data: QuickPicks | null;
  showStrips: boolean;
  /** True only when the products table has no active product and the bill is empty. */
  catalogEmpty: boolean;
  isAdmin: boolean;
  onManageProducts: () => void;
  unitLabel: (p: CheckoutProduct) => string;
  onAdd: (p: CheckoutProduct) => void;
}) {
  const [order, setOrder] = useState<PickOrder>('top');
  if (catalogEmpty) {
    return (
      <div className="flex flex-1 items-center justify-center rounded-[16px] bg-surface">
        <EmptyState
          icon={<Pill aria-hidden />}
          title="No products in the catalog yet"
          action={
            isAdmin ? (
              <Button variant="primary" onClick={onManageProducts}>
                Add products
              </Button>
            ) : undefined
          }
        >
          {isAdmin
            ? 'Add medicines with their units, prices and barcodes, then record opening stock or a purchase.'
            : 'Ask an administrator to add medicines in Products.'}
        </EmptyState>
      </div>
    );
  }
  const base = orderedPicks(data?.picks ?? []);
  const inStock = base.filter((p) => p.eligibleBaseQuantity > 0);
  const out = base.filter((p) => p.eligibleBaseQuantity <= 0);
  // Display order only; out-of-stock items always stay last and dimmed.
  const sorted =
    order === 'az'
      ? [...inStock].sort((a, b) =>
          displayName(a.brandName).name.localeCompare(displayName(b.brandName).name),
        )
      : order === 'stock'
        ? [...inStock].sort((a, b) => a.eligibleBaseQuantity - b.eligibleBaseQuantity)
        : inStock;
  const picks = [...sorted, ...out];
  const priceOf = (p: CheckoutProduct) =>
    p.units.find((u) => u.label === unitLabel(p)) ?? p.units[0]!;
  const cols = 'grid-cols-[32px_minmax(0,1fr)_72px_104px]';
  return (
    <div
      className={cx(
        'grid min-h-0 flex-1 gap-4',
        showStrips && data
          ? 'grid-rows-[minmax(0,1fr)_auto] @[68rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @[68rem]:grid-rows-1'
          : 'grid-rows-1',
      )}
    >
      <section
        aria-label="Quick picks"
        className="flex min-h-0 flex-col rounded-[16px] bg-surface pt-3 pb-1.5"
      >
        <div className="mb-1 flex h-10 shrink-0 items-center justify-between gap-4 px-5">
          <h2 className="flex min-w-0 items-baseline gap-2 truncate">
            <span className="text-[15px] font-medium text-ink">Quick picks</span>
            <span className="truncate text-[13px] text-ink-subtle">
              {data?.source === 'sales' ? 'Best sellers, 30 days' : 'In stock, A–Z'} · Alt+1–9
            </span>
          </h2>
          <label className="relative shrink-0">
            <span className="sr-only">Order quick picks</span>
            <select
              value={order}
              onChange={(e) => setOrder(e.target.value as PickOrder)}
              className="h-8 appearance-none rounded-full border border-line-strong bg-surface pr-8 pl-3.5 text-[13px] text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/15"
            >
              <option value="top">Top sellers</option>
              <option value="az">A–Z</option>
              <option value="stock">Lowest stock</option>
            </select>
            <ChevronDown
              aria-hidden
              className="pointer-events-none absolute top-1/2 right-3 size-3.5 -translate-y-1/2 text-ink-subtle"
            />
          </label>
        </div>
        <div
          aria-hidden
          className={cx('grid shrink-0 gap-x-3 px-5 pb-1 text-xs text-ink-subtle', cols)}
        >
          <span className="col-span-2">Item</span>
          <span className="text-right">Stock</span>
          <span className="text-right">Price</span>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 [scrollbar-width:thin]">
          {picks.map((p) => {
            const unit = priceOf(p);
            const isOut = p.eligibleBaseQuantity <= 0;
            const low = !isOut && p.availability === 'low_stock';
            const hot = isOut ? -1 : inStock.indexOf(p);
            const detail = [p.strength, p.dosageForm].filter(Boolean).join(' ');
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => onAdd(p)}
                  aria-label={`Add ${productTitle(p)}, 1 ${unitLabel(p)}`}
                  title={`${p.brandName} ${detail}${hot >= 0 && hot < 9 ? ` · Alt+${hot + 1}` : ''}`}
                  className={cx(
                    'group grid h-12 w-full items-center gap-x-3 rounded-[10px] px-3 text-left transition-colors duration-150 hover:bg-surface-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/15',
                    cols,
                    isOut && 'opacity-45',
                  )}
                >
                  <span className="flex size-8 items-center justify-center rounded-[8px] bg-surface-sunken text-ink-muted transition-colors duration-150 group-hover:bg-line group-hover:text-ink">
                    <FormIcon form={p.dosageForm} name={p.brandName} className="size-[18px]" />
                  </span>
                  <ProductName
                    raw={p.brandName}
                    extra={[p.strength, p.dosageForm].filter(Boolean).join(' ')}
                    className="min-w-0 truncate text-[15px] text-ink"
                  />
                  <span
                    className={cx(
                      'text-right text-sm whitespace-nowrap tabular',
                      isOut ? 'text-ink-subtle' : low ? 'text-warn-600' : 'text-ink-muted',
                    )}
                  >
                    {isOut
                      ? 'Out'
                      : `${low ? '▲ ' : ''}${p.eligibleBaseQuantity.toLocaleString('en-US')}`}
                  </span>
                  <span className="text-right text-[15px] whitespace-nowrap text-ink tabular">
                    {formatPaisa(paisa(unit.pricePaisa))}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {showStrips && data && (
        <div className="flex h-11 items-center gap-5 rounded-[16px] bg-surface px-5 text-[13px] text-ink-subtle @[68rem]:hidden">
          <section
            aria-label="Recent sales"
            className="flex min-w-0 flex-1 items-center gap-2 truncate tabular"
          >
            <span className="font-medium text-ink">Recent</span>
            {data.recentSales.length === 0
              ? 'No sales yet today'
              : data.recentSales.slice(0, 3).map((r) => (
                  <span key={r.saleId} title={r.receiptNo} className="whitespace-nowrap">
                    {shortReceipt(r.receiptNo)}{' '}
                    <span className="text-ink">{formatPaisa(paisa(r.totalPaisa))}</span>
                  </span>
                ))}
          </section>
          <section
            aria-label="Low stock"
            className="flex shrink-0 items-center gap-1.5"
            title={data.lowStock
              .map((l) => `${displayName(l.name).name}: ${l.onHandBase} ${l.basePlural}`)
              .join('\n')}
          >
            <span className="font-medium text-ink">Low stock</span>
            {data.lowStock.length === 0 ? (
              'none'
            ) : (
              <span className="text-warn-700">
                {data.lowStock.length} {data.lowStock.length === 1 ? 'item' : 'items'}
              </span>
            )}
          </section>
        </div>
      )}
      {showStrips && data && (
        <div className="hidden min-h-0 gap-4 @[68rem]:grid @[68rem]:grid-rows-[minmax(0,1fr)_auto]">
          <section
            aria-label="Recent sales"
            className="flex min-h-0 flex-col rounded-[16px] bg-surface px-5 pt-3 pb-2"
          >
            <h2 className="mb-1 shrink-0 text-[15px] font-medium text-ink">Recent sales</h2>
            {data.recentSales.length === 0 ? (
              <p className="py-1 text-[13px] text-ink-subtle">No sales yet today.</p>
            ) : (
              <ul className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
                {data.recentSales.map((r) => (
                  <li
                    key={r.saleId}
                    className="grid h-9 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b border-line text-sm tabular last:border-0"
                  >
                    <span className="truncate text-ink" title={r.receiptNo}>
                      {shortReceipt(r.receiptNo)}{' '}
                      <span className="text-[13px] text-ink-subtle">
                        · {r.lineCount} {r.lineCount === 1 ? 'item' : 'items'}
                      </span>
                    </span>
                    <span className="text-[13px] text-ink-subtle">{formatTime(r.completedAt)}</span>
                    <span className="w-24 text-right text-ink">
                      {formatPaisa(paisa(r.totalPaisa))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section
            aria-label="Low stock"
            className="flex max-h-[40vh] min-h-0 flex-col rounded-[16px] bg-surface px-5 pt-3 pb-2"
          >
            {data.lowStock.length === 0 ? (
              <p className="flex h-7 items-center justify-between text-[13px] text-ink-subtle">
                <span className="text-[15px] font-medium text-ink">Low stock</span>
                Nothing below its reorder level
              </p>
            ) : (
              <>
                <h2 className="mb-1 shrink-0 text-[15px] font-medium text-ink">
                  Low stock{' '}
                  <span className="text-[13px] font-normal text-ink-subtle">
                    · {data.lowStock.length}
                  </span>
                </h2>
                <ul className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
                  {data.lowStock.map((l) => (
                    <li
                      key={l.productId}
                      className="grid h-9 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-line text-sm last:border-0"
                    >
                      <ProductName raw={l.name} className="min-w-0 truncate text-ink" />
                      <span
                        className={cx(
                          'text-[13px] tabular',
                          l.onHandBase <= 0 ? 'text-danger-600' : 'text-warn-700',
                        )}
                      >
                        {l.onHandBase <= 0
                          ? 'Out of stock'
                          : `${l.onHandBase.toLocaleString('en-US')} ${l.basePlural} left`}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

const formatTime = (iso: string) =>
  new Intl.DateTimeFormat('en-PK', {
    timeZone: 'Asia/Karachi',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
