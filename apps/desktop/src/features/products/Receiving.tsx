import { formatPaisa, parseRupees, paisa } from '@pharmapro/domain';
import { TextField, inputClass } from '../../components/form';
import type { ProductForm } from './productForm';
import { checkExpiry } from '../shared/expiry';
export const blankReceipt = { quantity: '', unitId: '', batchNo: '', expiry: '', unitCost: '' };
export type Receipt = typeof blankReceipt;
export function receiving(f: ProductForm, r: Receipt) {
  const unit = r.unitId ? f.units.find((u) => u.id === r.unitId) : f.units[0];
  const q = Number(r.quantity),
    cost = r.unitCost.trim() ? parseRupees(r.unitCost) : null;
  const exp = checkExpiry(r.expiry);
  const base = Number(unit?.factor) * q;
  const total = cost === null ? null : cost * q;
  const err = !unit
    ? 'Select the received unit.'
    : !/^\d+$/.test(r.quantity) || q < 1 || q > 1000000
      ? 'Enter a positive whole quantity.'
      : !Number.isSafeInteger(base) || base < 1
        ? 'Check the pack conversion.'
        : cost === null || cost < 0 || !Number.isSafeInteger(total)
          ? 'Enter a buying price for the received unit.'
          : !r.batchNo.trim()
            ? 'Enter the batch number.'
            : exp.state === 'expired'
              ? 'Expired stock must be recorded separately in Inventory.'
              : !('iso' in exp)
                ? 'Enter expiry as MM/YYYY.'
                : '';
  return { unit, q, cost, base, total, err, iso: 'iso' in exp ? exp.iso : '' };
}
export function Receiving({
  f,
  r,
  update,
  purchase,
  prices,
}: {
  f: ProductForm;
  r: Receipt;
  update: (r: Receipt) => void;
  purchase: boolean;
  prices?: React.ReactNode;
}) {
  const { base, total, unit } = receiving(f, r);
  function patch(p: Partial<Receipt>) {
    update({ ...r, ...p });
  }
  const active = !!(r.quantity || r.unitCost || r.batchNo || r.expiry);
  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">Stock &amp; prices</h3>
        <span className="text-xs text-ink-subtle">
          {purchase
            ? 'Stock changes only when you post the purchase.'
            : 'Already owned? Leave quantity blank to save only the product.'}
        </span>
      </div>
      <div className={prices ? 'grid grid-cols-4 gap-3' : 'grid grid-cols-3 gap-3'}>
        <TextField
          label={purchase ? 'Quantity received' : 'Quantity on hand now'}
          placeholder="Optional"
          inputMode="numeric"
          value={r.quantity}
          onChange={(quantity) => patch({ quantity })}
        />
        <label className="text-[13px] font-medium text-ink-muted">
          Received as
          <select
            aria-label="Received as"
            className={inputClass(false, 'mt-1')}
            value={unit?.id ?? ''}
            onChange={(e) => patch({ unitId: e.target.value })}
          >
            {!unit && <option value="">Choose unit</option>}
            {f.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
        </label>
        <TextField
          label={'Buying price per ' + (unit?.label || 'unit') + ' (Rs)'}
          placeholder="Rs"
          inputMode="decimal"
          value={r.unitCost}
          onChange={(unitCost) => patch({ unitCost })}
        />
        {prices}
        {active && (
          <>
            <TextField
              label="Batch number"
              value={r.batchNo}
              maxLength={40}
              onChange={(batchNo) => patch({ batchNo: batchNo.toUpperCase() })}
            />
            <TextField
              label="Expiry"
              placeholder="MM/YYYY"
              value={r.expiry}
              onChange={(expiry) => patch({ expiry })}
            />
            <div className="self-end rounded-lg bg-surface-muted px-3 py-2 text-sm">
              <strong>
                {Number.isSafeInteger(base) && base > 0
                  ? base + ' ' + f.baseUnitPlural
                  : 'Check quantity'}
              </strong>
              <div className="text-xs text-ink-subtle">
                Total cost ·{' '}
                {total !== null && Number.isSafeInteger(total) && total >= 0 && base > 0
                  ? formatPaisa(paisa(total))
                  : '—'}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
