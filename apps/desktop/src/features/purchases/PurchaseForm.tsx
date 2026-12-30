import type { Receipt } from '../products/Receiving';
import { ProductEditor } from '../products/ProductEditor';
import { useAuth } from '../../lib/auth';
import type { ProductDetail } from '@pharmapro/contracts';
import { ArrowLeft, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PurchaseDetail, Supplier } from '@pharmapro/contracts';
import { formatPaisa, multiplyPaisa, paisa, parseRupees, toBaseUnits } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  IntegerInput,
  MoneyInput,
  SelectField,
  TextField,
  inputClass,
  useFieldErrors,
} from '../../components/form';
import { EmptyState } from '../../components/EmptyState';
import { useToast } from '../../components/Toast';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { productTitle } from '../../lib/format';
import { newId } from '../../lib/ids';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { checkExpiry } from '../shared/expiry';
import { ProductPicker } from '../shared/ProductPicker';
import { SupplierEditor } from '../suppliers/SuppliersPage';
import { draftStore, newDraft } from './purchaseDraft';
import type { DraftLine, PurchaseDraft } from './purchaseDraft';

const COLS = 'grid-cols-[1.5rem_minmax(9rem,1fr)_7rem_4.5rem_6.5rem_6rem_6.5rem_6.5rem_2rem]';

