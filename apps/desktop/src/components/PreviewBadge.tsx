import { Eye } from 'lucide-react';
import { cx } from '../lib/cx';

/** Marks anything that is a visual preview and not saved or operational. */
export function PreviewBadge({
  label = 'Preview',
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-preview-200 bg-preview-50 px-2 text-xs font-semibold text-preview-700',
        className,
      )}
    >
      <Eye aria-hidden className="size-3.5" />
      {label}
    </span>
  );
}

export function MilestoneTag({ milestone }: { milestone: string }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center rounded-md border border-line bg-surface-muted px-2 text-xs font-medium text-ink-muted">
      Planned · {milestone}
    </span>
  );
}
