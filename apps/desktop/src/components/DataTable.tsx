import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export interface Column {
  key: string;
  header: string;
  align?: 'left' | 'right';
  width?: string;
}

/** Dense transactional table with sticky header; renders an empty state body when no rows. */
export function DataTable({
  columns,
  rows,
  empty,
  caption,
}: {
  columns: Column[];
  rows: Array<Record<string, ReactNode>>;
  empty: ReactNode;
  caption: string;
}) {
  return (
    <div className="overflow-hidden rounded-[24px] bg-surface">
      <table className="w-full table-fixed border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line">
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                style={c.width ? { width: c.width } : undefined}
                className={cx(
                  'h-9 border-b border-line px-3 text-xs font-semibold tracking-wide text-ink-subtle uppercase',
                  c.align === 'right' ? 'text-right' : 'text-left',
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
              <td colSpan={columns.length}>{empty}</td>
            </tr>
          ) : (
            rows.map((row, i) => (
              <tr key={i} className="border-b border-line last:border-0">
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cx(
                      'h-[52px] px-3 text-[15px] first:pl-6 last:pr-6',
                      c.align === 'right' && 'tabular text-right whitespace-nowrap',
                    )}
                  >
                    {row[c.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
