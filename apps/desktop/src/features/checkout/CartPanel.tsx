import {
  BookUser,
  ArrowLeft,
  Banknote,
  CircleAlert,
  CircleCheck,
  Clock3,
  CloudOff,
  Printer,
  RefreshCw,
  ScanBarcode,
  Trash2,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Customer, IpcError, SaleDetail } from '@pharmapro/contracts';
import { useIpcQuery } from '../../lib/useIpcQuery';
import {
  cashChange,
  formatExpiry,
  formatPaisa,
  paisa,
  parseRupees,
  subtractPaisa,
} from '@pharmapro/domain';
import type { Paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { FormIcon } from '../../components/FormIcon';
import { Kbd } from '../../components/Kbd';
import { MoneyAmount } from '../../components/MoneyAmount';
import { ProductName } from '../../components/ProductName';
import { cx } from '../../lib/cx';
import { formatDateTime } from '../../lib/format';
import { cartTotals, productTitle, quickTenders } from './cart';
import type { CartLine as CartLineModel, CartState } from './cart';
import { PrintStatusPanel } from '../printing/PrintStatusPanel';
import { CartLine } from './CartLine';
import type { CompleteOutcome, DraftSaveState } from './useCheckoutSession';

export type PanelMode = 'bill' | 'payment' | 'done';

/** A refused completion, mapped onto the bill so the cashier can see which line to fix. */
export interface CompletionProblem {
  error: IpcError;
  /** lineId → message */
  lines: Record<string, string>;
  tendered: string | null;
}

export function CartPanel({
  cart,
  mode,
  flashLineId,
  saveState,
  completing,
  salesBlocked,
  problem,
  lastSale,
  onModeChange,
  onSetQuantity,
  onRemove,
  onClear,
  onReturnFocus,
  onComplete,
  onRefreshPrices,
  onNewSale,
}: {
  cart: CartState;
  mode: PanelMode;
  flashLineId: string | null;
  saveState: DraftSaveState;
  completing: boolean;
  /** Set when the clock guard paused sales: the reason shown instead of completing. */
  salesBlocked: string | null;
  problem: CompletionProblem | null;
  lastSale: SaleDetail | null;
  onModeChange: (mode: PanelMode) => void;
  onSetQuantity: (lineId: string, quantity: number) => void;
  onRemove: (lineId: string) => void;
  onClear: () => void;
  onReturnFocus: () => void;
  onComplete: (tenderedPaisa: Paisa, khata?: Khata) => Promise<CompleteOutcome>;
  onRefreshPrices: () => void;
  onNewSale: () => void;
}) {
  const { subtotal, unitCount } = cartTotals(cart.lines);
  const empty = cart.lines.length === 0;
  const total = subtotal; // Discount/tax rules are deferred (D-10, D-02); none are applied.

  if (mode === 'done' && lastSale) return <CompletedPanel sale={lastSale} onNewSale={onNewSale} />;

  return (
    <aside
      aria-label="Current bill"
      className="flex h-full min-h-0 w-[clamp(21rem,32%,26.25rem)] shrink-0 flex-col gap-3 @container"
    >
      <div
        className={cx(
          'flex min-h-0 flex-col overflow-hidden rounded-[16px] bg-surface text-ink',
          // With items, the card hugs its lines and "Last scanned" uses the space below.
          mode === 'bill' && !empty ? 'flex-[0_1_auto]' : 'flex-1',
        )}
      >
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 px-5">
          {mode === 'bill' ? (
            <>
              <div className="min-w-0">
                <h2 className="text-[15px] font-medium text-ink">Current bill</h2>
                <p className="text-[13px] text-ink-subtle tabular" aria-live="polite">
                  {empty
                    ? 'No items'
                    : `${cart.lines.length} ${cart.lines.length === 1 ? 'line' : 'lines'} · ${unitCount} ${unitCount === 1 ? 'unit' : 'units'}`}
                  {!empty && <SaveNote state={saveState} />}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                icon={<Trash2 aria-hidden className="size-4" />}
                disabled={empty || completing}
                onClick={onClear}
              >
                Clear bill
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                icon={<ArrowLeft aria-hidden className="size-4" />}
                disabled={completing}
                onClick={() => onModeChange('bill')}
              >
                Back to bill <Kbd>Esc</Kbd>
              </Button>
              <span className="text-[13px] font-semibold text-ink-muted">Cash payment</span>
            </>
          )}
        </header>

        {mode === 'bill' ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto" tabIndex={-1}>
              {empty ? (
                <div className="flex h-full flex-col justify-center px-6 pb-6">
                  <div
                    aria-hidden
                    className="h-24 shrink-0 rounded-[18px] bg-[repeating-linear-gradient(-45deg,color-mix(in_srgb,var(--color-ink)_9%,transparent)_0_2px,transparent_2px_9px)] bg-surface-sunken"
                  />
                  <p className="mt-5 text-lg font-normal text-ink">
                    Scan or search to start a sale
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-subtle">
                    Press <Kbd>F2</Kbd> to focus search
                  </p>
                </div>
              ) : (
                <ul aria-label="Bill lines" className="pb-1">
                  {cart.lines.map((line, index) => (
                    <CartLine
                      key={line.id}
                      line={line}
                      index={index}
                      error={problem?.lines[line.id] ?? null}
                      flashKey={line.id === flashLineId ? cart.touchSeq : null}
                      onSetQuantity={(q) => onSetQuantity(line.id, q)}
                      onRemove={() => onRemove(line.id)}
                      onDoneEditing={onReturnFocus}
                    />
                  ))}
                  <li aria-hidden className="px-5 py-2.5 text-center text-[13px] text-ink-subtle">
                    Scan or search to add more · <Kbd>F2</Kbd>
                  </li>
                </ul>
              )}
            </div>
          </>
        ) : (
          <PaymentPanel
            cart={cart}
            total={total}
            completing={completing}
            salesBlocked={salesBlocked}
            problem={problem}
            onComplete={onComplete}
            onRefreshPrices={onRefreshPrices}
            onBackToBill={() => onModeChange('bill')}
          />
        )}
      </div>
      {mode === 'bill' && !empty && (
        <LastScanned
          line={cart.lines.find((l) => l.id === flashLineId) ?? cart.lines[cart.lines.length - 1]!}
        />
      )}
      {mode === 'bill' && (
        <BillTotals
          subtotal={subtotal}
          total={total}
          unitCount={unitCount}
          empty={empty}
          onPay={() => onModeChange('payment')}
        />
      )}
    </aside>
  );
}

