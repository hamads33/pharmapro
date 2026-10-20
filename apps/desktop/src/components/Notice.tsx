import { Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

type Tone = 'info' | 'preview' | 'warning';

const tones: Record<Tone, string> = {
  info: 'border-line bg-surface-muted text-ink-muted',
  preview: 'border-preview-200 bg-preview-50 text-preview-700',
  warning: 'border-warn-200 bg-warn-50 text-warn-700',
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
        'flex gap-2.5 rounded-lg border px-3.5 py-2.5 text-[13px] leading-5',
        tones[tone],
        className,
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        <div className={cx(title && 'mt-0.5', tone === 'info' && 'text-ink-subtle')}>
          {children}
        </div>
      </div>
    </div>
  );
}
