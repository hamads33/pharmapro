import { useId } from 'react';
import type { InputHTMLAttributes } from 'react';
import { cx } from '../lib/cx';

export function FormField({
  label,
  hint,
  className,
  ...input
}: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const generatedId = useId();
  const id = input.id ?? generatedId;
  const hintId = `${id}-hint`;
  return (
    <div className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[13px] font-medium text-ink-muted">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={hint ? hintId : undefined}
        className="h-9 rounded-[10px] border border-line bg-surface px-3 text-sm text-ink placeholder:text-ink-disabled focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-disabled"
        {...input}
      />
      {hint && (
        <p id={hintId} className="text-xs text-ink-subtle">
          {hint}
        </p>
      )}
    </div>
  );
}
