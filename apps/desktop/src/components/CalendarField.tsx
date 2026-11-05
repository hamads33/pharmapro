import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { cx } from '../lib/cx';

/** Token-styled calendar, avoiding the operating system's unthemed date popup. */
export function CalendarField({
  id,
  label,
  value,
  min,
  max,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  min?: string;
  max: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => (value || max).slice(0, 7));
  const [year, monthNumber] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year!, monthNumber! - 1, 1));
  const count = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
  const move = (delta: number) =>
    setMonth(new Date(Date.UTC(year!, monthNumber! - 1 + delta, 1)).toISOString().slice(0, 7));
  const title = first.toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return (
    <div className="mt-1">
      <button
        id={id}
        aria-label={label}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setMonth((value || max).slice(0, 7));
          setOpen(!open);
        }}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-[10px] border border-line bg-surface-muted px-3 text-sm text-ink focus:outline-none focus:ring-4 focus:ring-accent-100"
      >
        <span>
          {value
            ? new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC' })
            : 'Choose date'}
        </span>
        <CalendarDays aria-hidden className="size-4 text-ink-subtle" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Calendar"
          className="mt-2 rounded-xl border border-line bg-surface p-2 shadow-sm"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setOpen(false);
              document.getElementById(id)?.focus();
            }
          }}
        >
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => move(-1)}
              className="rounded-lg p-1 text-ink-muted hover:bg-surface-sunken"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span aria-live="polite" className="text-xs font-semibold text-ink">
              {title}
            </span>
            <button
              type="button"
              aria-label="Next month"
              disabled={month >= max.slice(0, 7)}
              onClick={() => move(1)}
              className="rounded-lg p-1 text-ink-muted hover:bg-surface-sunken disabled:opacity-40"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => (
              <span key={index} className="py-1 text-center text-[10px] text-ink-subtle">
                {day}
              </span>
            ))}
            {Array.from({ length: (first.getUTCDay() + 6) % 7 }, (_, index) => (
              <span key={`empty-${index}`} />
            ))}
            {Array.from({ length: count }, (_, index) => {
              const date = `${month}-${String(index + 1).padStart(2, '0')}`;
              return (
                <button
                  key={date}
                  type="button"
                  aria-label={date}
                  aria-pressed={date === value}
                  disabled={date > max || (!!min && date < min)}
                  onClick={() => {
                    onChange(date);
                    setOpen(false);
                    document.getElementById(id)?.focus();
                  }}
                  className={cx(
                    'aspect-square rounded-lg text-xs tabular transition-colors focus:outline-none focus:ring-2 focus:ring-accent-500 disabled:opacity-30',
                    date === value ? 'bg-night text-on-night' : 'text-ink hover:bg-surface-sunken',
                  )}
                >
                  {index + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
