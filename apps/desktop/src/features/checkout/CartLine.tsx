import { CircleAlert, Minus, Plus, QrCode, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatExpiry, formatPaisa, paisa } from '@pharmapro/domain';
import { MoneyAmount } from '../../components/MoneyAmount';
import { ProductName } from '../../components/ProductName';
import { lineTotal, MAX_LINE_QUANTITY, productTitle } from './cart';
import type { CartLine as CartLineModel } from './cart';

export function CartLine({
  line,
  index,
  error,
  flashKey,
  onSetQuantity,
  onRemove,
  onDoneEditing,
}: {
  line: CartLineModel;
  index: number;
  /** Why the main process refused this line on the last completion attempt. */
  error: string | null;
  /** Changes whenever this line was just added/scanned; replays the highlight. */
  flashKey: number | null;
  onSetQuantity: (quantity: number) => void;
  onRemove: () => void;
  onDoneEditing: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const [draft, setDraft] = useState(String(line.quantity));
  const [editing, setEditing] = useState(false);
  const name = productTitle(line.product);
  const serialized = line.packs.length > 0;

  useEffect(() => {
    if (flashKey !== null) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [flashKey]);

  const commit = () => {
    const parsed = Number(draft);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed !== line.quantity) onSetQuantity(parsed);
    setDraft(String(line.quantity));
    setEditing(false);
  };

  const unitNote =
    line.unit.baseUnitsPerUnit > 1
      ? `${line.unit.label} · ${line.unit.baseUnitsPerUnit} ${line.product.baseUnitPlural}`
      : line.unit.label;

  return (
    <li
      ref={ref}
      className="relative border-b border-line px-5 py-2.5 transition-colors duration-150 ease-out @container"
      aria-label={`Line ${index + 1}: ${name}, ${line.quantity} ${line.unit.label}`}
    >
      {flashKey !== null && (
        <span
          key={flashKey}
          aria-hidden
          className="pointer-events-none absolute inset-0 animate-flash"
        />
      )}
      <div className="relative flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p
            className="line-clamp-2 text-base leading-6 font-semibold text-ink"
            title={`${name} ${line.product.dosageForm}`}
          >
            <ProductName
              raw={line.product.brandName}
              extra={[line.product.strength, line.product.dosageForm].filter(Boolean).join(' ')}
            />
          </p>
        </div>
        <MoneyAmount
          value={lineTotal(line)}
          className="shrink-0 pt-px text-base font-semibold whitespace-nowrap text-ink"
          symbolClassName="text-[13px]"
        />
      </div>
      <div className="relative mt-1 flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5 @[20rem]:flex-row @[20rem]:items-center @[20rem]:gap-2">
          <span className="max-w-full truncate text-[13px] text-ink-subtle">
            {line.product.rack && (
              <strong
                title={line.product.rack}
                className="mr-1 inline-block max-w-16 truncate align-bottom text-ink"
              >
                {line.product.rack}
              </strong>
            )}
            {unitNote}
          </span>
          <span className="max-w-full truncate text-[13px] text-ink-subtle tabular">
            @ {formatPaisa(paisa(line.unit.pricePaisa))}
          </span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <div className="flex items-center gap-1 rounded-xl bg-surface-sunken px-1 py-0.5">
            <button
              type="button"
              aria-label={`Decrease quantity of ${name}`}
              disabled={line.quantity <= 1 || serialized}
              onClick={() => onSetQuantity(line.quantity - 1)}
              className="flex size-8 items-center justify-center rounded-full bg-surface-sunken text-ink transition-colors duration-150 hover:bg-line-strong active:scale-95 disabled:text-ink-disabled disabled:hover:bg-surface-sunken"
            >
              <Minus aria-hidden className="size-4" strokeWidth={1.8} />
            </button>
            <input
              aria-label={`Quantity of ${name}`}
              inputMode="numeric"
              readOnly={serialized}
              title={serialized ? 'Quantity follows the scanned packs' : undefined}
              value={editing ? draft : String(line.quantity)}
              onFocus={(e) => {
                setEditing(true);
                setDraft(String(line.quantity));
                e.currentTarget.select();
              }}
              onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 3))}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commit();
                  onDoneEditing();
                } else if (e.key === 'Escape') {
                  e.stopPropagation();
                  setDraft(String(line.quantity));
                  setEditing(false);
                  onDoneEditing();
                }
              }}
              className="h-8 w-9 rounded-full bg-transparent text-center text-[15px] font-medium tabular focus:bg-surface-sunken focus:outline-none"
            />
            <button
              type="button"
              aria-label={`Increase quantity of ${name}`}
              disabled={line.quantity >= MAX_LINE_QUANTITY || serialized}
              onClick={() => onSetQuantity(line.quantity + 1)}
              className="flex size-8 items-center justify-center rounded-full bg-surface-sunken text-ink transition-colors duration-150 hover:bg-line-strong active:scale-95 disabled:text-ink-disabled disabled:hover:bg-surface-sunken"
            >
              <Plus aria-hidden className="size-4" strokeWidth={1.8} />
            </button>
          </div>
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${name}`}
            title="Remove line"
            className="inline-flex size-8 items-center justify-center rounded-full text-ink-disabled transition-colors duration-150 hover:text-danger-600"
          >
            <Trash2 aria-hidden className="size-4" />
          </button>
        </div>
      </div>
      {line.pinnedBatch && (
        <span
          className="relative mt-1.5 inline-flex h-6 max-w-full items-center gap-1 truncate rounded bg-accent-50 px-1.5 text-xs font-medium text-accent-700 tabular"
          title={
            serialized
              ? `Scanned packs: ${line.packs.map((p) => p.serial).join(', ')}`
              : 'Batch read from the 2D code; sold from this batch only'
          }
        >
          <QrCode aria-hidden className="size-3.5 shrink-0" />
          {line.pinnedBatch.batchNo} · exp {formatExpiry(line.pinnedBatch.expiryDate)}
          {serialized && ` · ${line.packs.length} scanned`}
        </span>
      )}
      {error && (
        <p className="relative mt-1.5 flex items-start gap-1.5 text-xs font-medium text-danger-700">
          <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          {error}
        </p>
      )}
    </li>
  );
}
