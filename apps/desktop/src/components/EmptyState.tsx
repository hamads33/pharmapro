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
      {icon && (
        <div
          className={cx(
            'mb-3 flex size-11 items-center justify-center rounded-xl [&>svg]:size-5',
            tone === 'warning' ? 'bg-warn-50 text-warn-700' : 'bg-surface-sunken text-ink-muted',
          )}
        >
          {icon}
        </div>
      )}
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {children && (
        <div className="mt-1 max-w-md text-sm leading-relaxed text-ink-subtle">{children}</div>
      )}
      {action && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>
      )}
    </div>
  );
}
