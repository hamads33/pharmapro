import { ScanBarcode } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Ref } from 'react';
import type { ProductDetail, ProductListItem } from '@pharmapro/contracts';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { productTitle } from '../../lib/format';

/**
 * Scan-or-search product chooser for back-office forms. A scanned barcode picks the product AND
 * its pack size; a name search picks the product (caller decides the unit).
 */
export function ProductPicker({
  onPick,
  placeholder = 'Scan a barcode or type a medicine name',
  label = 'Add medicine',
  inputRef,
  autoFocus,
  id,
}: {
  onPick: (product: ProductDetail, unitId: string | null) => void;
  placeholder?: string;
  label?: string;
  inputRef?: Ref<HTMLInputElement>;
  autoFocus?: boolean;
  id?: string;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ProductListItem[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const seq = useRef(0);
  const listId = useId();
  const inputId = id ?? `${listId}-input`;

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    const id = ++seq.current;
    const timer = window.setTimeout(() => {
      void call('listProducts', { query: q, status: 'active', limit: 12 }).then((r) => {
        if (id !== seq.current) return;
        setItems(r.ok ? r.data.items : []);
        setActive(0);
        setOpen(true);
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [query]);

  const pick = async (item: ProductListItem | undefined, typed: string) => {
    if (!item) {
      setMessage(
        /^\d{6,}$/.test(typed.trim())
          ? `Barcode ${typed.trim()} is not set up for any active product`
          : `No active product matches “${typed.trim()}”`,
      );
      return;
    }
    const current = ++seq.current;
    const r = await call('getProduct', { id: item.id });
    if (current !== seq.current) return;
    if (!r.ok) {
      setMessage(r.error.message);
      return;
    }
    const barcodeUnit = r.data.barcodes.find((b) => b.code === typed.trim())?.unitId ?? null;
    if (!r.data.isActive) {
      setMessage('This product is disabled.');
      return;
    }
    onPick(r.data, barcodeUnit);
    setQuery('');
    setItems([]);
    setOpen(false);
    setMessage(null);
  };

  /** Enter after a scan: look up immediately rather than waiting for the debounce. */
  const submit = async () => {
    const typed = query;
    const current = ++seq.current;
    if (!typed.trim()) return;
    if (open && items[active]) return pick(items[active], typed);
    const r = await call('listProducts', { query: typed.trim(), status: 'active', limit: 12 });
    if (current !== seq.current) return;
    return pick(r.ok ? r.data.items[0] : undefined, typed);
  };

  return (
    <div className="relative">
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <div className="flex h-11 items-center gap-2.5 rounded-lg border border-line-strong bg-surface px-3 focus-within:border-accent-600 focus-within:ring-4 focus-within:ring-accent-100">
        <ScanBarcode aria-hidden className="size-5 shrink-0 text-ink-subtle" />
        <input
          ref={inputRef}
          id={inputId}
          role="combobox"
          aria-expanded={open && query.trim() !== '' && items.length > 0}
          aria-controls={listId}
          aria-activedescendant={
            open && items[active] ? `${listId}-${items[active].id}` : undefined
          }
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={query}
          placeholder={placeholder}
          onChange={(e) => {
            seq.current++;
            setItems([]);
            setOpen(false);
            setQuery(e.target.value);
            setMessage(null);
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onFocus={() => items.length && setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, items.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              void submit();
            } else if (e.key === 'Escape' && (open || query)) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              setQuery('');
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink placeholder:text-ink-disabled focus:outline-none"
        />
      </div>
      {message && (
        <p role="alert" className="mt-1 text-xs font-medium text-warn-700">
          {message}
        </p>
      )}
      {open && query.trim() && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Matching products"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-[16px] bg-surface shadow-md py-1 shadow-lg"
        >
          {items.length === 0 ? (
            <li className="px-3 py-2 text-sm text-ink-subtle">No active product matches</li>
          ) : (
            items.map((item, i) => (
              <li
                key={item.id}
                id={`${listId}-${item.id}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => void pick(item, query)}
                className={cx(
                  'cursor-pointer px-3 py-1.5',
                  i === active ? 'bg-accent-50' : 'hover:bg-surface-muted',
                )}
              >
                <p className="truncate text-sm font-semibold text-ink">
                  {productTitle(item)}{' '}
                  <span className="font-normal text-ink-subtle">{item.dosageForm}</span>
                </p>
                <p className="truncate text-xs text-ink-subtle">
                  {item.rack && <strong>Rack {item.rack} · </strong>}
                  {item.genericName ?? '—'} · {item.units.map((u) => u.label).join(' / ')}
                </p>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
