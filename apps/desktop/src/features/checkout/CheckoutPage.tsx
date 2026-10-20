import {
  CircleAlert,
  CircleCheck,
  PackageSearch,
  Pill,
  ScanBarcode,
  Search,
  TriangleAlert,
} from 'lucide-react';
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import type { CheckoutLookupResult, CheckoutProduct } from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Kbd } from '../../components/Kbd';
import { PreviewBadge } from '../../components/PreviewBadge';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { productTitle } from './cart';
import type { CartAction, CartResult, CartState } from './cart';
import type { PanelMode } from './CartPanel';
import { CartPanel } from './CartPanel';
import { MedicineSearch } from './MedicineSearch';
import { SearchResultRow } from './SearchResultRow';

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
  cart,
  dispatch,
  handleRef,
  onManageProducts,
}: {
  cart: CartState;
  dispatch: (action: CartAction) => CartResult;
  handleRef: Ref<CheckoutHandle>;
  onManageProducts: () => void;
}) {
  const { isAdmin } = useAuth();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState<Lookup>(null);
  const [highlight, setHighlight] = useState(0);
  const [unitChoice, setUnitChoice] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [requestedMode, setMode] = useState<PanelMode>('bill');
  const [flashLineId, setFlashLineId] = useState<string | null>(null);
  const seq = useRef(0);
  // Payment needs something to pay for; an empty bill always shows the bill view.
  const mode: PanelMode = cart.lines.length === 0 ? 'bill' : requestedMode;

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
      () => void runLookup(query),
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
      if (cart.lines.length > 0) setMode('payment');
    },
  }));

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  // Leaving payment returns the cashier to scanning (deliberate focus return, UX-04).
  useEffect(() => {
    if (mode === 'bill') searchRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (mode !== 'payment') return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]'))
        setMode('bill');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  const unitFor = (p: CheckoutProduct) => unitChoice[p.id] ?? p.defaultUnitId;

  const add = (product: CheckoutProduct, unitId: string, via: 'scan' | 'search') => {
    const result = dispatch({ type: 'add', product, unitId });
    setFeedback({
      tone: result.ok ? 'ok' : 'warn',
      message: via === 'scan' && result.ok ? `Scanned · ${result.message}` : result.message,
    });
    if (result.ok) {
      setFlashLineId(result.state.lastTouchedId);
      setQuery('');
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

  const submit = async () => {
    const q = query;
    // Reuse the displayed result when it is current; otherwise look up now (fast scanner input).
    const current = lookup && lookup.query === q ? lookup.result : await runLookup(q);
    if (!current) return;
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
        if (query.trim()) void submit();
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
    <div className="flex h-full min-h-0">
      <section aria-label="Find medicine" className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2.5 border-b border-preview-200 bg-preview-50 px-5 py-1.5 text-[13px] text-preview-700">
          <PreviewBadge label="Sales not enabled" />
          <p
            className="min-w-0 truncate"
            title="Products, prices and stock are real. Completing sales, payment and receipts are built in milestone M2."
          >
            Catalog and stock are live.{' '}
            <strong className="font-semibold">The bill is not saved</strong> — completing sales
            arrives in M2.
          </p>
        </div>

        <div className="shrink-0 px-5 pt-4 pb-3">
          <MedicineSearch
            ref={searchRef}
            value={query}
            onChange={(v) => {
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
                className={cx(
                  'inline-flex max-w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium',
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

        <div className="mx-5 mb-5 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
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
            />
          )}

          {outcome?.kind === 'no_results' && (
            <EmptyState
              icon={<Search aria-hidden />}
              title={`No medicine matches “${outcome.query}”`}
              className="flex-1"
            >
              Check the spelling, or search by generic name or strength. Unknown items are never
              added automatically.
            </EmptyState>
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
                      setQuery('');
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
        onModeChange={setMode}
        onSetQuantity={(lineId, quantity) => {
          const r = dispatch({ type: 'setQuantity', lineId, quantity });
          if (!r.ok) setFeedback({ tone: 'warn', message: r.message });
        }}
        onRemove={(lineId) => {
          const r = dispatch({ type: 'remove', lineId });
          setFeedback({ tone: 'ok', message: r.message });
          searchRef.current?.focus();
        }}
        onClear={() => {
          dispatch({ type: 'clear' });
          setFeedback({ tone: 'ok', message: 'Bill cleared' });
          searchRef.current?.focus();
        }}
        onReturnFocus={() => searchRef.current?.focus()}
      />
    </div>
  );
}

function IdleState({
  catalogSize,
  isAdmin,
  onManageProducts,
}: {
  catalogSize: number | null;
  isAdmin: boolean;
  onManageProducts: () => void;
}) {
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
  return (
    <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8 text-center">
      <div className="mb-3 flex size-12 items-center justify-center rounded-xl bg-accent-50 text-accent-700">
        <PackageSearch aria-hidden className="size-6" />
      </div>
      <p className="text-base font-semibold text-ink">Ready for the next item</p>
      <p className="mt-1 max-w-md text-sm text-ink-subtle">
        Scan the pack barcode, or type part of a brand or generic name. Results show strength, form,
        selling unit, price and stock warnings.
      </p>
      {catalogSize !== null && (
        <p className="mt-3 text-xs text-ink-subtle tabular">
          {catalogSize.toLocaleString('en-US')} active {catalogSize === 1 ? 'product' : 'products'}{' '}
          in the catalog
        </p>
      )}
    </div>
  );
}