/**
 * Fills the space between a short bill and the totals with the details of the line just
 * scanned or added (so the cashier can confirm the right medicine, pack and stock).
 */
function LastScanned({ line }: { line: CartLineModel }) {
  const ref = useRef<HTMLElement>(null);
  const [roomy, setRoomy] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Border-box height, and the border never changes, so showing the details cannot change
    // the measurement (no resize loop).
    const ro = new ResizeObserver(([e]) =>
      setRoomy((e?.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight) >= 140),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const p = line.product;
  const left = p.eligibleBaseQuantity - line.quantity * line.unit.baseUnitsPerUnit;
  const perBase =
    line.unit.baseUnitsPerUnit > 1
      ? Math.round(line.unit.pricePaisa / line.unit.baseUnitsPerUnit)
      : null;
  return (
    <section
      ref={ref}
      aria-label="Last scanned"
      aria-hidden={!roomy}
      className={cx(
        'flex min-h-0 flex-1 flex-col overflow-hidden rounded-[16px] border border-dashed px-5 py-3 text-sm',
        // Without room for the details it is just space, never a clipped sliver.
        roomy ? 'border-line-strong' : 'invisible border-transparent',
      )}
    >
      <p className="text-xs text-ink-subtle">Last scanned</p>
      <div className="mt-1.5 flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-surface-sunken text-ink-muted">
          <FormIcon form={p.dosageForm} name={p.brandName} className="size-5" />
        </span>
        <div className="min-w-0">
          <ProductName
            raw={p.brandName}
            extra={[p.strength, p.dosageForm].filter(Boolean).join(' ')}
            className="line-clamp-2 text-[15px] font-medium text-ink"
          />
          {p.genericName && <p className="truncate text-[13px] text-ink-subtle">{p.genericName}</p>}
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px] tabular">
        <dt className="text-ink-subtle">Price</dt>
        <dd className="text-right text-ink">
          {formatPaisa(paisa(line.unit.pricePaisa))} / {line.unit.label.toLowerCase()}
          {perBase !== null && (
            <span className="text-ink-subtle">
              {' '}
              · {formatPaisa(paisa(perBase))} / {p.baseUnitPlural.replace(/s$/, '')}
            </span>
          )}
        </dd>
        <dt className="text-ink-subtle">Left after sale</dt>
        <dd className={cx('text-right', left <= 0 ? 'text-danger-600' : 'text-ink')}>
          {Math.max(0, left).toLocaleString('en-US')}{' '}
          {Math.max(0, left) === 1 ? p.baseUnitPlural.replace(/s$/, '') : p.baseUnitPlural}
        </dd>
        {p.nearestEligibleExpiry && (
          <>
            <dt className="text-ink-subtle">Nearest expiry</dt>
            <dd className="text-right text-ink">{formatExpiry(p.nearestEligibleExpiry)}</dd>
          </>
        )}
      </dl>
    </section>
  );
}

