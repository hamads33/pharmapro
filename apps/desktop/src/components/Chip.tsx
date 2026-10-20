import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export type ChipTone = 'neutral' | 'ok' | 'warn' | 'danger' | 'accent';

const tones: Record<ChipTone, string> = {
  neutral: 'bg-surface-sunken text-ink-muted',
  ok: 'bg-ok-50 text-ok-700',
  warn: 'bg-warn-50 text-warn-700',
  danger: 'bg-danger-50 text-danger-700',
  accent: 'bg-accent-50 text-accent-700',
};

/** Compact status label. Always carries text, never colour alone. */
export function Chip({
  tone = 'neutral',
  icon,
  children,
  className,
}: {
  tone?: ChipTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-xs font-medium whitespace-nowrap [&>svg]:size-3.5',
        tones[tone],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}
