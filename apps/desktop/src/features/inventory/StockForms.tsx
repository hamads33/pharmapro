import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import type { AdjustmentReason, BatchStockRow, ProductDetail } from '@pharmapro/contracts';
import { formatExpiry, parseRupees, toBaseUnits } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import {
  Checkbox,
  Field,
  IntegerInput,
  MoneyInput,
  SelectField,
  TextAreaField,
  TextField,
  inputClass,
  useFieldErrors,
} from '../../components/form';
import { Segmented } from '../../components/ListTable';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { call } from '../../lib/bridge';
import { formatBase, formatStock, productTitle } from '../../lib/format';
import { newId } from '../../lib/ids';
import { checkExpiry } from '../shared/expiry';
import { ProductPicker } from '../shared/ProductPicker';

/** Opening / initial stock count (INV-01). Each saved entry is a separate immutable record. */
export function OpeningStockSheet({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [unitId, setUnitId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('Opening stock count');
  const [ackExpired, setAckExpired] = useState(false);
  const [requestId, setRequestId] = useState(newId);
  const [busy, setBusy] = useState(false);
  const errors = useFieldErrors();

  const reset = (keepNote = true) => {
    setProduct(null);
    setQuantity('');
    setBatchNo('');
    setExpiry('');
    setCost('');
    setAckExpired(false);
    if (!keepNote) setNote('Opening stock count');
    setRequestId(newId());
    errors.set({});
  };

  const exp = checkExpiry(expiry);
  const unit = product?.units.find((u) => u.id === unitId);
  const qty = Number(quantity);
  const base =
    unit && Number.isInteger(qty) && qty > 0
      ? toBaseUnits(qty, {
          code: unit.id,
          label: unit.label,
          baseUnitsPerUnit: unit.baseUnitsPerUnit,
        })
      : null;

  const save = async (another: boolean) => {
    if (!product) return errors.set({ productId: 'Choose a medicine' });
    const clientErrors: Record<string, string> = {};
    if (exp.state === 'empty') clientErrors['expiryDate'] = 'Enter the expiry (MM/YYYY)';
    if (exp.state === 'invalid') clientErrors['expiryDate'] = exp.message;
    const costPaisa = cost.trim() === '' ? null : parseRupees(cost);
    if (cost.trim() !== '' && (costPaisa === null || costPaisa < 0))
      clientErrors['unitCostPaisa'] = 'Enter a cost like 45 or 45.50';
    if (Object.keys(clientErrors).length) return errors.set(clientErrors);
    setBusy(true);
    const r = await call('recordOpeningStock', {
      requestId,
      productId: product.id,
      unitId,
      quantity: qty,
      batchNo,
      expiryDate: exp.state === 'empty' || exp.state === 'invalid' ? '' : exp.iso,
      unitCostPaisa: costPaisa,
      sourceNote: note,
      acknowledgeExpired: ackExpired,
    });
    setBusy(false);
    if (!r.ok) return errors.set(r.error.fieldErrors ?? { productId: r.error.message });
    toast(
      'ok',
      `Recorded ${quantity} ${unit?.label ?? ''} of ${productTitle(product)} (batch ${batchNo.toUpperCase()})`,
    );
    onSaved();
    if (another) {
      reset();
      requestAnimationFrame(() => document.getElementById('opening-picker')?.focus());
    } else onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      variant="sheet"
      width="max-w-xl"
      title="Record opening stock"
      description="Enter stock already on the shelves, one batch at a time. Each entry is recorded with your name and cannot be edited; corrections are adjustments."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Close
          </Button>
          <Button variant="secondary" onClick={() => void save(true)} disabled={busy || !product}>
            Save &amp; next batch
          </Button>
          <Button variant="primary" onClick={() => void save(false)} disabled={busy || !product}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {product ? (
          <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-surface-muted px-3 py-2">
            <div className="min-w-0">
              <p className="truncate font-semibold">
                {productTitle(product)}{' '}
                <span className="font-normal text-ink-subtle">{product.dosageForm}</span>
              </p>
              <p className="truncate text-xs text-ink-subtle">{product.genericName ?? '—'}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setProduct(null)}>
              Change
            </Button>
          </div>
        ) : (
          <div>
            <ProductPicker
              autoFocus
              id="opening-picker"
              label="Medicine"
              onPick={(p, barcodeUnit) => {
                setProduct(p);
                setUnitId(barcodeUnit ?? p.defaultUnitId);
                errors.clear('productId');
                requestAnimationFrame(() =>
                  document.querySelector<HTMLInputElement>('[data-opening-qty]')?.focus(),
                );
              }}
            />
            {errors.get('productId') && (
              <p role="alert" className="mt-1 text-xs font-medium text-danger-700">
                {errors.get('productId')}
              </p>
            )}
          </div>
        )}
        <fieldset disabled={!product || busy} className="grid grid-cols-2 gap-3">
          <Field
            label="Quantity"
            required
            error={errors.get('quantity')}
            hint={
              base !== null && product ? `= ${formatBase(base, product.baseUnitPlural)}` : undefined
            }
          >
            {({ id, describedBy, invalid }) => (
              <div className="flex gap-2">
                <IntegerInput
                  id={id}
                  data-opening-qty
                  aria-describedby={describedBy}
                  value={quantity}
                  onChange={setQuantity}
                  invalid={invalid}
                  className="w-24"
                />
                <select
                  aria-label="Unit"
                  value={unitId}
                  onChange={(e) => setUnitId(e.target.value)}
                  className={inputClass(Boolean(errors.get('unitId')))}
                >
                  {(product?.units ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                      {u.baseUnitsPerUnit > 1 ? ` (${u.baseUnitsPerUnit})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </Field>
          <TextField
            label="Batch number"
            required
            value={batchNo}
            onChange={(v) => setBatchNo(v.toUpperCase())}
            error={errors.get('batchNo')}
            className="uppercase"
          />
          <TextField
            label="Expiry"
            required
            value={expiry}
            onChange={(v) => {
              setExpiry(v);
              errors.clear('expiryDate');
            }}
            placeholder="MM/YYYY"
            error={errors.get('expiryDate') ?? (exp.state === 'invalid' ? exp.message : undefined)}
            hint={
              exp.state === 'ok'
                ? formatExpiry(exp.iso)
                : exp.state === 'soon'
                  ? `${exp.label} — expires within 90 days`
                  : exp.state === 'expired'
                    ? `${exp.label} — already expired`
                    : 'As printed on the pack'
            }
          />
          <Field label="Cost per unit" error={errors.get('unitCostPaisa')} hint="Optional">
            {({ id, describedBy, invalid }) => (
              <MoneyInput
                id={id}
                aria-describedby={describedBy}
                value={cost}
                onChange={setCost}
                invalid={invalid}
              />
            )}
          </Field>
          <TextField
            label="Source of this count"
            required
            value={note}
            onChange={setNote}
            error={errors.get('sourceNote')}
            fieldClassName="col-span-2"
            hint="Required for the audit trail, e.g. “Shelf count 21 Oct”."
          />
          {exp.state === 'expired' && (
            <div className="col-span-2 space-y-2">
              <Notice tone="warning">
                This batch is expired. It can be counted so stock reconciles, but it will never be
                sellable.
              </Notice>
              <Checkbox
                label="Record expired stock"
                checked={ackExpired}
                onChange={setAckExpired}
              />
            </div>
          )}
        </fieldset>
      </div>
    </Dialog>
  );
}

const REASONS: Array<{
  value: AdjustmentReason;
  label: string;
  direction: 'increase' | 'decrease' | 'both';
}> = [
  { value: 'count_correction', label: 'Count correction', direction: 'both' },
  { value: 'damaged', label: 'Damaged', direction: 'decrease' },
  { value: 'expired_disposal', label: 'Expired — disposed', direction: 'decrease' },
  { value: 'lost', label: 'Lost / missing', direction: 'decrease' },
  { value: 'found', label: 'Found', direction: 'increase' },
  { value: 'other', label: 'Other', direction: 'both' },
];

/** Audited correction of one batch (INV-08). Shows the before → after balance before saving. */
export function AdjustmentDialog({
  batch,
  onClose,
  onSaved,
}: {
  batch: BatchStockRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  // Remounted per batch (`key`), so state starts from this batch.
  const [direction, setDirection] = useState<'decrease' | 'increase'>('decrease');
  const [unitId, setUnitId] = useState(
    () => batch?.units.find((u) => u.baseUnitsPerUnit === 1)?.id ?? batch?.units[0]?.id ?? '',
  );
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState<AdjustmentReason>(
    batch?.status === 'expired' ? 'expired_disposal' : 'count_correction',
  );
  const [note, setNote] = useState('');
  const [requestId] = useState(newId);
  const [busy, setBusy] = useState(false);
  const errors = useFieldErrors();

  if (!batch)
    return (
      <Dialog open={false} onClose={onClose} title="Adjust stock">
        {null}
      </Dialog>
    );
  const unit = batch.units.find((u) => u.id === unitId);
  const qty = Number(quantity);
  const delta =
    unit && Number.isInteger(qty) && qty > 0
      ? qty * unit.baseUnitsPerUnit * (direction === 'decrease' ? -1 : 1)
      : 0;
  const after = batch.quantityBase + delta;
  const reasons = REASONS.filter((r) => r.direction === 'both' || r.direction === direction);

  const save = async () => {
    setBusy(true);
    const r = await call('postAdjustment', {
      requestId,
      batchId: batch.batchId,
      direction,
      unitId,
      quantity: qty,
      reasonCode: reason,
      note,
    });
    setBusy(false);
    if (!r.ok) return errors.set(r.error.fieldErrors ?? { note: r.error.message });
    toast(
      'ok',
      `Adjusted batch ${batch.batchNo}: now ${formatBase(r.data.balanceAfterBase, batch.baseUnitPlural)}`,
    );
    onSaved();
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Adjust stock"
      width="max-w-lg"
      description={`${batch.productName} · batch ${batch.batchNo} · exp ${formatExpiry(batch.expiryDate)}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className={direction === 'decrease' ? 'bg-danger-600 hover:bg-danger-700' : undefined}
            onClick={() => void save()}
            disabled={busy || delta === 0 || after < 0}
          >
            {busy ? 'Saving…' : direction === 'decrease' ? 'Remove stock' : 'Add stock'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Segmented
          label="Direction"
          value={direction}
          onChange={(d) => {
            setDirection(d);
            if (
              !REASONS.find(
                (r) => r.value === reason && (r.direction === 'both' || r.direction === d),
              )
            )
              setReason('count_correction');
          }}
          options={[
            { value: 'decrease', label: 'Remove stock' },
            { value: 'increase', label: 'Add stock' },
          ]}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Quantity"
            required
            error={errors.get('quantity') ?? errors.get('direction')}
          >
            {({ describedBy, invalid }) => (
              <div className="flex gap-2">
                <IntegerInput
                  aria-label="Quantity"
                  aria-describedby={describedBy}
                  value={quantity}
                  onChange={setQuantity}
                  invalid={invalid}
                  className="w-20"
                  autoFocus
                />
                <select
                  aria-label="Unit"
                  value={unitId}
                  onChange={(e) => setUnitId(e.target.value)}
                  className={inputClass(false)}
                >
                  {batch.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                      {u.baseUnitsPerUnit > 1 ? ` (${u.baseUnitsPerUnit})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </Field>
          <SelectField
            label="Reason"
            required
            value={reason}
            onChange={(v) => setReason(v as AdjustmentReason)}
            options={reasons.map((r) => ({ value: r.value, label: r.label }))}
            error={errors.get('reasonCode')}
          />
        </div>
        <TextAreaField
          label="Explanation"
          required
          value={note}
          onChange={setNote}
          error={errors.get('note')}
          hint="Recorded with your name in the stock history and activity log."
        />
        <div
          className="flex items-center justify-between rounded-lg bg-surface-muted px-4 py-3 text-sm"
          aria-live="polite"
        >
          <span className="text-ink-muted">Batch balance</span>
          <span className="flex items-center gap-2 font-semibold tabular">
            {formatBase(batch.quantityBase, batch.baseUnitPlural)}
            {delta !== 0 && (
              <>
                {delta < 0 ? (
                  <ArrowDown aria-hidden className="size-4 text-danger-600" />
                ) : (
                  <ArrowUp aria-hidden className="size-4 text-ok-600" />
                )}
                <span className={after < 0 ? 'text-danger-700' : undefined}>
                  {after < 0 ? 'Not enough stock' : formatBase(after, batch.baseUnitPlural)}
                </span>
              </>
            )}
          </span>
        </div>
        <p className="text-xs text-ink-subtle">
          On hand now: {formatStock(batch.quantityBase, batch.units, batch.baseUnitPlural)}.
          Adjustments cannot be edited or deleted afterwards.
        </p>
      </div>
    </Dialog>
  );
}
