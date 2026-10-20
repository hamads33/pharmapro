import { ReceiptText, Undo2 } from 'lucide-react';
import { Button } from '../components/Button';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { Notice } from '../components/Notice';
import { DisabledSearch, FilterTabs, ModulePage, Toolbar } from './ModulePage';

export function SalesPage() {
  return (
    <ModulePage
      title="Sales history"
      milestone="M2"
      description="Find a past bill by receipt number, date or medicine, view its saved snapshot, and reprint the receipt."
    >
      <Toolbar>
        <DisabledSearch placeholder="Receipt number or medicine" />
        <FilterTabs tabs={['Today', 'Yesterday', 'Last 7 days', 'Custom']} />
      </Toolbar>
      <DataTable
        caption="Sales"
        columns={[
          { key: 'no', header: 'Receipt', width: '9rem' },
          { key: 'time', header: 'Date & time', width: '11rem' },
          { key: 'items', header: 'Items' },
          { key: 'cashier', header: 'Cashier', width: '9rem' },
          { key: 'print', header: 'Receipt', width: '8rem' },
          { key: 'total', header: 'Total', align: 'right', width: '8rem' },
        ]}
        rows={[]}
        empty={
          <EmptyState icon={<ReceiptText aria-hidden />} title="No sales recorded">
            This workstation has not saved any sales. Completed bills appear here once checkout is
            built (M2); the checkout preview never creates entries.
          </EmptyState>
        }
      />
    </ModulePage>
  );
}

export function ReturnsPage() {
  return (
    <ModulePage
      title="Returns"
      milestone="M2"
      description="Refunds always start from the original sale. A return is a new record; the original bill is never edited."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-[15px] font-semibold">1. Find the original sale</h2>
          <div className="mt-3 flex gap-2">
            <DisabledSearch placeholder="Scan or type receipt number" />
            <Button variant="secondary" disabled>
              Find sale
            </Button>
          </div>
          <EmptyState icon={<Undo2 aria-hidden />} title="No sale selected" className="py-8">
            Then choose lines and quantities to return. Stock goes back to the original batch.
          </EmptyState>
        </section>
        <aside className="space-y-3">
          <Notice tone="warning" title="Authorization required">
            Refunds will need an authorized user and a reason. Acceptance rules are pending decision
            D-10.
          </Notice>
          <Button variant="primary" size="lg" className="w-full" disabled>
            Issue refund
          </Button>
        </aside>
      </div>
    </ModulePage>
  );
}