export function PurchaseForm({
  onBack,
  onPosted,
}: {
  onBack: () => void;
  onPosted: (p: PurchaseDetail) => void;
}) {
  const toast = useToast();
  const { isAdmin } = useAuth();
  const [adding, setAdding] = useState<string | null>(null);
  const [pickerKey, refreshPicker] = useState(0);
  const posting = useRef(false);
  function addLine(product: ProductDetail, unitId: string | null, receipt?: Receipt) {
    if (!product.isActive || !product.units.length) {
      toast('warn', 'Product unavailable for receiving. Select an active product.');
      return;
    }
    const largest = [...product.units].sort((a, b) => b.baseUnitsPerUnit - a.baseUnitsPerUnit)[0]!;
    const line: DraftLine = {
      key: newId(),
      product,
      unitId: unitId ?? largest.id,
      quantity: '',
      batchNo: '',
      expiry: '',
      unitCost: '',
      ...receipt,
    };
    setDraft((d) => ({ ...d, lines: [...d.lines, line] }));
    errors.clear('lines');
    setFocusLine(line.key);
  }

  const [draft, setDraftState] = useState<PurchaseDraft>(() => draftStore.load());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<string | null>(null);
  const [supplierEditor, setSupplierEditor] = useState(0); // >0 = open; value remounts the editor
  const errors = useFieldErrors();
  const pickerRef = useRef<HTMLInputElement>(null);
  const suppliers = useIpcQuery('listSuppliers', { query: '', includeInactive: false });

  const setDraft = (update: (d: PurchaseDraft) => PurchaseDraft) =>
    setDraftState((d) => {
      const next = update(d);
      draftStore.save(next);
      return next;
    });
  const setLine = (key: string, patch: Partial<DraftLine>) =>
    setDraft((d) => ({
      ...d,
      lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }));

  useEffect(() => {
    pickerRef.current?.focus();
  }, []);

  const totals = draft.lines.reduce(
    (acc, l) => {
      const cost = parseRupees(l.unitCost);
      const qty = Number(l.quantity);
      if (cost !== null && Number.isInteger(qty) && qty > 0) acc.total += multiplyPaisa(cost, qty);
      return acc;
    },
    { total: 0 },
  );

  const build = () => {
    const clientErrors: Record<string, string> = {};
    const lines = draft.lines.map((l, i) => {
      const exp = checkExpiry(l.expiry);
      if (exp.state === 'empty') clientErrors[`lines.${i}.expiryDate`] = 'Enter the expiry';
      if (exp.state === 'invalid') clientErrors[`lines.${i}.expiryDate`] = exp.message;
      if (exp.state === 'expired')
        clientErrors[`lines.${i}.expiryDate`] = 'Already expired — cannot be received';
      const cost = l.unitCost.trim() === '' ? null : parseRupees(l.unitCost);
      if (cost === null || cost < 0) clientErrors[`lines.${i}.unitCostPaisa`] = 'Enter the cost';
      if (!l.quantity) clientErrors[`lines.${i}.quantity`] = 'Enter quantity';
      if (!l.batchNo.trim()) clientErrors[`lines.${i}.batchNo`] = 'Enter batch';
      return {
        productId: l.product.id,
        unitId: l.unitId,
        quantity: Number(l.quantity),
        batchNo: l.batchNo,
        expiryDate:
          exp.state === 'ok' || exp.state === 'soon' || exp.state === 'expired' ? exp.iso : '',
        unitCostPaisa: cost ?? 0,
      };
    });
    if (!draft.supplierId) clientErrors['supplierId'] = 'Choose a supplier';
    if (!draft.invoiceNo.trim()) clientErrors['supplierInvoiceNo'] = 'Enter the invoice number';
    if (!draft.lines.length) clientErrors['lines'] = 'Add at least one medicine';
    return {
      clientErrors,
      input: {
        requestId: draft.requestId,
        supplierId: draft.supplierId,
        supplierInvoiceNo: draft.invoiceNo,
        invoiceDate: draft.invoiceDate,
        notes: draft.notes,
        lines,
      },
    };
  };

  const review = () => {
    const { clientErrors } = build();
    errors.set(clientErrors);
    if (Object.keys(clientErrors).length) {
      setMessage('Please correct the highlighted fields.');
      return;
    }
    setMessage(null);
    setConfirm(true);
  };

  const post = async () => {
    if (posting.current) return;
    posting.current = true;
    setBusy(true);
    const r = await call('postPurchase', build().input);
    posting.current = false;
    setBusy(false);
    setConfirm(false);
    if (!r.ok) {
      errors.set(r.error.fieldErrors ?? {});
      setMessage(r.error.message);
      return;
    }
    draftStore.save(null);
    setDraftState(newDraft());
    errors.set({});
    toast(
      'ok',
      r.data.alreadyPosted
        ? 'This purchase had already been posted — nothing changed.'
        : `Posted invoice ${r.data.supplierInvoiceNo}: stock added`,
    );
    onPosted(r.data);
  };

  const supplierName = suppliers.data?.items.find((s) => s.id === draft.supplierId)?.name ?? '';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-6 py-3">
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft aria-hidden className="size-4" />}
          onClick={onBack}
        >
          Purchases
        </Button>
        <h1 className="text-lg font-semibold tracking-tight">New purchase</h1>
        <span className="text-xs text-ink-subtle">Unposted draft — kept while the app is open</span>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={!draft.lines.length && !draft.invoiceNo}
          onClick={() => {
            draftStore.save(null);
            setDraftState(newDraft());
            errors.set({});
          }}
        >
          Clear draft
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-4 px-4 py-4 xl:px-6">
          <section
            aria-label="Invoice"
            className="grid gap-3 rounded-2xl bg-surface shadow-md p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)]"
          >
            <div>
              <SelectField
                label="Supplier"
                required
                value={draft.supplierId}
                placeholder={suppliers.data?.items.length ? 'Choose supplier' : 'No suppliers yet'}
                onChange={(v) => {
                  setDraft((d) => ({ ...d, supplierId: v }));
                  errors.clear('supplierId');
                }}
                options={(suppliers.data?.items ?? []).map((s: Supplier) => ({
                  value: s.id,
                  label: s.name,
                }))}
                error={errors.get('supplierId')}
              />
              <button
                type="button"
                onClick={() => setSupplierEditor((n) => Math.abs(n) + 1)}
                className="mt-1 text-xs font-medium text-accent-700 hover:underline"
              >
                + New supplier
              </button>
            </div>
            <TextField
              label="Invoice no."
              required
              value={draft.invoiceNo}
              onChange={(v) => {
                setDraft((d) => ({ ...d, invoiceNo: v }));
                errors.clear('supplierInvoiceNo');
              }}
              error={errors.get('supplierInvoiceNo')}
            />
            <TextField
              label="Invoice date"
              type="date"
              required
              value={draft.invoiceDate}
              onChange={(v) => {
                setDraft((d) => ({ ...d, invoiceDate: v }));
                errors.clear('invoiceDate');
              }}
              error={errors.get('invoiceDate')}
            />
            <TextField
              label="Notes"
              value={draft.notes}
              onChange={(v) => setDraft((d) => ({ ...d, notes: v }))}
              placeholder="Optional"
              error={errors.get('notes')}
            />
          </section>

          <section aria-label="Items" className="rounded-2xl bg-surface shadow-md">
            <div className="flex items-center gap-3 border-b border-line p-3">
              <div className="min-w-0 flex-1">
                <ProductPicker
                  key={pickerKey}
                  inputRef={pickerRef}
                  label="Add medicine to this purchase"
                  placeholder="Scan a pack barcode or type a product name to add a line"
                  onPick={addLine}
                />
              </div>
              {isAdmin && (
                <Button
                  variant="primary"
                  icon={<Plus aria-hidden />}
                  onClick={() => setAdding(pickerRef.current?.value ?? '')}
                >
                  Add product
                </Button>
              )}
            </div>
            <div className="overflow-x-auto">
              <div className="min-w-[52rem]" role="table" aria-label="Purchase lines">
                <div
                  role="row"
                  className={cx(
                    'grid items-center gap-2 bg-surface-muted px-3 py-1.5 text-xs font-semibold tracking-wide text-ink-subtle uppercase',
                    COLS,
                  )}
                >
                  <span role="columnheader">#</span>
                  <span role="columnheader">Product</span>
                  <span role="columnheader">Unit</span>
                  <span role="columnheader" className="text-right">
                    Qty
                  </span>
                  <span role="columnheader">Batch</span>
                  <span role="columnheader">Expiry</span>
                  <span role="columnheader" className="text-right">
                    Unit cost
                  </span>
                  <span role="columnheader" className="text-right">
                    Line total
                  </span>
                  <span role="columnheader" className="sr-only">
                    Remove
                  </span>
                </div>
                {draft.lines.length === 0 ? (
                  <EmptyState icon={<Plus aria-hidden />} title="No lines yet" className="py-8">
                    Scan each product on the invoice (or type its name), then enter quantity, batch,
                    expiry and cost.
                  </EmptyState>
                ) : (
                  draft.lines.map((l, i) => (
                    <LineRow
                      key={l.key}
                      autoFocus={l.key === focusLine}
                      index={i}
                      line={l}
                      errors={errors.errors}
                      onChange={(patch) => setLine(l.key, patch)}
                      onRemove={() =>
                        setDraft((d) => ({ ...d, lines: d.lines.filter((x) => x.key !== l.key) }))
                      }
                      onDone={() => pickerRef.current?.focus()}
                    />
                  ))
                )}
              </div>
            </div>
            {errors.get('lines') && (
              <p role="alert" className="px-3 pb-2 text-xs font-medium text-danger-700">
                {errors.get('lines')}
              </p>
            )}
          </section>
        </div>
      </div>

      <footer className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line bg-surface px-6 py-3">
        <p className="text-sm text-ink-muted tabular">
          {draft.lines.length} {draft.lines.length === 1 ? 'line' : 'lines'}
        </p>
        {message && (
          <p
            role="alert"
            className="flex items-center gap-1.5 text-[13px] font-medium text-danger-700"
          >
            <TriangleAlert aria-hidden className="size-4" />
            {message}
          </p>
        )}
        <div className="ml-auto flex items-center gap-4">
          <p className="text-right">
            <span className="block text-xs text-ink-subtle">Invoice total</span>
            <span className="text-xl font-bold tabular">{formatPaisa(paisa(totals.total))}</span>
          </p>
          <Button variant="primary" size="lg" onClick={review} disabled={busy}>
            Review &amp; post
          </Button>
        </div>
      </footer>

      <ConfirmDialog
        open={confirm}
        title="Post this purchase?"
        confirmLabel="Post purchase"
        busy={busy}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void post()}
      >
        <p>
          Invoice <strong className="text-ink">{draft.invoiceNo}</strong> from{' '}
          <strong className="text-ink">{supplierName}</strong>: {draft.lines.length}{' '}
          {draft.lines.length === 1 ? 'line' : 'lines'}, total{' '}
          <strong className="text-ink tabular">{formatPaisa(paisa(totals.total))}</strong>.
        </p>
        <ul className="my-3 max-h-56 divide-y divide-line overflow-auto">
          {draft.lines.map((l) => {
            const u = l.product.units.find((x) => x.id === l.unitId);
            const cost = parseRupees(l.unitCost);
            return (
              <li key={l.key} className="flex justify-between gap-3 py-2">
                <span className="flex-1">{productTitle(l.product)}</span>
                <span>
                  {l.quantity} × {u?.label}
                </span>
                <strong>
                  {cost !== null && formatPaisa(multiplyPaisa(cost, Number(l.quantity)))}
                </strong>
              </li>
            );
          })}
        </ul>
        <p>
          Stock is added immediately. A posted purchase cannot be edited; mistakes are corrected
          with a stock adjustment.
        </p>
      </ConfirmDialog>
      {adding !== null && isAdmin && (
        <ProductEditor
          open
          product={null}
          readOnly={false}
          purchase={{ query: adding, invoice: draft.invoiceNo, lines: draft.lines.length }}
          onClose={() => {
            setAdding(null);
            requestAnimationFrame(() => pickerRef.current?.focus());
          }}
          onSaved={(item, _, unit, receipt) => {
            setAdding(null);
            refreshPicker((k) => k + 1);
            if (!item.isActive || !item.units.length) {
              toast('warn', 'Product saved. Enable it in Products before receiving.');
              return;
            }
            addLine(item, unit ?? item.defaultUnitId, receipt);
          }}
        />
      )}
      <SupplierEditor
        key={Math.abs(supplierEditor)}
        open={supplierEditor > 0}
        supplier={null}
        readOnly={false}
        onClose={() => setSupplierEditor((n) => -Math.abs(n))}
        onSaved={(s) => {
          setSupplierEditor((n) => -Math.abs(n));
          suppliers.reload();
          setDraft((d) => ({ ...d, supplierId: s.id }));
          toast('ok', `Added supplier ${s.name}`);
        }}
      />
    </div>
  );
}

