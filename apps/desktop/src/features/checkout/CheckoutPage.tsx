import { ReferencePicker } from '../products/ReferencePicker';
import type { ReferencePick } from '../products/ReferencePicker';
import { CircleAlert, Pill, QrCode, ScanBarcode, Search, ChevronDown } from 'lucide-react';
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
import { PackArt } from './PackArt';
import { Kbd } from '../../components/Kbd';
import { ProductName } from '../../components/ProductName';
import { useAuth } from '../../lib/auth';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { productTitle, baseUnitsInCart, findUnit, isSellable } from './cart';
import type { CompletionProblem, PanelMode } from './CartPanel';
import { CartPanel } from './CartPanel';
import { CheckoutNoticeStrip } from './CheckoutNotices';
import { MedicineSearch } from './MedicineSearch';
import type { SearchMessage } from './MedicineSearch';
import { SearchResultRow } from './SearchResultRow';
import type { CheckoutSession } from './useCheckoutSession';

export interface CheckoutHandle {
  focusSearch: () => void;
  openPayment: () => void;
}

type Feedback = SearchMessage;
/** Stock refusals are errors (red); other refusals are warnings. */
const toneFor = (message: string): 'warn' | 'error' =>
  /out of stock|only expired stock|^Only \d+ /i.test(message) ? 'error' : 'warn';
type Lookup = { query: string; result: CheckoutLookupResult } | null;

const LISTBOX_ID = 'medicine-results';
const TYPING_DEBOUNCE_MS = 120;

