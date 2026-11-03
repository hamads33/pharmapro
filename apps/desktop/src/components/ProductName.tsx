import { displayName } from '@pharmapro/domain';
import { cx } from '../lib/cx';

/**
 * A medicine name as shown everywhere in the app (display only; stored data is unchanged):
 * cleaned name, then optional extra (strength/form) and the pack size as muted text.
 */
export function ProductName({
  raw,
  extra,
  className,
  mutedClassName = 'font-normal text-ink-subtle',
}: {
  raw: string;
  extra?: string;
  className?: string;
  mutedClassName?: string;
}) {
  const d = displayName(raw);
  const e = extra ? displayName(extra) : null;
  const tail = [e?.name ?? '', d.pack ?? e?.pack ?? ''].filter(Boolean).join(' · ');
  return (
    <span className={className} title={raw}>
      {d.name}
      {tail && <span className={cx(mutedClassName)}> {tail}</span>}
    </span>
  );
}
