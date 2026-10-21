import { Undo2 } from 'lucide-react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Notice } from '../components/Notice';
import { DisabledSearch, ModulePage } from './ModulePage';

export function ReturnsPage() {
  return (
    <ModulePage
      title="Returns"
      milestone="M2B"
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
