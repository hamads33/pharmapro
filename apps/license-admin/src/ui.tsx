import { useId } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

export function Button({
  variant = 'secondary',
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
}) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-100 disabled:cursor-not-allowed',
        variant === 'primary' &&
          'bg-accent-600 text-white hover:bg-accent-700 disabled:bg-surface-sunken disabled:text-ink-disabled',
        variant === 'secondary' &&
          'border border-line-strong bg-surface text-ink hover:bg-surface-muted disabled:text-ink-disabled',
        variant === 'danger' &&
          'border border-danger-200 bg-surface text-danger-700 hover:bg-danger-50 disabled:text-ink-disabled',
        variant === 'ghost' && 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
        className,
      )}
    />
  );
}

const inputCls =
  'mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none';

export function Field({
  label,
  value,
  onChange,
  type = 'text',
  hint,
  required,
  autoComplete = 'off',
  placeholder,
  mono,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  hint?: string;
  required?: boolean;
  autoComplete?: string;
  placeholder?: string;
  mono?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium text-ink-muted">
        {label}
        {required && (
          <span aria-hidden className="text-danger-600">
            {' '}
            *
          </span>
        )}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        autoComplete={autoComplete}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={cx(inputCls, mono && 'font-mono')}
        aria-describedby={hint ? `${id}-h` : undefined}
      />
      {hint && (
        <p id={`${id}-h`} className="mt-1 text-xs text-ink-subtle">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Area({
  label,
  value,
  onChange,
  rows = 4,
  mono,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  mono?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium text-ink-muted">
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cx(inputCls, 'h-auto py-2', mono && 'font-mono text-xs')}
      />
    </div>
  );
}

export function Select<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: Array<[T, string]>;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium text-ink-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className={inputCls}
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Card({
  title,
  action,
  children,
  className,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('rounded-xl border border-line bg-surface shadow-xs', className)}>
      {title && (
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {action}
        </div>
      )}
      <div className="space-y-4 px-5 py-4">{children}</div>
    </section>
  );
}

export function Message({ m }: { m: { ok: boolean; text: string } | null }) {
  if (!m) return null;
  return (
    <p
      role={m.ok ? 'status' : 'alert'}
      className={cx(
        'rounded-md px-3 py-2 text-[13px]',
        m.ok ? 'bg-ok-50 text-ok-700' : 'bg-danger-50 text-danger-700',
      )}
    >
      {m.text}
    </p>
  );
}

const STATUS_TONE: Record<string, string> = {
  active: 'bg-ok-50 text-ok-700',
  approved: 'bg-ok-50 text-ok-700',
  suspended: 'bg-warn-50 text-warn-700',
  requested: 'bg-warn-50 text-warn-700',
  revoked: 'bg-danger-50 text-danger-700',
  rejected: 'bg-danger-50 text-danger-700',
  released: 'bg-surface-sunken text-ink-muted',
  archived: 'bg-surface-sunken text-ink-muted',
  published: 'bg-ok-50 text-ok-700',
  paused: 'bg-warn-50 text-warn-700',
  withdrawn: 'bg-danger-50 text-danger-700',
  draft: 'bg-surface-sunken text-ink-muted',
};
export function Pill({ value }: { value: string }) {
  return (
    <span
      className={cx(
        'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
        STATUS_TONE[value] ?? 'bg-surface-sunken text-ink-muted',
      )}
    >
      {value}
    </span>
  );
}