function SaveNote({ state }: { state: DraftSaveState }) {
  if (state === 'failed')
    return <span className="font-medium text-danger-700"> · not saved — check Diagnostics</span>;
  if (state === 'saved' || state === 'saving')
    return (
      <span title="Kept on this computer if you lock the screen or the app closes"> · saved</span>
    );
  return null;
}

function BillTotals({
  subtotal,
  total,
  unitCount,
  empty,
  onPay,
}: {
  subtotal: Paisa;
  total: Paisa;
  unitCount: number;
  empty: boolean;
  onPay: () => void;
}) {
  return (
    <>
      <section
        aria-label="Bill total"
        className="max-h-[132px] shrink-0 rounded-[16px] bg-[linear-gradient(135deg,var(--color-sand-from)_0%,var(--color-sand-to)_100%)] px-5 py-3 text-on-sand shadow-[inset_0_0_0_1px_var(--color-line)]"
      >
        <p className="text-sm text-on-sand/70">Total</p>
        <div className="flex">
          <MoneyAmount
            value={total}
            className="text-[40px] leading-[48px] font-normal tracking-tight text-on-sand"
            symbolClassName="text-xl font-normal text-on-sand/60"
          />
        </div>
        <p className="flex justify-between text-sm text-on-sand/70 tabular">
          <span>
            Subtotal
            {unitCount > 0 &&
              ` · ${unitCount.toLocaleString('en-US')} ${unitCount === 1 ? 'unit' : 'units'}`}
          </span>
          <MoneyAmount
            value={subtotal}
            className="text-on-sand/80"
            symbolClassName="text-on-sand/60"
          />
        </p>
      </section>
      <Button
        variant="primary"
        className="h-13 w-full shrink-0 rounded-[10px] text-base font-medium disabled:!bg-night disabled:!text-on-night disabled:opacity-40"
        disabled={empty}
        onClick={onPay}
        icon={<Banknote aria-hidden className="!size-[18px]" strokeWidth={1.6} />}
        trailing={<Kbd tone="onAccent">F4</Kbd>}
      >
        Review payment
      </Button>
    </>
  );
}

