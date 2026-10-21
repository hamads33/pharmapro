import { ChartColumn } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { FilterTabs, ModulePage } from './ModulePage';

const KPIS = ['Sales today', 'Bills today', 'Average bill', 'Cash expected in drawer'];

export function ReportsPage() {
  return (
    <ModulePage
      title="Reports"
      milestone="M2B"
      description="Daily totals and stock summaries, calculated from this workstation's saved records."
    >
      <FilterTabs tabs={['Today', 'This week', 'This month']} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {KPIS.map((k) => (
          <div key={k} className="rounded-lg border border-line bg-surface px-4 py-3">
            <p className="text-xs font-medium text-ink-subtle">{k}</p>
            <p
              className="mt-1 text-2xl font-semibold text-ink-disabled"
              aria-label={`${k}: no data`}
            >
              —
            </p>
            <p className="text-xs text-ink-subtle">Report not built yet</p>
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-line bg-surface">
        <EmptyState icon={<ChartColumn aria-hidden />} title="Nothing to report yet">
          Figures appear only from real saved sales. Dashes mean “no data”, not zero.
        </EmptyState>
      </div>
    </ModulePage>
  );
}
