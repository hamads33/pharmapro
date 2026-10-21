import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Search,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { owner } from '@pharmapro/contracts';
import { addDays, ago, dateTime, karachiToday } from '../lib/format';
import type { ApiError } from '../lib/api';
import { cx } from './ui';

// ---------------------------------------------------------------------------------------------
// Page structure
// ---------------------------------------------------------------------------------------------

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-0.5 max-w-3xl text-sm text-ink-subtle">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({
  title,
  subtitle,
  action,
  children,
  className,
  padded = false,
}: {
  title?: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section
      className={cx('min-w-0 rounded-xl border border-line bg-surface shadow-xs', className)}
    >
      {title && (
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
            {subtitle && <p className="text-xs text-ink-subtle">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={cx(padded && 'p-4')}>{children}</div>
    </section>
  );
}

export function Kpi({
  label,
  value,
  hint,
  tone = 'neutral',
  testId,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'neutral' | 'warn' | 'danger' | 'ok';
  testId?: string;
}) {
  return (
    <div
      className="min-w-0 rounded-xl border border-line bg-surface px-4 py-3 shadow-xs"
      data-testid={testId}
    >
      <p className="truncate text-[13px] font-medium text-ink-subtle">{label}</p>
      <p
        className={cx(
          'mt-0.5 truncate text-[22px] leading-8 font-semibold tracking-tight tabular-nums sm:text-2xl',
          tone === 'danger'
            ? 'text-danger-700'
            : tone === 'warn'
              ? 'text-warn-700'
              : tone === 'ok'
                ? 'text-ok-700'
                : 'text-ink',
        )}
      >
        {value}
      </p>
      {hint && <p className="truncate text-xs text-ink-subtle">{hint}</p>}
    </div>
  );
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'accent' | 'info';
  children: ReactNode;
}) {
  const tones = {
    neutral: 'bg-surface-sunken text-ink-muted',
    ok: 'bg-ok-50 text-ok-700',
    warn: 'bg-warn-50 text-warn-700',
    danger: 'bg-danger-50 text-danger-700',
    accent: 'bg-accent-50 text-accent-700',
    info: 'bg-info-50 text-info-600',
  };
  return (
    <span
      className={cx(
        'inline-flex h-6 shrink-0 items-center rounded px-1.5 text-xs font-medium whitespace-nowrap',
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cx('animate-pulse rounded-md bg-surface-sunken', className)} />
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  const offline = error.code === 'offline';
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-danger-50 text-danger-700">
        {offline ? (
          <WifiOff aria-hidden className="size-5" />
        ) : (
          <AlertTriangle aria-hidden className="size-5" />
        )}
      </div>
      <p className="font-semibold text-ink">
        {offline ? 'Cannot reach the cloud' : 'This report could not be loaded'}
      </p>
      <p className="mt-1 max-w-md text-sm text-ink-subtle">{error.message}</p>
      {onRetry && (
        <Button className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-10 text-center text-sm text-ink-subtle">
        {children}
      </td>
    </tr>
  );
}

export function Button({
  children,
  variant = 'secondary',
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent-600 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-accent-600 text-white shadow-sm hover:bg-accent-700',
        variant === 'secondary' &&
          'border border-line-strong bg-surface text-ink hover:bg-surface-muted',
        variant === 'ghost' && 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------

const PRESETS: Array<{ id: string; label: string; range: (today: string) => [string, string] }> = [
  { id: 'today', label: 'Today', range: (t) => [t, t] },
  { id: '7d', label: '7 days', range: (t) => [addDays(t, -6), t] },
  { id: '30d', label: '30 days', range: (t) => [addDays(t, -29), t] },
  { id: 'month', label: 'This month', range: (t) => [`${t.slice(0, 8)}01`, t] },
  {
    id: 'lastmonth',
    label: 'Last month',
    range: (t) => {
      const first = `${t.slice(0, 8)}01`;
      const end = addDays(first, -1);
      return [`${end.slice(0, 8)}01`, end];
    },
  },
  { id: '12m', label: '12 months', range: (t) => [addDays(t, -364), t] },
];

export function defaultRange(days = 30): { from: string; to: string } {
  const t = karachiToday();
  return { from: addDays(t, -(days - 1)), to: t };
}

/** Preset chips + a custom from/to pair (Pakistan business days). Invalid ranges are refused here. */
export function DateRange({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (r: { from: string; to: string }) => void;
}) {
  const today = karachiToday();
  const active = PRESETS.find((p) => {
    const [a, b] = p.range(today);
    return a === from && b === to;
  })?.id;
  const [draft, setDraft] = useState({ from, to });
  const [prev, setPrev] = useState({ from, to });
  if (prev.from !== from || prev.to !== to) {
    setPrev({ from, to });
    setDraft({ from, to });
  }
  const invalid =
    !draft.from || !draft.to
      ? 'Choose both dates'
      : draft.from > draft.to
        ? 'The start date is after the end date'
        : null;
  const id = useId();
  return (
    <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Date range">
      <div
        className="flex flex-wrap gap-1 rounded-lg bg-surface-sunken p-0.5"
        role="radiogroup"
        aria-label="Period"
      >
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={active === p.id}
            onClick={() => {
              const [a, b] = p.range(today);
              onChange({ from: a, to: b });
            }}
            className={cx(
              'h-8 rounded-md px-2.5 text-[13px] font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-accent-600 focus-visible:outline-none',
              active === p.id ? 'bg-surface text-ink shadow-sm' : 'text-ink-subtle hover:text-ink',
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      <form
        className="flex flex-wrap items-end gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) onChange(draft);
        }}
      >
        <label
          className="flex flex-col text-[11px] font-medium text-ink-subtle"
          htmlFor={`${id}-from`}
        >
          From
          <input
            id={`${id}-from`}
            type="date"
            value={draft.from}
            max={today}
            onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
            className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-ink tabular-nums focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none"
          />
        </label>
        <label
          className="flex flex-col text-[11px] font-medium text-ink-subtle"
          htmlFor={`${id}-to`}
        >
          To
          <input
            id={`${id}-to`}
            type="date"
            value={draft.to}
            max={today}
            onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
            className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-ink tabular-nums focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none"
          />
        </label>
        <Button
          type="submit"
          className="h-8"
          disabled={!!invalid || (draft.from === from && draft.to === to)}
        >
          Apply
        </Button>
        {invalid && (
          <p role="alert" className="w-full text-xs font-medium text-danger-700">
            {invalid}
          </p>
        )}
      </form>
    </div>
  );
}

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
  const [text, setText] = useState(value);
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setText(value);
  }
  const timer = useRef<number | undefined>(undefined);
  return (
    <div className="relative w-full sm:w-72">
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-disabled"
      />
      <input
        type="search"
        aria-label={label}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => onChange(v.trim()), 250);
        }}
        className="h-9 w-full rounded-lg border border-line-strong bg-surface pr-3 pl-8 text-sm text-ink placeholder:text-ink-disabled focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none"
      />
    </div>
  );
}

export function Tabs<V extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: V;
  onChange: (v: V) => void;
  options: Array<{ value: V; label: string; count?: number | null }>;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex max-w-full min-w-0 gap-1 overflow-x-auto border-b border-line"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'relative flex h-10 shrink-0 items-center gap-1.5 px-3 text-sm font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-accent-600 focus-visible:outline-none',
            value === o.value ? 'text-accent-700' : 'text-ink-subtle hover:text-ink',
          )}
        >
          {o.label}
          {o.count !== undefined && o.count !== null && (
            <span className="rounded bg-surface-sunken px-1.5 text-xs text-ink-muted tabular-nums">
              {o.count.toLocaleString('en-PK')}
            </span>
          )}
          {value === o.value && (
            <span
              aria-hidden
              className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent-600"
            />
          )}
        </button>
      ))}
    </div>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <nav
      aria-label="Pages"
      className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-[13px] text-ink-subtle"
    >
      <span className="tabular-nums">
        {first.toLocaleString('en-PK')}–{last.toLocaleString('en-PK')} of{' '}
        {total.toLocaleString('en-PK')}
      </span>
      <span className="flex items-center gap-1">
        <Button
          variant="ghost"
          className="h-8 px-2"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft aria-hidden className="size-4" />{' '}
          <span className="hidden sm:inline">Previous</span>
        </Button>
        <span className="px-1 tabular-nums">
          {page} / {pages}
        </span>
        <Button
          variant="ghost"
          className="h-8 px-2"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          aria-label="Next page"
        >
          <span className="hidden sm:inline">Next</span>{' '}
          <ChevronRight aria-hidden className="size-4" />
        </Button>
      </span>
    </nav>
  );
}

