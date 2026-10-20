import type { IntegrationState } from '@pharmapro/contracts';
import { cx } from '../lib/cx';

export type IndicatorState = IntegrationState | 'checking';

const dotStyles: Record<IndicatorState, string> = {
  // Shape differs as well as colour so state is not conveyed by colour alone.
  not_configured: 'border-[1.5px] border-ink-subtle bg-transparent',
  unverified: 'border-[1.5px] border-warn-600 bg-warn-200',
  ready: 'bg-ok-600',
  error: 'bg-danger-600 ring-2 ring-danger-200',
  checking: 'border-[1.5px] border-dashed border-ink-subtle',
};

export function StatusDot({ state, className }: { state: IndicatorState; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx('inline-block size-2.5 shrink-0 rounded-full', dotStyles[state], className)}
    />
  );
}

export const stateLabel: Record<IndicatorState, string> = {
  not_configured: 'Not set up',
  unverified: 'Not verified',
  ready: 'Ready',
  error: 'Problem',
  checking: 'Checking…',
};

export function StatusIndicator({
  state,
  label,
  detail,
  className,
}: {
  state: IndicatorState;
  label: string;
  detail?: string;
  className?: string;
}) {
  return (
    <span className={cx('inline-flex min-w-0 items-center gap-2', className)} title={detail}>
      <StatusDot state={state} />
      <span className="truncate">{label}</span>
    </span>
  );
}