function unavailableMessage(
  r: Extract<CheckoutLookupResult, { kind: 'barcode_unavailable' }>,
): string {
  return r.reason === 'product_inactive'
    ? `${displayName(r.productName).name} is disabled in Products`
    : `This pack of ${displayName(r.productName).name} is not sold separately`;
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
      setFeedback({ tone: toneFor(r.error.message), message: r.error.message });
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

  const [inspecting, inspect] = useState<string | null>(null);
  const [reference, showPack] = useState<ReferencePick | null>(null);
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
  const [order, setOrder] = useState<PickOrder>('top');
  const remaining = (p: CheckoutProduct) =>
    Math.max(0, p.eligibleBaseQuantity - baseUnitsInCart(cart.lines, p.id));
  const picks = orderedPicks(home.data?.picks ?? []).filter(
    (p) => isSellable(p) && remaining(p) >= findUnit(p, p.defaultUnitId).baseUnitsPerUnit,
  );
  if (order === 'az')
    picks.sort((a, b) =>
      displayName(a.brandName).name.localeCompare(displayName(b.brandName).name),
    );
  if (order === 'stock') picks.sort((a, b) => remaining(a) - remaining(b));
  useEffect(() => {
    if (active) document.getElementById('opt-' + active.id)?.scrollIntoView({ block: 'nearest' });
  }, [active]);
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
      tone: result.ok ? 'ok' : toneFor(result.message),
      message: result.message,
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
        setFeedback({ tone: toneFor(r.error.message), message: r.error.message });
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
      const p = picks[n];
      if (p) add(p, p.defaultUnitId, 'search');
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
              inspect(null);
              showPack(null);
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
            message={feedback}
          />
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
              <div className="flex shrink-0 items-center justify-between gap-3 bg-surface-sunken pb-3">
                <strong className="text-xl">
                  {results.length} {results.length === 1 ? 'result' : 'results'}
                  {outcome.truncated && ' — refine search'}
                </strong>
                <span className="text-sm text-ink-subtle">Stock excludes expired batches</span>
              </div>
              <div
                aria-hidden
                className="mx-3 grid shrink-0 grid-cols-[minmax(0,1fr)_12%_13%_14%_17%] gap-1 px-3 py-3 text-xs uppercase text-ink-subtle"
              >
                <span>Product</span>
                <span>Rack</span>
                <span>Stock</span>
                <span>Sell as</span>
                <span className="text-right">Price</span>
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
                    remaining={remaining(m)}
                    onAdd={() => {
                      submittedAt.current = typedSince.current;
                      add(m, unitFor(m), 'search');
                    }}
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

          {outcome?.kind === 'no_results' && query === outcome.query && inspecting === query && (
            <div className="overflow-y-auto rounded-2xl bg-surface p-5">
              <div className="mb-3 flex items-center justify-between">
                <strong>Requested medicine · Catalogue only</strong>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    inspect(null);
                    showPack(null);
                    focusSearch();
                  }}
                >
                  Back to results
                </Button>
              </div>
              {reference ? (
                <div className="space-y-3">
                  <h3 className="font-semibold">
                    {[
                      reference.medicine.productName || reference.medicine.brandName,
                      ...[reference.medicine.strength, reference.medicine.dosageForm].filter(
                        (x) =>
                          x &&
                          !reference.medicine.productName?.toLowerCase().includes(x.toLowerCase()),
                      ),
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  </h3>
                  <p>
                    {reference.description} · {reference.medicine.manufacturer}
                  </p>
                  <p>Not stocked here</p>
                  <div className="space-y-2 rounded-xl bg-surface-muted p-4 text-sm">
                    <strong>No verified comparison available</strong>
                    <p>Check the strength, form and pack. A search result is not a substitution.</p>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        typedSince.current++;
                        showingScanAnswer.current = false;
                        setQuery(reference.ingredient ?? '');
                        setLookup(null);
                        setHighlight(0);
                        inspect(null);
                        showPack(null);
                        focusSearch();
                      }}
                    >
                      {reference.ingredient
                        ? 'Search for ' + reference.ingredient
                        : 'Search local products'}
                    </Button>
                  </div>
                  <Button variant="ghost" onClick={() => showPack(null)}>
                    Back to catalogue
                  </Button>
                </div>
              ) : (
                <ReferencePicker initial={query} inspect onPick={showPack} />
              )}
            </div>
          )}
          {outcome?.kind === 'no_results' && inspecting !== query && (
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
              {!looksLikeBarcode(query.trim()) && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    inspect(query);
                    showPack(null);
                  }}
                >
                  Check medicine catalogue
                </Button>
              )}
            </div>
          )}

          {homeView && !query.trim() && inspecting !== query && (
            <HomeWorkspace
              data={home.data}
              showStrips
              catalogEmpty={homeEmpty && cart.lines.length === 0}
              isAdmin={isAdmin}
              onManageProducts={onManageProducts}
              {...{ picks, order, setOrder, remaining }}
              onAdd={(p) => add(p, p.defaultUnitId, 'search')}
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
          if (!r.ok) setFeedback({ tone: toneFor(r.message), message: r.message });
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
  const tail = no.split(/[-\/]/).pop() ?? no;
  return `#${tail.replace(/^0+(?=\d)/, '')}`;
}

function HomeWorkspace({
  data,
  showStrips,
  catalogEmpty,
  isAdmin,
  onManageProducts,
  picks,
  order,
  setOrder,
  remaining,
  onAdd,
}: {
  data: QuickPicks | null;
  showStrips: boolean;
  /** True only when the products table has no active product and the bill is empty. */
  catalogEmpty: boolean;
  isAdmin: boolean;
  onManageProducts: () => void;
  picks: CheckoutProduct[];
  order: PickOrder;
  setOrder: (o: PickOrder) => void;
  remaining: (p: CheckoutProduct) => number;
  onAdd: (p: CheckoutProduct) => void;
}) {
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
  return (
    <div className="flex flex-1 flex-col gap-2">
      <section aria-label="Quick picks" className="flex flex-1 flex-col">
        <div className="mb-1 flex h-10 shrink-0 items-center justify-between gap-4">
          <h2 className="flex min-w-0 items-baseline gap-2 truncate">
            <span className="text-xl font-semibold text-ink">Quick picks</span>
            <span className="truncate text-[13px] text-ink-subtle">
              {data?.source === 'pinned'
                ? 'Pinned first'
                : data?.source === 'sales'
                  ? 'Best sellers, 30 days'
                  : 'In stock, A–Z'}{' '}
              · Alt+1–9
            </span>
          </h2>
          <label className="relative shrink-0">
            <span className="sr-only">Order quick picks</span>
            <select
              value={order}
              onChange={(e) => setOrder(e.target.value as PickOrder)}
              className="h-8 appearance-none rounded-full border border-line-strong bg-surface pr-8 pl-3.5 text-[13px] text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/15"
            >
              <option value="top">
                {data?.source === 'pinned' ? 'Pinned first' : 'Top sellers'}
              </option>
              <option value="az">A–Z</option>
              <option value="stock">Lowest stock</option>
            </select>
            <ChevronDown
              aria-hidden
              className="pointer-events-none absolute top-1/2 right-3 size-3.5 -translate-y-1/2 text-ink-subtle"
            />
          </label>
        </div>
        <div className="grid flex-1 grid-cols-3 grid-rows-[repeat(2,minmax(9.5rem,1fr))] gap-3">
          {picks.slice(0, 6).map((p) => {
            const u = findUnit(p, p.defaultUnitId);
            const count = Math.floor(remaining(p) / u.baseUnitsPerUnit);
            return (
              <button
                key={p.id}
                type="button"
                title={[productTitle(p), p.genericName, p.dosageForm, p.rack]
                  .filter(Boolean)
                  .join(' · ')}
                onClick={() => onAdd(p)}
                className="relative flex min-w-0 flex-col rounded-[16px] bg-surface px-4 py-3 text-left hover:ring-1 hover:ring-ink focus-visible:ring-2"
              >
                <div className="relative w-full min-h-12 flex-1">
                  <PackArt product={p} className="absolute inset-0 size-full" />
                  {p.rack && (
                    <span className="absolute left-0 top-0 max-w-[38%] truncate rounded-md bg-surface-sunken px-2 py-1 font-mono text-xs">
                      {p.rack}
                    </span>
                  )}
                  <span
                    className={cx(
                      'absolute right-0 top-1 rounded bg-surface text-xs tabular',
                      p.availability === 'low_stock' ? 'text-warn-700' : 'text-ink-subtle',
                    )}
                  >
                    {count.toLocaleString('en-US')} left
                  </span>
                </div>
                <ProductName
                  raw={productTitle(p)}
                  className="w-full truncate text-lg font-semibold"
                />
                <span className="w-full truncate text-sm text-ink-subtle">
                  {p.genericName || p.dosageForm || u.label}
                </span>
                <span className="mt-1 flex w-full flex-wrap items-center justify-between border-t border-line pt-1">
                  <span className="text-sm text-ink-subtle">{u.label}</span>
                  <strong className="tabular">{formatPaisa(paisa(u.pricePaisa))}</strong>
                </span>
              </button>
            );
          })}
          {data && !picks.length && (
            <p className="col-span-3 self-center text-center text-ink-subtle">
              No quick picks available. Search for a smaller unit or check stock.
            </p>
          )}
        </div>
      </section>

      {showStrips && data && (
        <div className="flex h-8 items-center gap-5 rounded-[16px] bg-surface px-5 text-[13px] text-ink-subtle">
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
    </div>
  );
}
