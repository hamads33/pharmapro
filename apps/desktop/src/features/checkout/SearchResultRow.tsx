import { CalendarClock, CircleSlash, PackageX, TriangleAlert } from 'lucide-react';
import { formatPaisa } from '@pharmapro/domain';
import { cx } from '../../lib/cx';
import { findUnit, isSellable } from './previewCatalog';
import type { Availability, PreviewMedicine } from './previewCatalog';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatExpiry(isoMonth: string): string {
  const [y, m] = isoMonth.split('-');
  return `${MONTHS[Number(m) - 1] ?? '?'} ${y}`;
}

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

export function AvailabilityLabel({ medicine }: { medicine: PreviewMedicine }) {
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
  optionId,
  highlighted,
  selectedUnitCode,
  onHover,
  onAdd,
  onSelectUnit,
}: {
  medicine: PreviewMedicine;
  optionId: string;
  highlighted: boolean;
  selectedUnitCode: string;
  onHover: () => void;
  onAdd: () => void;
  onSelectUnit: (code: string) => void;
}) {
  const sellable = isSellable(medicine);
  const unit = findUnit(medicine, selectedUnitCode);
  const stockDetail = sellable
    ? `${medicine.eligibleBaseQuantity.toLocaleString('en-US')} ${medicine.baseUnitPlural}${
        medicine.nearestExpiry ? ` · exp ${formatExpiry(medicine.nearestExpiry)}` : ''
      }`
    : medicine.availability === 'expired_only'
      ? 'Only expired batches'
      : 'No eligible batches';

  return (
    <li
      id={optionId}
      role="option"
      aria-selected={highlighted}
      aria-disabled={!sellable}
      onMouseMove={onHover}
      onClick={onAdd}
      className={cx(
        'group relative grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-line px-4 py-2.5 last:border-b-0 @2xl:grid-cols-[minmax(0,1fr)_12.5rem_auto]',
        highlighted ? 'bg-accent-50' : 'hover:bg-surface-muted',
      )}
    >
      {highlighted && (
        <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-accent-600" />
      )}
      <div className="min-w-0">
        <p
          className={cx(
            'truncate text-[15px] leading-6',
            sellable ? 'text-ink' : 'text-ink-subtle',
          )}
        >
          <span className="font-semibold">{medicine.brand}</span>{' '}
          <span className="font-semibold">{medicine.strength}</span>
          <span className="text-ink-subtle"> · {medicine.dosageForm}</span>
        </p>
        <p className="flex min-w-0 items-center gap-2 text-[13px] leading-5 text-ink-subtle">
          <span className="truncate">{medicine.generic ?? 'Generic not recorded'}</span>
          <span className="shrink-0 @2xl:hidden">
            <AvailabilityLabel medicine={medicine} />
          </span>
        </p>
      </div>

      <div className="hidden min-w-0 @2xl:block">
        <AvailabilityLabel medicine={medicine} />
        <p className="truncate text-xs text-ink-subtle tabular">{stockDetail}</p>
      </div>

      <div className="flex flex-col items-end gap-1">
        <div
          role="group"
          aria-label={`Selling unit for ${medicine.brand}`}
          className="flex rounded-md bg-surface-sunken p-0.5"
          onClick={(e) => e.stopPropagation()}
        >
          {medicine.units.map((u) => (
            <button
              key={u.code}
              type="button"
              tabIndex={-1}
              aria-pressed={u.code === unit.code}
              onClick={() => onSelectUnit(u.code)}
              title={
                u.baseUnitsPerUnit > 1
                  ? `${u.label} = ${u.baseUnitsPerUnit} ${medicine.baseUnitPlural}`
                  : u.label
              }
              className={cx(
                'h-6 rounded px-2 text-xs font-medium transition-colors',
                u.code === unit.code
                  ? 'bg-surface text-accent-700 shadow-sm'
                  : 'text-ink-subtle hover:text-ink',
              )}
            >
              {u.label}
            </button>
          ))}
        </div>
        <p className="text-[13px] whitespace-nowrap text-ink-subtle tabular">
          <span className="font-semibold text-ink">{formatPaisa(unit.pricePaisa)}</span> /{' '}
          {unit.label.toLowerCase()}
          {unit.baseUnitsPerUnit > 1 && <span> ({unit.baseUnitsPerUnit})</span>}
        </p>
      </div>
    </li>
  );
}
