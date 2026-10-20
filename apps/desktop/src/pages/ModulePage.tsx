import type { ReactNode } from 'react';
import { MilestoneTag } from '../components/PreviewBadge';
import { PageHeader } from '../components/PageHeader';

/** Consistent frame for sections that are designed but not yet implemented. */
export function ModulePage({
  title,
  description,
  milestone,
  actions,
  children,
}: {
  title: string;
  description: string;
  milestone: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title={title}
        description={description}
        badges={
          <>
            <span className="inline-flex h-6 items-center rounded-md border border-warn-200 bg-warn-50 px-2 text-xs font-semibold text-warn-700">
              Not yet implemented
            </span>
            <MilestoneTag milestone={milestone} />
          </>
        }
        actions={actions}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl space-y-4 px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

export function DisabledSearch({ placeholder }: { placeholder: string }) {
  return (
    <input
      aria-label={placeholder}
      disabled
      placeholder={placeholder}
      className="h-9 w-72 max-w-full rounded-md border border-line-strong bg-surface-muted px-3 text-sm placeholder:text-ink-disabled disabled:cursor-not-allowed"
    />
  );
}

export function FilterTabs({ tabs }: { tabs: string[] }) {
  return (
    <div role="tablist" aria-label="Filters" className="flex rounded-lg bg-surface-sunken p-0.5">
      {tabs.map((t, i) => (
        <button
          key={t}
          role="tab"
          aria-selected={i === 0}
          disabled={i !== 0}
          className={
            i === 0
              ? 'h-8 rounded-md bg-surface px-3 text-[13px] font-medium text-ink shadow-sm'
              : 'h-8 rounded-md px-3 text-[13px] font-medium text-ink-subtle disabled:cursor-not-allowed'
          }
        >
          {t}
        </button>
      ))}
    </div>
  );
}
