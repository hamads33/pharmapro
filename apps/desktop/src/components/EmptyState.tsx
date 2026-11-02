import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export function EmptyState({
  icon,
  title,
  children,
  action,
  className,
  tone = 'neutral',
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  tone?: 'neutral' | 'warning';
}) {
  return (
    <div
      className={cx('flex flex-col items-center justify-center px-6 py-10 text-center', className)}
    >
      <div
        aria-hidden
        className={cx(
          'mb-4 flex h-20 w-56 max-w-full items-center justify-center rounded-[18px] bg-surface-sunken bg-[repeating-linear-gradient(-45deg,color-mix(in_srgb,var(--color-ink)_7%,transparent)_0_2px,transparent_2px_9px)] [&>svg]:size-6 [&>svg]:stroke-[1.6]',
          tone === 'warning' ? 'text-warn-700' : 'text-ink-subtle',
        )}
      >
        {icon && (
          <span className="flex size-11 items-center justify-center rounded-full bg-surface">
            {icon}
          </span>
        )}
      </div>
      <p className="text-base font-normal text-ink">{title}</p>
      {children && (
        <div className="mt-1 max-w-md text-sm leading-relaxed text-ink-subtle">{children}</div>
      )}
      {action && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>
      )}
    </div>
  );
}
