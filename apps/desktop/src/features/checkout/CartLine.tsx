import { CircleAlert, Minus, Plus, QrCode, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatExpiry, formatPaisa, paisa } from '@pharmapro/domain';
import { MoneyAmount } from '../../components/MoneyAmount';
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
      className="relative mx-2 my-1 rounded-lg border border-transparent px-3 py-2.5 transition-colors duration-150 ease-out @container hover:border-line hover:bg-surface-muted"
      aria-label={`Line ${index + 1}: ${name}, ${line.quantity} ${line.unit.label}`}
    >
      {flashKey !== null && (
        <span
          key={flashKey}
          aria-hidden
          className="pointer-events-none absolute inset-0 animate-flash rounded-lg"
        />
      )}
      <div className="relative flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p
            className="line-clamp-2 text-sm leading-5 font-medium text-ink"
            title={`${name} ${line.product.dosageForm}`}
          >
            {name} <span className="font-normal text-ink-subtle">{line.product.dosageForm}</span>
          </p>
        </div>
        <MoneyAmount
          value={lineTotal(line)}
          className="pt-px text-sm font-semibold text-ink"
          symbolClassName="text-xs"
        />
      </div>
      <div className="relative mt-1.5 flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5 @[26rem]:flex-row @[26rem]:items-center @[26rem]:gap-2">
          <span className="inline-flex h-6 max-w-full items-center truncate rounded-md bg-accent-50 px-2 text-xs font-medium text-accent-700">
            {unitNote}
          </span>
          <span className="max-w-full truncate text-xs text-ink-subtle tabular">
            @ {formatPaisa(paisa(line.unit.pricePaisa))}
          </span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <div className="flex items-center rounded-md border border-line-strong bg-surface">
            <button
              type="button"
              aria-label={`Decrease quantity of ${name}`}
              disabled={line.quantity <= 1 || serialized}
              onClick={() => onSetQuantity(line.quantity - 1)}
              className="flex size-7 items-center justify-center rounded-l-md text-ink-muted transition-colors duration-150 hover:bg-surface-sunken disabled:text-ink-disabled disabled:hover:bg-transparent"
            >
              <Minus aria-hidden className="size-3.5" strokeWidth={1.75} />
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
              className="h-7 w-10 border-x border-line bg-transparent text-center text-sm font-semibold tabular focus:bg-accent-50 focus:outline-none"
            />
            <button
              type="button"
              aria-label={`Increase quantity of ${name}`}
              disabled={line.quantity >= MAX_LINE_QUANTITY || serialized}
              onClick={() => onSetQuantity(line.quantity + 1)}
              className="flex size-7 items-center justify-center rounded-r-md text-ink-muted transition-colors duration-150 hover:bg-surface-sunken disabled:text-ink-disabled"
            >
              <Plus aria-hidden className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${name}`}
            title="Remove line"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-danger-700 transition-colors duration-150 hover:bg-danger-50"
          >
            <Trash2 aria-hidden className="size-4" />
            <span className="hidden @[22rem]:inline">Remove</span>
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