/** Compact data table. Rows open with click or Enter; columns can hide on small screens. */
export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  align?: 'left' | 'right';
  hideBelow?: 'sm' | 'md' | 'lg';
  className?: string;
}
const HIDE = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' };
export function Table<T>({
  caption,
  columns,
  rows,
  rowKey,
  onOpen,
  empty,
  loading,
}: {
  caption: string;
  columns: Array<Column<T>>;
  rows: T[];
  rowKey: (r: T) => string;
  onOpen?: (r: T) => void;
  empty: ReactNode;
  loading?: boolean;
}) {
  return (
    <div className="overflow-x-auto" aria-busy={loading || undefined}>
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line bg-surface-muted">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cx(
                  'px-4 py-2 text-xs font-semibold tracking-wide whitespace-nowrap text-ink-subtle uppercase',
                  c.align === 'right' ? 'text-right' : 'text-left',
                  c.hideBelow && HIDE[c.hideBelow],
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={cx(loading && 'opacity-60')}>
          {rows.length === 0 && !loading ? (
            <EmptyRow colSpan={columns.length}>{empty}</EmptyRow>
          ) : rows.length === 0 ? (
            Array.from({ length: 5 }, (_, i) => (
              <tr key={i} className="border-b border-line">
                <td colSpan={columns.length} className="px-4 py-2.5">
                  <Skeleton className="h-4 w-full" />
                </td>
              </tr>
            ))
          ) : (
            rows.map((r) => (
              <tr
                key={rowKey(r)}
                tabIndex={onOpen ? 0 : undefined}
                onClick={onOpen ? () => onOpen(r) : undefined}
                onKeyDown={
                  onOpen
                    ? (e) => {
                        // preventDefault: the drawer focuses its Close button, which the same Enter would press.
                        if (e.key !== 'Enter' && e.key !== ' ') return;
                        e.preventDefault();
                        onOpen(r);
                      }
                    : undefined
                }
                className={cx(
                  'border-b border-line last:border-b-0',
                  onOpen &&
                    'cursor-pointer hover:bg-surface-muted focus-visible:bg-accent-50 focus-visible:outline-none',
                )}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cx(
                      'px-4 py-2.5 align-top',
                      c.align === 'right' ? 'text-right tabular-nums' : 'text-left',
                      c.hideBelow && HIDE[c.hideBelow],
                      c.className,
                    )}
                  >
                    {c.cell(r)}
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

// ---------------------------------------------------------------------------------------------
// Drawer (detail side sheet)
// ---------------------------------------------------------------------------------------------

export function Drawer({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
      className="m-0 ml-auto h-dvh max-h-dvh w-full max-w-2xl bg-surface p-0 shadow-lg backdrop:bg-ink/30"
    >
      {open && (
        <div className="flex h-full flex-col">
          <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-ink">{title}</h2>
              {subtitle && <p className="text-[13px] text-ink-subtle">{subtitle}</p>}
            </div>
            <Button variant="ghost" className="size-9 px-0" onClick={onClose} aria-label="Close">
              <X aria-hidden className="size-5" />
            </Button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Data health: shown on every page; a failed consistency check is impossible to miss
// ---------------------------------------------------------------------------------------------

export function DataHealth({ status }: { status: owner.DataStatus | null }) {
  if (!status) return null;
  const f = status.freshness;
  if (f.status === 'inconsistent' || status.problems.length > 0)
    return (
      <div
        role="alert"
        className="flex gap-3 rounded-xl border-2 border-danger-600 bg-danger-50 px-4 py-3"
        data-testid="data-health"
      >
        <ShieldAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-danger-700" />
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-danger-700">
            Cloud data failed a consistency check — financial and stock reports may be unreliable
          </p>
          <p className="text-danger-700">
            {f.detail} Compare the figures with the pharmacy computer before relying on them.
          </p>
          {status.problems.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-danger-700">
              {status.problems.slice(0, 3).map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  if (f.status === 'not_enrolled')
    return (
      <div
        role="status"
        className="flex gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm"
        data-testid="data-health"
      >
        <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-ink-subtle" />
        <p className="text-ink-muted">
          <span className="font-semibold text-ink">No pharmacy computer is connected yet.</span>{' '}
          Reports will appear after the checkout computer is paired and its records are uploaded.
        </p>
      </div>
    );
  if (f.status !== 'receiving')
    return (
      <div
        role="status"
        className="flex gap-3 rounded-xl border border-warn-200 bg-warn-50 px-4 py-3 text-sm"
        data-testid="data-health"
      >
        <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-warn-700" />
        <p className="text-warn-700">
          <span className="font-semibold">
            {f.status === 'revoked'
              ? 'The pharmacy computer is disconnected.'
              : 'Figures may be out of date.'}
          </span>{' '}
          {f.detail} Last data received <span className="font-semibold">{ago(f.lastBatchAt)}</span>{' '}
          ({dateTime(f.lastBatchAt)}).
        </p>
      </div>
    );
  return (
    <p className="flex items-center gap-1.5 text-xs text-ink-subtle" data-testid="data-health">
      <CircleCheck aria-hidden className="size-3.5 text-ok-700" />
      Data received {ago(f.lastBatchAt)} ·{' '}
      {f.lastReconciliation
        ? f.lastReconciliation.matched
          ? `last comparison with the pharmacy matched (${dateTime(f.lastReconciliation.checkedAt)})`
          : 'last comparison did NOT match'
        : 'not yet compared with the pharmacy computer'}
    </p>
  );
}
