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
            <span className="inline-flex h-6 items-center text-[13px] font-medium text-warn-700">
              Not yet implemented
            </span>
            <MilestoneTag milestone={milestone} />
          </>
        }
        actions={actions}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="max-w-6xl space-y-4 pr-6 pb-5 pl-5">{children}</div>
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
      className="h-10 w-72 max-w-full rounded-full border border-line-strong bg-surface px-4 text-sm placeholder:text-ink-disabled disabled:cursor-not-allowed"
    />
  );
}

export function FilterTabs({ tabs }: { tabs: string[] }) {
  return (
    <div
      role="tablist"
      aria-label="Filters"
      className="flex rounded-full border border-line-strong bg-surface p-1"
    >
      {tabs.map((t, i) => (
        <button
          key={t}
          role="tab"
          aria-selected={i === 0}
          disabled={i !== 0}
          className={
            i === 0
              ? 'h-8 rounded-full bg-night px-4 text-[13px] font-medium text-on-night'
              : 'h-8 rounded-full px-4 text-[13px] font-medium text-ink-subtle disabled:cursor-not-allowed'
          }
        >
          {t}
        </button>
      ))}
    </div>
  );
}
