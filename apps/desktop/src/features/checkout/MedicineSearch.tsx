import { CircleCheck, OctagonAlert, ScanBarcode, TriangleAlert, X } from 'lucide-react';
import { forwardRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Kbd } from '../../components/Kbd';
import { cx } from '../../lib/cx';

/**
 * The primary checkout control (UX-01). A keyboard-wedge scanner types here followed by Enter;
 * the parent decides whether the input was a barcode or a name search.
 */
export type SearchMessage = { tone: 'ok' | 'warn' | 'error'; message: string } | null;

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
    /** Shown in the hints row (replacing the hints) — never laid over other content. */
    message?: SearchMessage;
  }
>(function MedicineSearch(
  { value, onChange, onKeyDown, activeOptionId, listboxId, expanded, paused, message = null },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <div>
      <div className="sr-only">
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
          'flex h-[clamp(52px,8vh,76px)] items-center gap-4 rounded-[16px] border bg-surface px-5 transition-[border-color,box-shadow] duration-150 ease-out',
          focused
            ? 'border-ink shadow-[0_0_0_1px_var(--color-ink),0_0_0_5px_rgb(0_0_0/0.08)]'
            : 'border-transparent',
        )}
      >
        <ScanBarcode
          aria-hidden
          strokeWidth={1.6}
          className={cx('size-6 shrink-0', focused ? 'text-ink' : 'text-ink-subtle')}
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
          placeholder="Scan or type a brand, generic name or barcode"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="h-full min-w-0 flex-1 bg-transparent focus-visible:outline-none text-[clamp(17px,2.3vh,22px)] text-ink placeholder:text-ink-subtle focus:outline-none"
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
      {/* One reserved 28px row: the keyboard hints, or a message instead of them (crossfade). */}
      <div className="mt-1 grid h-7 min-w-0 items-center [&>*]:col-start-1 [&>*]:row-start-1">
        <p
          id="medicine-search-hint"
          aria-hidden={message ? true : undefined}
          className={cx(
            'flex min-w-0 items-center gap-x-4 overflow-hidden text-xs whitespace-nowrap text-ink-subtle transition-opacity duration-150',
            message ? 'invisible opacity-0' : 'opacity-100',
          )}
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
        <p
          role="status"
          aria-live="polite"
          data-testid="search-message"
          data-tone={message?.tone}
          title={message?.message}
          className={cx(
            'flex min-w-0 items-center gap-1.5 text-[13px] transition-opacity duration-150',
            message ? 'opacity-100' : 'invisible opacity-0',
            message?.tone === 'error'
              ? 'text-[#DC2626]'
              : message?.tone === 'ok'
                ? 'text-ink-subtle'
                : 'text-ink',
          )}
        >
          {message &&
            (message.tone === 'ok' ? (
              <CircleCheck aria-hidden className="size-4 shrink-0" />
            ) : message.tone === 'error' ? (
              <OctagonAlert aria-hidden className="size-4 shrink-0" />
            ) : (
              <TriangleAlert aria-hidden className="size-4 shrink-0" />
            ))}
          <span className="min-w-0 truncate">{message?.message}</span>
        </p>
      </div>
    </div>
  );
});