function PaymentPanel({
  cart,
  total,
  completing,
  salesBlocked,
  problem,
  onComplete,
  onRefreshPrices,
  onBackToBill,
}: {
  cart: CartState;
  total: Paisa;
  completing: boolean;
  salesBlocked: string | null;
  problem: CompletionProblem | null;
  onComplete: (tenderedPaisa: Paisa, khata?: Khata) => Promise<CompleteOutcome>;
  onRefreshPrices: () => void;
  onBackToBill: () => void;
}) {
  const [cashInput, setCashInput] = useState('');
  const [khataOn, setKhataOn] = useState(false);
  const [buyer, setBuyer] = useState<Customer | null>(null);
  const [accountInput, setAccountInput] = useState('');
  const cashRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const reasonId = useId();
  const accountParsed = parseRupees(accountInput);
  // On account: the whole bill unless the cashier enters a smaller part.
  const onAccount = (
    khataOn && buyer ? Math.min(total, accountInput.trim() ? (accountParsed ?? -1) : total) : 0
  ) as Paisa;
  const due = (total - Math.max(0, onAccount)) as Paisa;
  const tenderedRaw = parseRupees(cashInput);
  const tendered = (due === 0 && cashInput.trim() === '' ? 0 : tenderedRaw) as Paisa | null;
  const change = tendered === null ? null : cashChange(due, tendered);
  const invalid =
    (cashInput.trim() !== '' && (tenderedRaw === null || tenderedRaw < 0)) || onAccount < 0;
  const khataIncomplete = khataOn && !buyer;
  const canComplete =
    !completing && !salesBlocked && change !== null && !invalid && !khataIncomplete;
  const lineCount = cart.lines.length;

  useEffect(() => {
    cashRef.current?.focus();
  }, []);

  // A refusal must be seen even on a 640 px tall screen where the panel scrolls.
  useEffect(() => {
    if (problem) alertRef.current?.scrollIntoView({ block: 'start' });
  }, [problem]);

  const submit = () => {
    if (!canComplete || tendered === null) return;
    void onComplete(
      tendered,
      khataOn && buyer ? { customerId: buyer.id, onAccountPaisa: onAccount } : undefined,
    ).then((r) => {
      if (!r.ok) cashRef.current?.focus();
    });
  };

  const priceConflict =
    problem?.error.code === 'CONFLICT' &&
    Object.keys(problem.error.fieldErrors ?? {}).some((k) => k.endsWith('unitPricePaisa'));
  const lineProblems = problem
    ? cart.lines
        .map((l, i) => ({ line: l, i, message: problem.lines[l.id] }))
        .filter((x) => x.message)
    : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {problem && !completing && (
          <div
            ref={alertRef}
            role="alert"
            className="rounded-lg border border-transparent bg-surface-sunken px-3.5 py-3 text-[13px] text-danger-700"
          >
            <p className="flex items-start gap-2 font-semibold">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {problem.error.message}
            </p>
            {lineProblems.length > 0 && (
              <ul className="mt-1.5 space-y-1 pl-6">
                {lineProblems.map((x) => (
                  <li key={x.line.id}>
                    <span className="font-medium">
                      Line {x.i + 1} · {productTitle(x.line.product)}:
                    </span>{' '}
                    {x.message}
                  </li>
                ))}
              </ul>
            )}
            {problem.tendered && <p className="mt-1 pl-6">{problem.tendered}</p>}
            <div className="mt-2 flex flex-wrap gap-2 pl-6">
              {priceConflict && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<RefreshCw aria-hidden className="size-4" />}
                  onClick={onRefreshPrices}
                >
                  Update prices
                </Button>
              )}
              {lineProblems.length > 0 && (
                <Button size="sm" variant="secondary" onClick={onBackToBill}>
                  Fix the bill
                </Button>
              )}
            </div>
            {(problem.error.code === 'INTERNAL' || problem.error.code === 'UNAVAILABLE') && (
              <p className="mt-1.5 pl-6 text-danger-700">
                The bill is still here. Press Complete sale again — the same sale is never saved
                twice.
              </p>
            )}
          </div>
        )}
        <div className="rounded-lg border border-line bg-surface-muted px-4 py-3">
          <p className="text-xs font-medium tracking-wide text-ink-subtle uppercase">Amount due</p>
          <MoneyAmount
            value={total}
            className="block text-left text-[32px] leading-10 font-bold tracking-tight text-ink"
            symbolClassName="text-lg text-ink-muted"
          />
          <p className="text-xs text-ink-subtle">
            {lineCount} {lineCount === 1 ? 'line' : 'lines'} · no discount or tax applied
          </p>
        </div>

        <fieldset>
          <legend className="mb-1.5 text-[13px] font-semibold text-ink-muted">
            Payment method
          </legend>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={!khataOn}
              onClick={() => setKhataOn(false)}
              className={cx(
                'flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold',
                !khataOn
                  ? 'border-2 border-accent-600 bg-accent-50 text-accent-800'
                  : 'border border-line bg-surface text-ink-muted',
              )}
            >
              <Banknote aria-hidden className="size-4" /> Cash
            </button>
            <button
              type="button"
              aria-pressed={khataOn}
              onClick={() => setKhataOn(true)}
              className={cx(
                'flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold',
                khataOn
                  ? 'border-2 border-accent-600 bg-accent-50 text-accent-800'
                  : 'border border-line bg-surface text-ink-muted',
              )}
            >
              <BookUser aria-hidden className="size-4" /> Khata (account)
            </button>
          </div>
        </fieldset>

        {khataOn && (
          <KhataPicker
            buyer={buyer}
            onBuyer={setBuyer}
            total={total}
            accountInput={accountInput}
            onAccountInput={setAccountInput}
            onAccount={onAccount}
          />
        )}

        <div>
          <label
            htmlFor="cash-received"
            className="mb-1.5 block text-[13px] font-semibold text-ink-muted"
          >
            Cash received
          </label>
          <div
            className={cx(
              'flex h-12 items-center rounded-lg border bg-surface px-3 focus-within:ring-4',
              invalid || problem?.tendered
                ? 'border-danger-600 focus-within:ring-danger-50'
                : 'border-line-strong focus-within:border-accent-600 focus-within:ring-accent-100',
            )}
          >
            <span className="mr-2 text-sm font-semibold text-ink-subtle">Rs</span>
            <input
              ref={cashRef}
              id="cash-received"
              inputMode="decimal"
              autoComplete="off"
              value={cashInput}
              readOnly={completing}
              onChange={(e) => setCashInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${reasonId}-cash` : undefined}
              placeholder="0.00"
              className="h-full min-w-0 flex-1 bg-transparent text-right text-xl font-semibold text-ink tabular focus:outline-none"
            />
          </div>
          {invalid && (
            <p id={`${reasonId}-cash`} className="mt-1 text-xs text-danger-700">
              Enter an amount like 1500 or 1,500.50
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {quickTenders(due).map((amount, i) => (
              <button
                key={amount}
                type="button"
                disabled={completing}
                onClick={() => {
                  setCashInput(formatPaisa(amount, { symbol: null }));
                  cashRef.current?.focus();
                }}
                className="h-8 rounded-full border border-line bg-surface px-2.5 text-[13px] font-medium text-ink-muted tabular hover:bg-surface-muted"
              >
                {i === 0 ? 'Exact' : formatPaisa(amount)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <footer className="shrink-0 border-t-2 border-line-strong bg-canvas px-5 pt-4 pb-5">
        <div
          className={cx(
            'mb-3 flex items-baseline justify-between rounded-lg px-4 py-2.5',
            change !== null
              ? 'bg-surface-sunken'
              : tendered !== null && !invalid
                ? 'bg-surface-sunken'
                : 'bg-surface-muted',
          )}
          aria-live="polite"
        >
          <span className="text-[15px] font-semibold text-ink">
            {tendered !== null && change === null && !invalid ? 'Short by' : 'Change due'}
          </span>
          {tendered === null || invalid ? (
            <span className="text-sm text-ink-subtle">Enter cash received</span>
          ) : change !== null ? (
            <MoneyAmount
              value={change}
              className="text-2xl font-bold text-ok-700"
              symbolClassName="text-sm text-ok-700"
            />
          ) : (
            <MoneyAmount
              value={subtractPaisa(total, tendered)}
              className="text-2xl font-bold text-warn-700"
              symbolClassName="text-sm text-warn-700"
            />
          )}
        </div>

        <Button
          variant="primary"
          size="xl"
          className="w-full"
          disabled={!canComplete}
          aria-describedby={reasonId}
          onClick={submit}
          icon={
            completing ? (
              <RefreshCw aria-hidden className="size-5 animate-spin" />
            ) : (
              <CircleCheck aria-hidden className="size-5" />
            )
          }
          trailing={canComplete ? <Kbd tone="onAccent">Enter</Kbd> : undefined}
        >
          {completing ? 'Saving sale…' : 'Complete sale'}
        </Button>
        <p
          id={reasonId}
          className={cx(
            'mt-2 flex items-start gap-1.5 text-xs leading-4',
            salesBlocked ? 'text-danger-700' : 'text-ink-subtle',
          )}
        >
          {salesBlocked ? (
            <>
              <Clock3 aria-hidden className="mt-px size-3.5 shrink-0" />
              {salesBlocked}
            </>
          ) : (
            <>
              <Printer aria-hidden className="mt-px size-3.5 shrink-0" />
              The sale is saved on this computer first; the receipt prints after that. A printer
              problem never undoes the sale.
            </>
          )}
        </p>
      </footer>
    </div>
  );
}

/** Shown after a sale is saved, until the next item is scanned. Scanning is never blocked. */
function CompletedPanel({ sale, onNewSale }: { sale: SaleDetail; onNewSale: () => void }) {
  return (
    <aside
      aria-label="Sale completed"

      className="flex h-full min-h-0 w-[clamp(22rem,36%,32rem)] shrink-0 flex-col overflow-hidden rounded-[16px] bg-surface text-ink"
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4">
        <CircleCheck aria-hidden className="size-5 text-ok-600" />
        <h2 className="text-[15px] font-semibold text-ink">Sale saved</h2>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
        <div className="rounded-lg border border-transparent bg-surface-sunken px-4 py-3">
          <p className="text-xs font-medium tracking-wide text-ok-700 uppercase">Receipt number</p>
          <p className="text-[26px] leading-9 font-bold tracking-tight text-ink tabular">
            {sale.receiptNo}
          </p>
          <p className="text-xs text-ink-subtle">
            {formatDateTime(sale.completedAt)} · {sale.cashierName} · {sale.lines.length}{' '}
            {sale.lines.length === 1 ? 'line' : 'lines'}
          </p>
        </div>
        <div className="flex items-baseline justify-between rounded-lg bg-surface-muted px-4 py-3">
          <span className="text-[15px] font-semibold text-ink">Change to give</span>
          <MoneyAmount
            value={paisa(sale.changePaisa)}
            className="text-[28px] leading-9 font-bold text-ink"
            symbolClassName="text-base text-ink-muted"
          />
        </div>
        <div className="space-y-2">
          <PrintStatusPanel key={sale.id} saleId={sale.id} compact />
        </div>
        <dl className="space-y-1.5 border-t border-line pt-3 text-[14px]">
          <Row label="Total" value={sale.totalPaisa} strong />
          <Row label="Cash received" value={sale.tenderedPaisa} />
        </dl>
        <div className="space-y-2">
          <Chip tone="neutral" icon={<CloudOff aria-hidden className="size-3.5" />}>
            Queued for cloud sync (not set up yet)
          </Chip>
          {sale.alreadyCompleted && (
            <p className="text-xs font-medium text-ink-muted">
              This sale had already been saved — nothing was recorded twice.
            </p>
          )}
        </div>
      </div>
      <footer className="shrink-0 border-t-2 border-line-strong bg-canvas px-5 pt-4 pb-5">
        <Button
          variant="primary"
          size="xl"
          className="w-full"
          onClick={onNewSale}
          icon={<ScanBarcode aria-hidden className="size-5" />}
          trailing={<Kbd tone="onAccent">Esc</Kbd>}
        >
          Next customer
        </Button>
        <p className="mt-2 text-center text-xs text-ink-subtle">
          Or just scan the next item — the search box is ready.
        </p>
      </footer>
    </aside>
  );
}

function Row({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-ink-muted">{label}</dt>
      <dd>
        <MoneyAmount
          value={paisa(value)}
          className={strong ? 'font-semibold text-ink' : 'text-ink'}
        />
      </dd>
    </div>
  );
}

export interface Khata {
  customerId: string | null;
  onAccountPaisa: number;
}

/** Choose the customer and how much of the bill goes on their account (khata). */
function KhataPicker({
  buyer,
  onBuyer,
  total,
  accountInput,
  onAccountInput,
  onAccount,
}: {
  buyer: Customer | null;
  onBuyer: (c: Customer | null) => void;
  total: Paisa;
  accountInput: string;
  onAccountInput: (v: string) => void;
  onAccount: number;
}) {
  const [query, setQuery] = useState('');
  const found = useIpcQuery('listCustomers', { query, limit: 6 }, { debounceMs: 150 });
  if (buyer) {
    const room = buyer.creditLimitPaisa - buyer.balancePaisa;
    const over = onAccount > room;
    return (
      <div
        className="space-y-2 rounded-xl border border-line bg-surface-muted p-3"
        data-testid="khata"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold" title={buyer.name}>
              {buyer.name}
            </p>
            <p className="text-xs text-ink-subtle">
              Owes {formatPaisa(paisa(buyer.balancePaisa))} · limit{' '}
              {formatPaisa(paisa(buyer.creditLimitPaisa))}
            </p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => onBuyer(null)}>
            Change
          </Button>
        </div>
        <label className="block text-[13px] font-semibold text-ink-muted" htmlFor="on-account">
          On account (pay later)
        </label>
        <div className="flex h-10 items-center rounded-lg border border-line-strong bg-surface px-3">
          <span className="mr-2 text-sm font-semibold text-ink-subtle">Rs</span>
          <input
            id="on-account"
            inputMode="decimal"
            autoComplete="off"
            value={accountInput}
            placeholder={formatPaisa(total, { symbol: null })}
            onChange={(e) => onAccountInput(e.target.value)}
            className="h-full min-w-0 flex-1 bg-transparent text-right font-semibold tabular focus:outline-none"
          />
        </div>
        <p className={cx('text-xs', over ? 'text-danger-700' : 'text-ink-subtle')}>
          {over
            ? `Over the credit limit: only ${formatPaisa(paisa(Math.max(0, room)))} can go on account.`
            : `Empty = the whole bill on account. Cash due now: ${formatPaisa(paisa(total - onAccount))}.`}
        </p>
      </div>
    );
  }
  return (
    <div
      className="space-y-2 rounded-xl border border-line bg-surface-muted p-3"
      data-testid="khata"
    >
      <label className="block text-[13px] font-semibold text-ink-muted" htmlFor="khata-search">
        Customer
      </label>
      <input
        id="khata-search"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Name or phone"
        className="h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm focus:outline-none"
      />
      <ul className="max-h-48 overflow-y-auto" aria-label="Customers">
        {(found.data?.items ?? []).map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => onBuyer(c)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface"
            >
              <span className="min-w-0 truncate font-medium" title={c.name}>
                {c.name}
              </span>
              <span className="shrink-0 text-xs text-ink-subtle tabular">
                {c.creditLimitPaisa === 0
                  ? 'no credit'
                  : `owes ${formatPaisa(paisa(c.balancePaisa))}`}
              </span>
            </button>
          </li>
        ))}
        {found.data && found.data.items.length === 0 && (
          <li className="px-2 py-1.5 text-xs text-ink-subtle">
            No customer found. Add customers in Customers.
          </li>
        )}
      </ul>
    </div>
  );
}
