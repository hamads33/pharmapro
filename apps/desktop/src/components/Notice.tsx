import { Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

type Tone = 'info' | 'preview' | 'warning';

const tones: Record<Tone, string> = {
  info: 'bg-surface-sunken text-ink-muted',
  preview: 'bg-surface-sunken text-ink-muted',
  warning: 'bg-surface-sunken text-warn-700',
};

/** Inline explanation block, e.g. why a control is unavailable. Never a modal. */
export function Notice({
  tone = 'info',
  title,
  children,
  className,
}: {
  tone?: Tone;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  const Icon = tone === 'warning' ? TriangleAlert : Info;
  return (
    <div
      className={cx(
        'flex gap-2.5 rounded-[16px] px-4 py-3 text-sm leading-5',
        tones[tone],
        className,
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        <div className={cx(title && 'mt-0.5', tone === 'info' && 'text-ink-subtle')}>
          {children}
        </div>
      </div>
    </div>
  );
}