function LineRow({
  autoFocus,
  index,
  line,
  errors,
  onChange,
  onRemove,
  onDone,
}: {
  autoFocus: boolean;
  index: number;
  line: DraftLine;
  errors: Record<string, string>;
  onChange: (patch: Partial<DraftLine>) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const err = (f: string) => errors[`lines.${index}.${f}`];
  const unit = line.product.units.find((u) => u.id === line.unitId) ?? line.product.units[0]!;
  const qty = Number(line.quantity);
  const cost = parseRupees(line.unitCost);
  const lineTotal =
    cost !== null && Number.isInteger(qty) && qty > 0 ? multiplyPaisa(cost, qty) : null;
  const exp = checkExpiry(line.expiry);
  const base =
    Number.isInteger(qty) && qty > 0
      ? toBaseUnits(qty, {
          code: unit.id,
          label: unit.label,
          baseUnitsPerUnit: unit.baseUnitsPerUnit,
        })
      : null;
  const rowErrors = ['productId', 'unitId', 'quantity', 'batchNo', 'expiryDate', 'unitCostPaisa']
    .map(err)
    .filter(Boolean);
  const name = productTitle(line.product);

  return (
    <div role="row" className="border-t border-line px-3 py-2">
      <div className={cx('grid items-start gap-2', COLS)}>
        <span role="cell" className="pt-2 text-xs text-ink-subtle tabular">
          {index + 1}
        </span>
        <span role="cell" className="min-w-0 pt-1">
          <p
            className="truncate text-sm font-semibold"
            title={`${name} ${line.product.dosageForm}`}
          >
            {name} <span className="font-normal text-ink-subtle">{line.product.dosageForm}</span>
          </p>
          <p className="truncate text-xs text-ink-subtle">
            {base !== null
              ? `= ${base.toLocaleString('en-US')} ${line.product.baseUnitPlural}`
              : (line.product.genericName ?? '')}
            {line.product.rack && ' · Rack ' + line.product.rack}
            {unit.isSellable &&
              unit.pricePaisa !== null &&
              ' · Sell ' + formatPaisa(paisa(unit.pricePaisa)) + '/' + unit.label}
          </p>
        </span>
        <span role="cell">
          <select
            aria-label={`Unit for ${name}`}
            value={line.unitId}
            onChange={(e) => onChange({ unitId: e.target.value })}
            className={inputClass(Boolean(err('unitId')))}
          >
            {line.product.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
                {u.baseUnitsPerUnit > 1 ? ` (${u.baseUnitsPerUnit})` : ''}
              </option>
            ))}
          </select>
        </span>
        <span role="cell">
          <IntegerInput
            autoFocus={autoFocus}
            aria-label={`Quantity of ${name}`}
            value={line.quantity}
            onChange={(v) => onChange({ quantity: v })}
            invalid={Boolean(err('quantity'))}
          />
        </span>
        <span role="cell">
          <input
            aria-label={`Batch number for ${name}`}
            value={line.batchNo}
            onChange={(e) => onChange({ batchNo: e.target.value.toUpperCase() })}
            aria-invalid={Boolean(err('batchNo')) || undefined}
            className={inputClass(Boolean(err('batchNo')), 'uppercase')}
            autoComplete="off"
            spellCheck={false}
          />
        </span>
        <span role="cell">
          <input
            aria-label={`Expiry for ${name} (MM/YYYY)`}
            value={line.expiry}
            placeholder="MM/YYYY"
            onChange={(e) => onChange({ expiry: e.target.value })}
            aria-invalid={
              Boolean(err('expiryDate')) ||
              exp.state === 'invalid' ||
              exp.state === 'expired' ||
              undefined
            }
            className={inputClass(Boolean(err('expiryDate')) || exp.state === 'expired', 'tabular')}
            autoComplete="off"
          />
          <p
            className={cx(
              'mt-0.5 text-[11px] leading-3',
              exp.state === 'soon'
                ? 'text-warn-700'
                : exp.state === 'expired' || exp.state === 'invalid'
                  ? 'text-danger-700'
                  : 'text-ink-subtle',
            )}
          >
            {exp.state === 'ok' && exp.label}
            {exp.state === 'soon' && `${exp.label} · expires soon`}
            {exp.state === 'expired' && 'Expired'}
            {exp.state === 'invalid' && 'MM/YYYY'}
          </p>
        </span>
        <span role="cell">
          <MoneyInput
            aria-label={`Cost per ${unit.label} for ${name}`}
            value={line.unitCost}
            onChange={(v) => onChange({ unitCost: v })}
            invalid={Boolean(err('unitCostPaisa'))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onDone();
              }
            }}
          />
        </span>
        <span role="cell" className="pt-2 text-right text-sm font-semibold tabular">
          {lineTotal === null ? (
            <span className="text-ink-disabled">—</span>
          ) : (
            formatPaisa(lineTotal)
          )}
        </span>
        <span role="cell" className="pt-1">
          <button
            type="button"
            aria-label={`Remove ${name}`}
            onClick={onRemove}
            className="rounded p-1.5 text-ink-subtle hover:bg-surface-sunken hover:text-danger-700"
          >
            <Trash2 aria-hidden className="size-4" />
          </button>
        </span>
      </div>
      {rowErrors.length > 0 && (
        <p role="alert" className="mt-1 pl-9 text-xs font-medium text-danger-700">
          {rowErrors.join(' · ')}
        </p>
      )}
    </div>
  );
}
