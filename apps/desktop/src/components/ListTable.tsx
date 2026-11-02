import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export interface ListColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  align?: 'left' | 'right' | 'center';
  /** CSS width, e.g. "8rem". Omit for flexible columns. */
  width?: string;
  /** Hide below this container width (keeps 1024px layouts readable). */
  hideBelow?: 'md' | 'lg' | 'xl';
}

const hide = {
  md: 'hidden @3xl:table-cell',
  lg: 'hidden @5xl:table-cell',
  xl: 'hidden @6xl:table-cell',
} as const;

/**
 * Dense, keyboard-reachable data table for management screens. Rows open with click or Enter.
 * The header stays visible while the body scrolls.
 */
export function ListTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  onOpen,
  empty,
  loading,
  rowLabel,
  rowClassName,
  total,
}: {
  /** Total matching rows; when larger than `rows`, a footer says the list is truncated. */
  total?: number | undefined;
  caption: string;
  columns: ListColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onOpen?: (row: T) => void;
  empty: ReactNode;
  loading?: boolean;
  rowLabel?: (row: T) => string;
  rowClassName?: (row: T) => string | undefined;
}) {
  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-hidden rounded-[24px] bg-surface">
      <div className="min-h-0 flex-1 overflow-auto" aria-busy={loading || undefined}>
        <table className="w-full table-fixed border-collapse text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 z-10 bg-surface shadow-[inset_0_-1px_0_var(--color-line)]">
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  style={c.width ? { width: c.width } : undefined}
                  className={cx(
                    'h-11 px-3 text-[13px] font-normal whitespace-nowrap text-ink-subtle first:pl-6 last:pr-6',
                    c.align === 'right'
                      ? 'text-right'
                      : c.align === 'center'
                        ? 'text-center'
                        : 'text-left',
                    c.hideBelow && hide[c.hideBelow],
                  )}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length}>
                  {loading ? (
                    <p className="px-4 py-10 text-center text-sm text-ink-subtle">Loading…</p>
                  ) : (
                    empty
                  )}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  tabIndex={onOpen ? 0 : undefined}
                  aria-label={rowLabel?.(row)}
                  onClick={onOpen ? () => onOpen(row) : undefined}
                  onKeyDown={
                    onOpen
                      ? (e) => {
                          if (e.key === 'Enter' && e.target === e.currentTarget) {
                            e.preventDefault();
                            onOpen(row);
                          }
                        }
                      : undefined
                  }
                  className={cx(
                    'border-b border-line last:border-b-0',
                    onOpen &&
                      'cursor-pointer hover:bg-surface-muted focus-visible:bg-accent-100 focus-visible:shadow-[inset_3px_0_0_var(--color-accent-600)] focus-visible:outline-none',
                    rowClassName?.(row),
                  )}
                >
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={cx(
                        'h-[52px] px-3 py-1.5 align-middle text-[15px] first:pl-6 last:pr-6',
                        c.align === 'right' && 'text-right tabular',
                        c.align === 'center' && 'text-center',
                        c.hideBelow && hide[c.hideBelow],
                      )}
                    >
                      {c.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {total !== undefined && total > rows.length && (
        <p
          role="status"
          className="shrink-0 border-t border-line px-6 py-2 text-[13px] text-ink-subtle tabular"
        >
          Showing {rows.length.toLocaleString('en-US')} of {total.toLocaleString('en-US')}. Search
          or filter to find the rest.
        </p>
      )}
    </div>
  );
}

/** Search box for list toolbars (debounced by the page's query hook). */
export function SearchBox({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <input
      type="search"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="h-9 w-80 max-w-full min-w-0 rounded-full border border-line bg-surface px-3 text-sm placeholder:text-ink-disabled focus:border-ink focus:ring-2 focus:ring-[rgb(28_25_23/0.12)] focus:outline-none"
    />
  );
}

export function Segmented<V extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: V;
  onChange: (v: V) => void;
  options: Array<{ value: V; label: string }>;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex rounded-full border border-line-strong bg-surface p-1"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'h-8 rounded-full px-4 text-[13px] font-medium whitespace-nowrap transition-colors',
            value === o.value ? 'bg-night text-white' : 'text-ink-subtle hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
