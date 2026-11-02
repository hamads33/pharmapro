import {
  CircleAlert,
  CircleCheck,
  PackageSearch,
  Pill,
  QrCode,
  ScanBarcode,
  Search,
  TriangleAlert,
} from 'lucide-react';
import type { Khata } from './CartPanel';
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import type { CheckoutLookupResult, CheckoutProduct } from '@pharmapro/contracts';
import { formatExpiry, GS, looksLikeBarcode } from '@pharmapro/domain';
import type { Paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState';
import { Kbd } from '../../components/Kbd';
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
    <div className="flex h-full min-h-0 gap-1 pr-3 pb-3">
      <section aria-label="Find medicine" className="flex min-w-0 flex-1 flex-col">
        <CheckoutNoticeStrip session={session} isAdmin={isAdmin} />

        <div className="shrink-0 px-5 pt-4 pb-3">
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
          <div aria-live="polite" className="mt-2 min-h-8">
            {feedback && (
              <p
                key={feedback.message}
                className={cx(
                  'inline-flex max-w-full animate-toast-in items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium',
                  feedback.tone === 'ok' ? 'bg-ok-50 text-ok-700' : 'bg-warn-50 text-warn-700',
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
            'mx-5 mb-5 flex min-h-0 flex-col overflow-hidden rounded-2xl bg-surface shadow-md',
            outcome?.kind !== 'no_results' && 'flex-1',
          )}
        >
          {outcome?.kind === 'results' && (
            <>
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-line bg-surface-muted px-4 text-xs text-ink-subtle">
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

          {(outcome === null || outcome.kind === 'idle') && (
            <IdleState
              catalogSize={outcome?.kind === 'idle' ? outcome.catalogSize : null}
              isAdmin={isAdmin}
              onManageProducts={onManageProducts}
              onPick={(name) => {
                typedSince.current += 1;
                showingScanAnswer.current = false;
                setQuery(name);
                setHighlight(0);
                searchRef.current?.focus();
              }}
            />
          )}

          {outcome?.kind === 'no_results' && (
            <div className="flex items-start gap-3 px-5 py-4">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-ink-subtle">
                <Search aria-hidden className="size-4" strokeWidth={1.75} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  No medicine matches “{outcome.query}”
                </p>
                <p className="mt-0.5 text-[13px] text-ink-muted">
                  Check the spelling or try the generic name. Unknown items are never added.
                </p>
              </div>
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

function IdleState({
  catalogSize,
  isAdmin,
  onManageProducts,
  onPick,
}: {
  catalogSize: number | null;
  isAdmin: boolean;
  onManageProducts: () => void;
  onPick: (name: string) => void;
}) {
  // Read-only: this month's best sellers and stock alerts from the existing reports overview.
  const overview = useIpcQuery('getReportsOverview', { period: 'month' });
  if (catalogSize === 0) {
    return (
      <EmptyState
        icon={<Pill aria-hidden />}
        title="No products in the catalog yet"
        className="flex-1"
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
    );
  }
  const picks = overview.data?.topProducts.slice(0, 8) ?? [];
  const stock = overview.data?.stock;
  const alerts = stock
    ? [
        {
          n: stock.expiredBatches,
          label: ['expired batch', 'expired batches'],
          tone: 'danger' as const,
        },
        {
          n: stock.nearExpiryBatches,
          label: ['batch near expiry', 'batches near expiry'],
          tone: 'warn' as const,
        },
        {
          n: stock.lowStock,
          label: ['product low on stock', 'products low on stock'],
          tone: 'warn' as const,
        },
      ].filter((a) => a.n > 0)
    : [];
  const plural = (n: number, w: string[]) =>
    `${n.toLocaleString('en-US')} ${n === 1 ? w[0] : w[1]}`;
  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-5">
      <div className="flex items-center gap-3">
        <span className="flex size-9 items-center justify-center rounded-lg bg-accent-50 text-accent-700">
          <PackageSearch aria-hidden className="size-[18px]" strokeWidth={1.75} />
        </span>
        <div>
          <p className="text-sm font-semibold text-ink">Ready for the next item</p>
          <p className="text-[13px] text-ink-muted">
            Scan a pack or type a brand or generic name
            {catalogSize !== null && (
              <span className="tabular">
                {' '}
                · {catalogSize.toLocaleString('en-US')} active{' '}
                {catalogSize === 1 ? 'product' : 'products'}
              </span>
            )}
          </p>
        </div>
      </div>

      {alerts.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-medium tracking-wide text-ink-subtle uppercase">
            Stock alerts
          </h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {alerts.map((a) => (
              <li
                key={a.label[0]}
                className={cx(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium',
                  a.tone === 'danger' ? 'bg-danger-50 text-danger-700' : 'bg-warn-50 text-warn-700',
                )}
              >
                <TriangleAlert aria-hidden className="size-3.5" strokeWidth={1.75} />
                <span className="tabular">{plural(a.n, a.label)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {picks.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-medium tracking-wide text-ink-subtle uppercase">
            Quick picks · best sellers this month
          </h3>
          <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2">
            {picks.map((p) => (
              <li key={p.productId}>
                <button
                  type="button"
                  onClick={() => onPick(p.name)}
                  className="flex w-full flex-col items-start rounded-lg border border-line px-3 py-2.5 text-left transition-[border-color,background-color] duration-150 ease-out hover:border-accent-200 hover:bg-accent-50"
                >
                  <span className="w-full truncate text-sm font-medium text-ink">{p.name}</span>
                  <span className="w-full truncate text-xs text-ink-subtle">
                    {p.genericName ?? '—'} ·{' '}
                    <span className="tabular">
                      {p.onHandBase.toLocaleString('en-US')} {p.basePlural}
                    </span>{' '}
                    in stock
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {picks.length === 0 && alerts.length === 0 && (
        <p className="mt-5 text-[13px] text-ink-subtle">
          Best sellers and stock alerts appear here once sales are recorded.
        </p>
      )}
    </div>
  );
}
