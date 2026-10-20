import {
  ArrowLeft,
  Banknote,
  CreditCard,
  Lock,
  ReceiptText,
  ScanBarcode,
  Trash2,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { cashChange, formatPaisa, parseRupees, subtractPaisa } from '@pharmapro/domain';
import type { Paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Kbd } from '../../components/Kbd';
import { MoneyAmount } from '../../components/MoneyAmount';
import { PreviewBadge } from '../../components/PreviewBadge';
import { cx } from '../../lib/cx';
import { cartTotals, quickTenders } from './cart';
import type { CartState } from './cart';
import { CartLine } from './CartLine';

export type PanelMode = 'bill' | 'payment';

export function CartPanel({
  cart,
  mode,
  flashLineId,
  onModeChange,
  onSetQuantity,
  onRemove,
  onClear,
  onReturnFocus,
}: {
  cart: CartState;
  mode: PanelMode;
  flashLineId: string | null;
  onModeChange: (mode: PanelMode) => void;
  onSetQuantity: (lineId: string, quantity: number) => void;
  onRemove: (lineId: string) => void;
  onClear: () => void;
  onReturnFocus: () => void;
}) {
  const { subtotal, unitCount } = cartTotals(cart.lines);
  const empty = cart.lines.length === 0;
  const total = subtotal; // Discount/tax rules are deferred (D-10, D-02); none are applied.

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
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              icon={<Trash2 aria-hidden className="size-4" />}
              disabled={empty}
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
              onClick={() => onModeChange('bill')}
            >
              Back to bill <Kbd>Esc</Kbd>
            </Button>
            <PreviewBadge label="Payment preview" />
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
        <PaymentPreview total={total} lineCount={cart.lines.length} />
      )}
    </aside>
  );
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
        {empty
          ? 'Add items to review payment.'
          : 'Preview only — this bill will not be saved or printed.'}
      </p>
    </footer>
  );
}

function PaymentPreview({ total, lineCount }: { total: Paisa; lineCount: number }) {
  const [cashInput, setCashInput] = useState('');
  const cashRef = useRef<HTMLInputElement>(null);
  const reasonId = useId();
  const tendered = parseRupees(cashInput);
  const change = tendered === null ? null : cashChange(total, tendered);
  const invalid = cashInput.trim() !== '' && (tendered === null || tendered < 0);

  useEffect(() => {
    cashRef.current?.focus();
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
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
              invalid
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
              onChange={(e) => setCashInput(e.target.value)}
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
                onClick={() => setCashInput(formatPaisa(amount, { symbol: null }))}
                className="h-8 rounded-md border border-line-strong bg-surface px-2.5 text-[13px] font-medium text-ink-muted tabular hover:bg-surface-muted"
              >
                {i === 0 ? 'Exact' : formatPaisa(amount)}
              </button>
            ))}
          </div>
        </div>

        <div
          className={cx(
            'flex items-baseline justify-between rounded-lg px-4 py-3',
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
      </div>

      <footer className="shrink-0 border-t border-line bg-surface-muted px-4 pt-3 pb-4">
        <Button
          variant="primary"
          size="xl"
          className="w-full"
          disabled
          aria-describedby={reasonId}
          icon={<Lock aria-hidden className="size-5" />}
        >
          Complete sale
        </Button>
        <p
          id={reasonId}
          className="mt-2 flex items-start gap-1.5 text-xs leading-4 text-ink-subtle"
        >
          <ReceiptText aria-hidden className="mt-px size-3.5 shrink-0" />
          Saving sales and printing receipts are not built yet (milestone M2). This preview never
          records a sale.
        </p>
      </footer>
    </div>
  );
}
