import { CircleAlert, Info } from 'lucide-react';
import type { ReactNode } from 'react';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('rounded-xl border border-line bg-surface', className)}>
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {action}
      </header>
      <div>{children}</div>
    </section>
  );
}

export function Empty({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-surface-sunken text-ink-muted [&>svg]:size-5">
        {icon}
      </div>
      <p className="font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-md text-sm text-ink-subtle">{children}</p>
    </div>
  );
}

/** KPI slot that shows a dash, never an invented number, until synced data exists. */
export function KpiShell({ label, note }: { label: string; note: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3.5">
      <p className="text-[13px] font-medium text-ink-subtle">{label}</p>
      <p
        className="mt-1 text-[28px] leading-9 font-semibold text-ink-disabled"
        aria-label={`${label}: no data`}
      >
        —
      </p>
      <p className="text-xs text-ink-subtle">{note}</p>
    </div>
  );
}

export function Callout({
  tone,
  title,
  children,
}: {
  tone: 'info' | 'warning';
  title: string;
  children: ReactNode;
}) {
  const Icon = tone === 'warning' ? CircleAlert : Info;
  return (
    <div
      role={tone === 'warning' ? 'alert' : 'status'}
      className={cx(
        'flex gap-3 rounded-xl border px-4 py-3',
        tone === 'warning'
          ? 'border-warn-200 bg-warn-50 text-warn-700'
          : 'border-line bg-surface text-ink-muted',
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div>
        <p className="font-semibold">{title}</p>
        <div className="mt-0.5 text-sm">{children}</div>
      </div>
    </div>
  );
}

export function Dot({ tone }: { tone: 'ok' | 'warn' | 'danger' | 'neutral' }) {
  const styles = {
    ok: 'bg-ok-600',
    warn: 'border-[1.5px] border-warn-600 bg-warn-200',
    danger: 'bg-danger-600',
    neutral: 'border-[1.5px] border-ink-subtle',
  } as const;
  return (
    <span aria-hidden className={cx('inline-block size-2.5 shrink-0 rounded-full', styles[tone])} />
  );
}
