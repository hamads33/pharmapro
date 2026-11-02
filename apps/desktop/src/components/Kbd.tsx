import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export function Kbd({
  children,
  tone = 'default',
}: {
  children: ReactNode;
  tone?: 'default' | 'onAccent';
}) {
  return (
    <kbd
      className={cx(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-[6px] px-1.5 font-sans text-[11px] leading-none font-medium',
        tone === 'onAccent'
          ? 'bg-on-night/15 text-on-night/70'
          : 'border border-line-strong bg-surface text-ink-muted',
      )}
    >
      {children}
    </kbd>
  );
}
