import { ScanBarcode, X } from 'lucide-react';
import { forwardRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Kbd } from '../../components/Kbd';
import { cx } from '../../lib/cx';

/**
 * The primary checkout control (UX-01). A keyboard-wedge scanner types here followed by Enter;
 * the parent decides whether the input was a barcode or a name search.
 */
export const MedicineSearch = forwardRef<
  HTMLInputElement,
  {
    value: string;
    onChange: (value: string) => void;
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
    activeOptionId: string | undefined;
    listboxId: string;
    expanded: boolean;
    /** True while the cashier is deliberately elsewhere (payment); not a warning state. */
    paused: boolean;
  }
>(function MedicineSearch(
  { value, onChange, onKeyDown, activeOptionId, listboxId, expanded, paused },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <label htmlFor="medicine-search" className="text-[13px] font-medium text-ink-muted">
          Scan barcode or search medicine
        </label>
        <span
          role="status"
          className={cx(
            'inline-flex items-center gap-1.5 text-xs font-medium',
            focused ? 'text-accent-700' : paused ? 'text-ink-subtle' : 'text-warn-700',
          )}
        >
          <span
            aria-hidden
            className={cx(
              'size-2 rounded-full',
              focused
                ? 'bg-accent-600'
                : paused
                  ? 'border-[1.5px] border-ink-subtle'
                  : 'border-[1.5px] border-warn-600',
            )}
          />
          {focused ? (
            'Ready to scan'
          ) : paused ? (
            'Scanning paused during payment'
          ) : (
            <>
              Search not focused — press <Kbd>F2</Kbd>
            </>
          )}
        </span>
      </div>
      <div
        className={cx(
          'flex h-[52px] items-center gap-3 rounded-lg border bg-surface px-4 shadow-sm transition-[border-color,box-shadow] duration-150 ease-out',
          focused
            ? 'border-accent-600 ring-[3px] ring-accent-100'
            : 'border-line-strong hover:border-ink-disabled',
        )}
      >
        <ScanBarcode
          aria-hidden
          strokeWidth={1.5}
          className={cx('size-5 shrink-0', focused ? 'text-accent-600' : 'text-ink-subtle')}
        />
        <input
          ref={ref}
          id="medicine-search"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-describedby="medicine-search-hint"
          autoComplete="off"
          spellCheck={false}
          placeholder="Scan, or type brand, generic name or barcode"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="h-full min-w-0 flex-1 bg-transparent text-base font-medium text-ink placeholder:font-normal placeholder:text-ink-subtle focus:outline-none"
        />
        {value ? (
          <button
            type="button"
            onClick={() => onChange('')}
            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-ink-subtle hover:bg-surface-sunken hover:text-ink"
          >
            <X aria-hidden className="size-4" /> Clear
          </button>
        ) : (
          <Kbd>F2</Kbd>
        )}
      </div>
      <p
        id="medicine-search-hint"
        className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-subtle"
      >
        <span className="inline-flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> choose
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>←</Kbd>
          <Kbd>→</Kbd> selling unit
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Enter</Kbd> add to bill
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Esc</Kbd> clear
        </span>
      </p>
    </div>
  );
});
