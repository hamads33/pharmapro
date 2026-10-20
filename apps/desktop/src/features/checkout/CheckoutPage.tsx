import {
  CircleAlert,
  CircleCheck,
  PackageSearch,
  ScanBarcode,
  Search,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Kbd } from '../../components/Kbd';
import { PreviewBadge } from '../../components/PreviewBadge';
import { cx } from '../../lib/cx';
import type { CartAction, CartResult, CartState } from './cart';
import type { PanelMode } from './CartPanel';
import { CartPanel } from './CartPanel';
import { MedicineSearch } from './MedicineSearch';
import { PREVIEW_CATALOG } from './previewCatalog';
import type { PreviewMedicine } from './previewCatalog';
import { searchCatalog } from './search';
import { SearchResultRow } from './SearchResultRow';

export interface CheckoutHandle {
  focusSearch: () => void;
  openPayment: () => void;
}

type Feedback = { tone: 'ok' | 'warn'; message: string } | null;

const LISTBOX_ID = 'medicine-results';

export function CheckoutPage({
  cart,
  dispatch,
  handleRef,
}: {
  cart: CartState;
  dispatch: (action: CartAction) => CartResult;
  handleRef: Ref<CheckoutHandle>;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [unitChoice, setUnitChoice] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [requestedMode, setMode] = useState<PanelMode>('bill');
  // Payment needs something to pay for; an empty bill always shows the bill view.
  const mode: PanelMode = cart.lines.length === 0 ? 'bill' : requestedMode;
  const [flashLineId, setFlashLineId] = useState<string | null>(null);

  const outcome = useMemo(() => searchCatalog(PREVIEW_CATALOG, query), [query]);
  const results = outcome.kind === 'results' ? outcome.items : [];
  const active = results[Math.min(highlight, results.length - 1)];

  const focusSearch = () => {
    setMode((m) => (m === 'payment' ? m : 'bill'));
    searchRef.current?.focus();
  };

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

  const unitFor = (m: PreviewMedicine) => unitChoice[m.id] ?? m.defaultUnitCode;

  const add = (medicine: PreviewMedicine, unitCode: string, via: 'scan' | 'search') => {
    const result = dispatch({ type: 'add', medicine, unitCode });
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
    const codes = active.units.map((u) => u.code);
    const index = codes.indexOf(unitFor(active));
    const next = codes[(index + direction + codes.length) % codes.length];
    if (next) setUnitChoice((c) => ({ ...c, [active.id]: next }));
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
        if (outcome.kind === 'barcode_match') add(outcome.medicine, outcome.unitCode, 'scan');
        else if (outcome.kind === 'barcode_unknown')
          setFeedback({ tone: 'warn', message: `Barcode not found: ${outcome.code}` });
        else if (active) add(active, unitFor(active), 'search');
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

  const runSample = (sample: string) => {
    setQuery(sample);
    setHighlight(0);
    searchRef.current?.focus();
  };

  return (
    <div className="flex h-full min-h-0">
      <section aria-label="Find medicine" className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2.5 border-b border-preview-200 bg-preview-50 px-5 py-1.5 text-[13px] text-preview-700">
          <PreviewBadge label="Checkout preview" />
          <p className="min-w-0 truncate">
            Transactions are not saved. Medicines below are{' '}
            <strong className="font-semibold">fictional preview data</strong> held in memory only.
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
          {outcome.kind === 'results' && (
            <>
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-line bg-surface-muted px-4 text-xs text-ink-subtle">
                <span>
                  <span className="font-semibold text-ink-muted">{results.length}</span>{' '}
                  {results.length === 1 ? 'match' : 'matches'} for “{query.trim()}”
                </span>
                <span className="hidden items-center gap-1 lg:flex">
                  Stock & expiry shown are preview values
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
                    selectedUnitCode={unitFor(m)}
                    onHover={() => setHighlight(i)}
                    onAdd={() => add(m, unitFor(m), 'search')}
                    onSelectUnit={(code) => {
                      setUnitChoice((c) => ({ ...c, [m.id]: code }));
                      setHighlight(i);
                      searchRef.current?.focus();
                    }}
                  />
                ))}
              </ul>
            </>
          )}

          {outcome.kind === 'idle' && <IdleState onSample={runSample} />}

          {outcome.kind === 'no_results' && (
            <EmptyState
              icon={<Search aria-hidden />}
              title={`No medicine matches “${outcome.query}”`}
              className="flex-1"
            >
              Check the spelling, or search by generic name or strength. Unknown items are never
              added automatically.
            </EmptyState>
          )}

          {outcome.kind === 'barcode_match' && (
            <EmptyState
              icon={<ScanBarcode aria-hidden />}
              title={`${outcome.medicine.brand} ${outcome.medicine.strength}`}
              className="flex-1"
              action={
                <span className="inline-flex items-center gap-1.5 text-xs text-ink-subtle">
                  <Kbd>Enter</Kbd> adds 1 {outcome.unitCode.toLowerCase()} — scanners send Enter
                  automatically
                </span>
              }
            >
              Barcode {outcome.code} matches this preview medicine.
            </EmptyState>
          )}

          {outcome.kind === 'barcode_unknown' && (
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
                      focusSearch();
                    }}
                  >
                    Search by name
                  </Button>
                  <Button
                    variant="secondary"
                    disabled
                    title="Product setup requires an admin and is built in M1"
                  >
                    Set up new product
                  </Button>
                </>
              }
            >
              <span className="tabular font-medium text-ink-muted">{outcome.code}</span> is not in
              the catalog. Nothing was added. Search by name instead; new products are set up by an
              admin (available in M1).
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

function IdleState({ onSample }: { onSample: (q: string) => void }) {
  const samples: Array<{ label: string; query: string; hint: string }> = [
    { label: 'para', query: 'para', hint: 'brand name' },
    { label: 'omeprazole', query: 'omeprazole', hint: 'generic name' },
    { label: '2900000000014', query: '2900000000014', hint: 'preview barcode' },
    { label: '4006381333931', query: '4006381333931', hint: 'unknown barcode' },
    { label: 'calcivit', query: 'calcivit', hint: 'long name' },
    { label: 'diclo', query: 'diclo', hint: 'expired stock' },
  ];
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
      <div className="mt-5 w-full max-w-lg rounded-lg border border-dashed border-preview-200 bg-preview-50/50 p-3">
        <p className="mb-2 text-xs font-semibold text-preview-700">Try the preview catalog</p>
        <div className="flex flex-wrap justify-center gap-1.5">
          {samples.map((s) => (
            <button
              key={s.query}
              type="button"
              onClick={() => onSample(s.query)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 text-[13px] text-ink hover:border-accent-600 hover:text-accent-700"
            >
              <span className="font-medium tabular">{s.label}</span>
              <span className="text-xs text-ink-subtle">{s.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
