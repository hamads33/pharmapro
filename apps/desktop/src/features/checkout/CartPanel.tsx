import {
  ArrowLeft,
  Banknote,
  CircleAlert,
  CircleCheck,
  Clock3,
  CloudOff,
  CreditCard,
  Printer,
  RefreshCw,
  ScanBarcode,
  Trash2,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { IpcError, SaleDetail } from '@pharmapro/contracts';
import { cashChange, formatPaisa, paisa, parseRupees, subtractPaisa } from '@pharmapro/domain';
import type { Paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { EmptyState } from '../../components/EmptyState';
import { Kbd } from '../../components/Kbd';
import { MoneyAmount } from '../../components/MoneyAmount';
import { cx } from '../../lib/cx';
import { formatDateTime } from '../../lib/format';
import { cartTotals, productTitle, quickTenders } from './cart';
import type { CartState } from './cart';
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
  onComplete: (tenderedPaisa: Paisa) => Promise<CompleteOutcome>;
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
      className="flex h-full min-h-0 w-[clamp(22rem,36%,32rem)] shrink-0 flex-col border-l border-line bg-surface @container"
    >
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
        {mode === 'bill' ? (
          <>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-ink">Current bill</h2>
              <p className="text-xs text-ink-subtle tabular" aria-live="polite">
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
              <EmptyState
                icon={<ScanBarcode aria-hidden />}
                title="Scan items to start a bill"
                className="h-full"
              >
                Scan a barcode or search by medicine name. Items appear here with unit, quantity and
                price.
                <span className="mt-3 flex items-center justify-center gap-1.5 text-xs">
                  <Kbd>F2</Kbd> focus search
                </span>
              </EmptyState>
            ) : (
              <ul aria-label="Bill lines">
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
              </ul>
            )}
          </div>
          <BillTotals
            subtotal={subtotal}
            total={total}
            unitCount={unitCount}
            empty={empty}
            onPay={() => onModeChange('payment')}
          />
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
    </aside>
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
    <footer className="shrink-0 border-t border-line bg-surface-muted px-4 pt-3 pb-4">
      <dl className="space-y-1 text-[13px]">
        <div className="flex items-center justify-between">
          <dt className="text-ink-muted">
            Subtotal{unitCount > 0 && <span className="text-ink-subtle"> · {unitCount} units</span>}
          </dt>
          <dd>
            <MoneyAmount value={subtotal} className="font-medium text-ink" />
          </dd>
        </div>
        <div className="flex items-center justify-between">
          <dt className="text-ink-muted">Discount / tax</dt>
          <dd className="text-ink-subtle">Not configured</dd>
        </div>
      </dl>
      <div className="mt-2 flex items-baseline justify-between border-t border-line pt-2">
        <span className="text-[15px] font-semibold text-ink">Total</span>
        <MoneyAmount
          value={total}
          className="text-[28px] leading-9 font-bold tracking-tight text-ink"
          symbolClassName="text-base text-ink-muted"
        />
      </div>
      <Button
        variant="primary"
        size="xl"
        className="mt-3 w-full"
        disabled={empty}
        onClick={onPay}
        icon={<Banknote aria-hidden className="size-5" />}
        trailing={<Kbd tone={empty ? 'default' : 'onAccent'}>F4</Kbd>}
      >
        Review payment
      </Button>
      <p className="mt-2 text-center text-xs text-ink-subtle">
        {empty ? 'Add items to review payment.' : 'Cash only · prices are checked again on saving.'}
      </p>
    </footer>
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
  onComplete: (tenderedPaisa: Paisa) => Promise<CompleteOutcome>;
  onRefreshPrices: () => void;
  onBackToBill: () => void;
}) {
  const [cashInput, setCashInput] = useState('');
  const cashRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const reasonId = useId();
  const tendered = parseRupees(cashInput);
  const change = tendered === null ? null : cashChange(total, tendered);
  const invalid = cashInput.trim() !== '' && (tendered === null || tendered < 0);
  const canComplete = !completing && !salesBlocked && change !== null && !invalid;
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
    void onComplete(tendered).then((r) => {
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
            className="rounded-lg border border-danger-200 bg-danger-50 px-3.5 py-3 text-[13px] text-danger-700"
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
              aria-pressed="true"
              className="flex h-11 items-center justify-center gap-2 rounded-lg border-2 border-accent-600 bg-accent-50 text-sm font-semibold text-accent-800"
            >
              <Banknote aria-hidden className="size-4" /> Cash
            </button>
            <button
              type="button"
              disabled
              title="Card, wallet and credit are pending decision D-08"
              className="flex h-11 flex-col items-center justify-center rounded-lg border border-line bg-surface-muted text-ink-disabled"
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <CreditCard aria-hidden className="size-4" /> Card / wallet
              </span>
              <span className="text-[11px] leading-none">Not decided (D-08)</span>
            </button>
          </div>
        </fieldset>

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
            {quickTenders(total).map((amount, i) => (
              <button
                key={amount}
                type="button"
                disabled={completing}
                onClick={() => {
                  setCashInput(formatPaisa(amount, { symbol: null }));
                  cashRef.current?.focus();
                }}
                className="h-8 rounded-md border border-line-strong bg-surface px-2.5 text-[13px] font-medium text-ink-muted tabular hover:bg-surface-muted"
              >
                {i === 0 ? 'Exact' : formatPaisa(amount)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <footer className="shrink-0 border-t border-line bg-surface-muted px-4 pt-3 pb-4">
        <div
          className={cx(
            'mb-3 flex items-baseline justify-between rounded-lg px-4 py-2.5',
            change !== null
              ? 'bg-ok-50'
              : tendered !== null && !invalid
                ? 'bg-warn-50'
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
              Saved on this computer. No receipt printer is set up yet — the receipt is kept to
              print later.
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
      className="flex h-full min-h-0 w-[clamp(22rem,36%,32rem)] shrink-0 flex-col border-l border-line bg-surface"
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4">
        <CircleCheck aria-hidden className="size-5 text-ok-600" />
        <h2 className="text-[15px] font-semibold text-ink">Sale saved</h2>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
        <div className="rounded-lg border border-ok-200 bg-ok-50 px-4 py-3">
          <p className="text-xs font-medium tracking-wide text-ok-700 uppercase">Receipt number</p>
          <p className="text-[26px] leading-9 font-bold tracking-tight text-ink tabular">
            {sale.receiptNo}
          </p>
          <p className="text-xs text-ink-subtle">
            {formatDateTime(sale.completedAt)} · {sale.cashierName} · {sale.lines.length}{' '}
            {sale.lines.length === 1 ? 'line' : 'lines'}
          </p>
        </div>
        <dl className="space-y-1.5 text-[14px]">
          <Row label="Total" value={sale.totalPaisa} strong />
          <Row label="Cash received" value={sale.tenderedPaisa} />
        </dl>
        <div className="flex items-baseline justify-between rounded-lg bg-surface-muted px-4 py-3">
          <span className="text-[15px] font-semibold text-ink">Change to give</span>
          <MoneyAmount
            value={paisa(sale.changePaisa)}
            className="text-[28px] leading-9 font-bold text-ink"
            symbolClassName="text-base text-ink-muted"
          />
        </div>
        <div className="space-y-2">
          <Chip tone="warn" icon={<Printer aria-hidden className="size-3.5" />}>
            Receipt not printed — no printer set up
          </Chip>
          <p className="text-xs text-ink-subtle">
            The receipt is saved as a pending print job and can be printed once a printer is set up.
            Give the customer the receipt number if they ask.
          </p>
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
      <footer className="shrink-0 border-t border-line bg-surface-muted px-4 pt-3 pb-4">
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
