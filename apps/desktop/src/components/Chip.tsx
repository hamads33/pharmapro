import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export type ChipTone = 'neutral' | 'ok' | 'warn' | 'danger' | 'accent';

const tones: Record<ChipTone, string> = {
  neutral: 'text-ink-subtle',
  ok: 'text-ok-700',
  warn: 'text-warn-700',
  danger: 'text-danger-700',
  accent: 'text-accent-700',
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
        'inline-flex h-6 shrink-0 items-center gap-1 text-[13px] font-medium whitespace-nowrap [&>svg]:size-3.5',
        tones[tone],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}
