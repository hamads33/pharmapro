import { CalendarDays, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';

/** Longest custom range, matching the main process (MAX_REPORT_RANGE_DAYS). */
const MAX_DAYS = 366;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type PeriodValue<P extends string> =
  { preset: P } | { preset: 'custom'; from: string; to: string };

const DAY = 86_400_000;
export const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const spanDays = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
const short = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** "3 Nov 2026", "1–15 Oct 2026", "28 Sep – 3 Oct 2026", "20 Dec 2025 – 5 Jan 2026". */
export function rangeLabel(from: string, to: string): string {
  if (from === to) return `${short(from)} ${from.slice(0, 4)}`;
  if (from.slice(0, 7) === to.slice(0, 7))
    return `${Number(from.slice(8))}–${short(to)} ${to.slice(0, 4)}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${short(from)} – ${short(to)} ${to.slice(0, 4)}`;
  return `${short(from)} ${from.slice(0, 4)} – ${short(to)} ${to.slice(0, 4)}`;
}

/**
 * Preset periods as a segmented control, plus "Custom": a small popover to pick one day or a
 * from–to range (quick choices, never after today, at most a year). The chosen range is shown on
 * the Custom pill itself so the screen always says which dates it shows.
 */
export function PeriodPicker<P extends string>({
  presets,
  value,
  onChange,
  today,
  label = 'Period',
}: {
  presets: Array<{ id: P; label: string }>;
  value: PeriodValue<P>;
  onChange: (v: PeriodValue<P>) => void;
  /** Business date (Pakistan) used as the latest selectable day. */
  today: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const custom = value.preset === 'custom' ? (value as { from: string; to: string }) : null;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={wrap} className="relative flex min-w-0 items-center">
      <div
        role="tablist"
        aria-label={label}
        className="flex min-w-0 flex-wrap items-center gap-1 rounded-full bg-surface p-1 shadow-sm"
      >
        {presets.map((p) => (
          <button
            key={p.id}
            role="tab"
            type="button"
            aria-selected={value.preset === p.id}
            onClick={() => {
              setOpen(false);
              onChange({ preset: p.id });
            }}
            className={cx(
              'h-9 rounded-full px-4 text-sm whitespace-nowrap transition-colors',
              value.preset === p.id ? 'bg-night text-on-night' : 'text-ink-muted hover:text-ink',
            )}
          >
            {p.label}
          </button>
        ))}
        <button
          role="tab"
          type="button"
          aria-selected={!!custom}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={cx(
            'inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm whitespace-nowrap tabular transition-colors',
            custom ? 'bg-night text-on-night' : 'text-ink-muted hover:text-ink',
          )}
        >
          <CalendarDays aria-hidden className="size-4" strokeWidth={1.7} />
          {custom ? rangeLabel(custom.from, custom.to) : 'Custom'}
          <ChevronDown aria-hidden className="size-3.5 opacity-70" />
        </button>
      </div>
      {open && (
        <CustomRangePopover
          today={today}
          initial={custom}
          onCancel={() => setOpen(false)}
          onApply={(from, to) => {
            setOpen(false);
            onChange({ preset: 'custom', from, to });
          }}
        />
      )}
    </div>
  );
}

function CustomRangePopover({
  today,
  initial,
  onApply,
  onCancel,
}: {
  today: string;
  initial: { from: string; to: string } | null;
  onApply: (from: string, to: string) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<'day' | 'range'>(
    initial && initial.from !== initial.to ? 'range' : 'day',
  );
  const [from, setFrom] = useState(initial?.from ?? today);
  const [to, setTo] = useState(initial?.to ?? today);
  const first = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => first.current?.focus({ preventScroll: true }), [mode]);

  const end = mode === 'day' ? from : to;
  const error =
    !from || !end
      ? 'Choose a date'
      : from > today || end > today
        ? 'Dates after today have no sales yet'
        : from > end
          ? 'The end date is before the start date'
          : spanDays(from, end) > MAX_DAYS
            ? 'Choose at most one year'
            : null;

  const month0 = `${today.slice(0, 8)}01`;
  const lastMonthEnd = addDays(month0, -1);
  const quick: Array<{ label: string; from: string; to: string }> = [
    { label: 'Yesterday', from: addDays(today, -1), to: addDays(today, -1) },
    { label: 'Last 7 days', from: addDays(today, -6), to: today },
    { label: 'This month', from: month0, to: today },
    { label: 'Last month', from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
  ];

  return (
    <div
      role="dialog"
      aria-label="Choose dates"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
        }
      }}
      className="absolute top-full right-0 z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] animate-toast-in rounded-[16px] border border-line bg-surface p-4 text-sm shadow-lg"
    >
      <div
        role="radiogroup"
        aria-label="Pick"
        className="grid grid-cols-2 gap-1 rounded-[10px] bg-surface-sunken p-1"
      >
        {(['day', 'range'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            onClick={() => setMode(m)}
            className={cx(
              'h-8 rounded-[8px] text-[13px] transition-colors',
              mode === m
                ? 'bg-surface font-medium text-ink shadow-sm'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            {m === 'day' ? 'Single day' : 'Date range'}
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {quick.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => onApply(q.from, q.to)}
            className="h-7 rounded-full border border-line-strong px-2.5 text-xs text-ink-muted hover:bg-surface-sunken hover:text-ink"
          >
            {q.label}
          </button>
        ))}
      </div>

      <div className={cx('mt-3 grid gap-3', mode === 'range' ? 'grid-cols-2' : 'grid-cols-1')}>
        <label className="min-w-0 text-xs text-ink-subtle" htmlFor={`${id}-from`}>
          {mode === 'day' ? 'Date' : 'From'}
          <input
            ref={first}
            id={`${id}-from`}
            type="date"
            value={from}
            max={today}
            onChange={(e) => setFrom(e.target.value)}
            className="mt-1 h-10 w-full min-w-0 rounded-[10px] border border-line bg-surface-muted px-3 text-sm text-ink tabular focus:border-ink focus:bg-surface focus:outline-none"
          />
        </label>
        {mode === 'range' && (
          <label className="min-w-0 text-xs text-ink-subtle" htmlFor={`${id}-to`}>
            To
            <input
              id={`${id}-to`}
              type="date"
              value={to}
              min={from || undefined}
              max={today}
              onChange={(e) => setTo(e.target.value)}
              className="mt-1 h-10 w-full min-w-0 rounded-[10px] border border-line bg-surface-muted px-3 text-sm text-ink tabular focus:border-ink focus:bg-surface focus:outline-none"
            />
          </label>
        )}
      </div>
      <p
        role={error ? 'alert' : undefined}
        className={cx('mt-2 h-5 truncate text-xs', error ? 'text-[#DC2626]' : 'text-ink-subtle')}
      >
        {error ??
          (from && end
            ? `${rangeLabel(from, end)} · ${spanDays(from, end)} ${spanDays(from, end) === 1 ? 'day' : 'days'}`
            : '')}
      </p>
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-9 rounded-[10px] px-3.5 text-sm text-ink-muted hover:bg-surface-sunken hover:text-ink"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!!error}
          onClick={() => onApply(from, end)}
          className="h-9 rounded-[10px] bg-night px-4 text-sm font-medium text-on-night disabled:opacity-40"
        >
          Show
        </button>
      </div>
    </div>
  );
}
