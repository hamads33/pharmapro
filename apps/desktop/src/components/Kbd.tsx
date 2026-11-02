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
          ? 'bg-white/15 text-white/70'
          : 'border border-line-strong bg-white text-ink-muted',
      )}
    >
      {children}
    </kbd>
  );
}
