import { PackArt } from './PackArt';
import { CalendarClock, CircleSlash, PackageX, TriangleAlert } from 'lucide-react';
import { ProductName } from '../../components/ProductName';
import { cx } from '../../lib/cx';
import type { Availability, CheckoutProduct } from '@pharmapro/contracts';
import { formatExpiry, formatPaisa, paisa } from '@pharmapro/domain';
import { findUnit, isSellable } from './cart';

const availabilityStyle: Record<
  Availability,
  { label: string; className: string; icon?: typeof TriangleAlert }
> = {
  in_stock: { label: 'In stock', className: 'text-ok-700' },
  low_stock: { label: 'Low stock', className: 'text-warn-700', icon: TriangleAlert },
  near_expiry: { label: 'Near expiry', className: 'text-warn-700', icon: CalendarClock },
  out_of_stock: { label: 'Out of stock', className: 'text-danger-700', icon: PackageX },
  expired_only: { label: 'Expired — blocked', className: 'text-danger-700', icon: CircleSlash },
};

export function AvailabilityLabel({ medicine }: { medicine: CheckoutProduct }) {
  const style = availabilityStyle[medicine.availability];
  const Icon = style.icon;
  return (
    <span className={cx('inline-flex items-center gap-1 text-[13px] font-medium', style.className)}>
      {Icon ? (
        <Icon aria-hidden className="size-3.5" />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-ok-600" />
      )}
      {style.label}
    </span>
  );
}

export function SearchResultRow({
  medicine,
  remaining,
  optionId,
  highlighted,
  selectedUnitId,
  onHover,
  onAdd,
  onSelectUnit,
}: {
  medicine: CheckoutProduct;
  remaining: number;
  optionId: string;
  highlighted: boolean;
  selectedUnitId: string;
  onHover: () => void;
  onAdd: () => void;
  onSelectUnit: (unitId: string) => void;
}) {
  const sellable = isSellable(medicine);
  const unit = findUnit(medicine, selectedUnitId);

  const count = Math.floor(remaining / unit.baseUnitsPerUnit);
  return (
    <li
      id={optionId}
      role="option"
      aria-selected={highlighted}
      aria-disabled={!sellable}
      onMouseMove={onHover}
      onClick={onAdd}
      className={cx(
        'mx-3 cursor-pointer border-b border-line px-3 py-3',
        highlighted
          ? 'rounded-xl bg-surface-sunken ring-1 ring-inset ring-ink'
          : 'hover:bg-surface-muted',
      )}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_12%_13%_14%_17%] items-center gap-1 text-sm font-medium [overflow-wrap:anywhere]">
        <div className="flex items-center gap-2">
          <PackArt product={medicine} className="hidden size-14 shrink-0 @2xl:block" />
          <div>
            <ProductName
              raw={[medicine.brandName, medicine.strength].filter(Boolean).join(' ')}
              className="text-base font-semibold"
            />
            <p className="text-sm font-normal text-ink-subtle">
              {[medicine.genericName, medicine.dosageForm].filter(Boolean).join(' · ')}
            </p>
            {medicine.availability !== 'in_stock' && <AvailabilityLabel medicine={medicine} />}
          </div>
        </div>
        <span>{medicine.rack || '—'}</span>
        <span className="tabular">{count.toLocaleString('en-US')}</span>
        <span>{unit.label}</span>
        <span className="text-right tabular">{formatPaisa(paisa(unit.pricePaisa))}</span>
      </div>
      {highlighted && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={`Selling unit for ${medicine.brandName}`}
            className="flex flex-1 flex-wrap gap-2"
          >
            {medicine.units.map((u) => (
              <button
                key={u.id}
                type="button"
                tabIndex={-1}
                aria-pressed={u.id === unit.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectUnit(u.id);
                }}
                className={cx(
                  'rounded-lg border border-line px-3 py-2 text-sm font-medium',
                  u.id === unit.id ? 'bg-night text-on-night' : 'bg-surface text-ink',
                )}
              >
                {u.label}
                {u.baseUnitsPerUnit > 1 && ` of ${u.baseUnitsPerUnit}`} ·{' '}
                {formatPaisa(paisa(u.pricePaisa))}
              </button>
            ))}
          </div>
          {sellable && count > 0 && (
            <span className="text-sm font-semibold">Add 1 {unit.label.toLowerCase()} →</span>
          )}
          <span className="w-full text-xs text-ink-subtle">
            {sellable
              ? `${remaining} ${medicine.baseUnitPlural}${medicine.nearestEligibleExpiry ? ' · exp ' + formatExpiry(medicine.nearestEligibleExpiry) : ''}`
              : medicine.availability === 'expired_only'
                ? 'Only expired batches'
                : 'No eligible batches'}
          </span>
        </div>
      )}
    </li>
  );
}
