import { formatPaisa } from '@pharmapro/domain';
import type { Paisa } from '@pharmapro/domain';
import { cx } from '../lib/cx';

/** Right-aligned, tabular PKR amount with explicit "Rs" (UX-13). */
export function MoneyAmount({
  value,
  className,
  symbolClassName,
}: {
  value: Paisa;
  className?: string;
  symbolClassName?: string;
}) {
  const text = formatPaisa(value, { symbol: null });
  return (
    <span
      className={cx('tabular text-right whitespace-nowrap', className)}
      aria-label={formatPaisa(value)}
    >
      <span aria-hidden className={cx('mr-1 font-medium text-ink-subtle', symbolClassName)}>
        Rs
      </span>
      <span aria-hidden>{text}</span>
    </span>
  );
}
