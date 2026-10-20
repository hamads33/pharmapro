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
        'inline-flex h-5 min-w-5 items-center justify-center rounded px-1 font-sans text-[11px] leading-none font-semibold',
        tone === 'onAccent'
          ? 'bg-white/20 text-white ring-1 ring-white/30'
          : 'bg-surface text-ink-muted shadow-[inset_0_-1px_0_var(--color-line-strong)] ring-1 ring-line-strong',
      )}
    >
      {children}
    </kbd>
  );
}
