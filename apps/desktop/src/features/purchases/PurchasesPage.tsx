import { DemandHistory } from './DemandHistory';
import type { SavedDemand } from '@pharmapro/contracts';
import { DemandForm } from './DemandForm';
import { ClipboardList, PackagePlus, Plus } from 'lucide-react';
import { useState } from 'react';
import type { PurchaseDetail } from '@pharmapro/contracts';
import { formatExpiry, formatPaisa, paisa } from '@pharmapro/domain';
import { AdminOnly } from '../../components/AdminOnly';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { ListTable, SearchBox } from '../../components/ListTable';
import { PageHeader } from '../../components/PageHeader';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { formatDate, formatDateTime } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { PurchaseForm } from './PurchaseForm';

export function PurchasesPage() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [current, select] = useState<SavedDemand | null>(null);
  const [mode, setMode] = useState<'list' | 'new' | 'history' | 'demand'>('list');
  const [query, setQuery] = useState('');
  const list = useIpcQuery('listPurchases', { query, limit: 200 }, { debounceMs: query ? 150 : 0 });
  const [detail, setDetail] = useState<PurchaseDetail | null>(null);

  const showHistory = (d: SavedDemand | null) => {
    select(d);
    setMode('history');
  };
  if (mode === 'history' && isAdmin)
    return <DemandHistory initial={current} onBack={() => setMode('list')} />;
  if (mode === 'demand' && isAdmin)
    return <DemandForm onSaved={showHistory} onBack={() => setMode('list')} />;
  if (mode === 'new' && isAdmin) {
    return (
      <PurchaseForm
        onBack={() => setMode('list')}
        onPosted={(p) => {
          setMode('list');
          list.reload();
          setDetail(p);
        }}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Purchases"
        description="Only posted purchases add stock. Posted invoices cannot be edited."
        actions={
          <AdminOnly>
            <Button variant="ghost" onClick={() => showHistory(null)}>
              Demand history
            </Button>
            <Button icon={<ClipboardList className="size-4" />} onClick={() => setMode('demand')}>
              New demand
            </Button>
            <Button
              variant="primary"
              icon={<Plus aria-hidden className="size-4" />}
              onClick={() => setMode('new')}
            >
              New purchase
            </Button>
          </AdminOnly>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-4">
        <SearchBox
          label="Search purchases"
          value={query}
          onChange={setQuery}
          placeholder="Search supplier or invoice number"
        />
        <ListTable
          caption="Posted purchases"
          total={list.data?.total}
          rows={list.data?.items ?? []}
          rowKey={(p) => p.id}
          rowLabel={(p) => `Invoice ${p.supplierInvoiceNo} from ${p.supplierName}`}
          loading={list.status === 'loading' && !list.data}
          onOpen={async (p) => {
            const r = await call('getPurchase', { id: p.id });
            if (r.ok) setDetail(r.data);
            else toast('warn', r.error.message);
          }}
          columns={[
            {
              key: 'date',
              header: 'Invoice date',
              width: '8.5rem',
              render: (p) => formatDate(p.invoiceDate),
            },
            {
              key: 'supplier',
              header: 'Supplier',
              render: (p) => <span className="font-semibold text-ink">{p.supplierName}</span>,
            },
            {
              key: 'invoice',
              header: 'Invoice no.',
              width: '10rem',
              render: (p) => <span className="tabular">{p.supplierInvoiceNo}</span>,
            },
            {
              key: 'lines',
              header: 'Lines',
              width: '5rem',
              align: 'right',
              render: (p) => p.lineCount,
            },
            {
              key: 'total',
              header: 'Total cost',
              width: '9rem',
              align: 'right',
              render: (p) =>
                p.totalCostPaisa === null ? '—' : formatPaisa(paisa(p.totalCostPaisa)),
            },
            {
              key: 'by',
              header: 'Posted',
              width: '12rem',
              hideBelow: 'lg',
              render: (p) => (
                <span className="text-[13px] text-ink-muted">
                  {p.postedByName} · {formatDateTime(p.postedAt)}
                </span>
              ),
            },
          ]}
          empty={
            <EmptyState
              icon={<PackagePlus aria-hidden />}
              title={query ? 'No purchases match' : 'No purchases posted yet'}
              action={
                isAdmin && !query ? (
                  <Button
                    variant="primary"
                    icon={<Plus aria-hidden className="size-4" />}
                    onClick={() => setMode('new')}
                  >
                    Enter a purchase
                  </Button>
                ) : undefined
              }
            >
              {query
                ? 'Try a different search.'
                : 'Enter supplier invoices here to add stock with batch and expiry.'}
            </EmptyState>
          }
        />
      </div>
      <PurchaseDetailSheet purchase={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

function PurchaseDetailSheet({
  purchase,
  onClose,
}: {
  purchase: PurchaseDetail | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={purchase !== null}
      onClose={onClose}
      variant="sheet"
      width="max-w-[48rem]"
      title={purchase ? `Invoice ${purchase.supplierInvoiceNo}` : 'Purchase'}
      description={
        purchase
          ? `${purchase.supplierName} · invoice date ${formatDate(purchase.invoiceDate)} · posted by ${purchase.postedByName}, ${formatDateTime(purchase.postedAt)}`
          : undefined
      }
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {purchase && (
        <div className="space-y-3">
          <table className="w-full table-fixed text-sm">
            <caption className="sr-only">Purchase lines</caption>
            <thead className="border-b border-line text-xs font-semibold text-ink-subtle uppercase">
              <tr>
                <th className="w-8 py-1.5 text-left">#</th>
                <th className="py-1.5 text-left">Medicine</th>
                <th className="w-32 py-1.5 text-left">Batch / expiry</th>
                <th className="w-32 py-1.5 text-right">Quantity</th>
                <th className="w-28 py-1.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {purchase.lines.map((l) => (
                <tr key={l.lineNo} className="border-b border-line align-top">
                  <td className="py-2 text-ink-subtle tabular">{l.lineNo}</td>
                  <td className="py-2">
                    <p className="font-semibold">{l.productName}</p>
                    <p className="text-xs text-ink-subtle tabular">
                      {l.unitCostPaisa === null ? '—' : formatPaisa(paisa(l.unitCostPaisa))} per{' '}
                      {l.unitLabel.toLowerCase()}
                    </p>
                  </td>
                  <td className="py-2 tabular">
                    {l.batchNo}
                    <span className="block text-xs text-ink-subtle">
                      exp {formatExpiry(l.expiryDate)}
                    </span>
                  </td>
                  <td className="py-2 text-right tabular">
                    {l.quantity} {l.unitLabel}
                    <span className="block text-xs text-ink-subtle">
                      {l.baseQuantity.toLocaleString('en-US')} {l.baseUnitPlural}
                    </span>
                  </td>
                  <td className="py-2 text-right font-semibold tabular">
                    {l.lineCostPaisa === null ? '—' : formatPaisa(paisa(l.lineCostPaisa))}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} className="pt-3 text-right font-semibold">
                  Total cost
                </td>
                <td className="pt-3 text-right text-base font-bold tabular">
                  {purchase.totalCostPaisa === null
                    ? '—'
                    : formatPaisa(paisa(purchase.totalCostPaisa))}
                </td>
              </tr>
            </tfoot>
          </table>
          {purchase.notes && (
            <p className="rounded-md bg-surface-muted px-3 py-2 text-[13px] text-ink-muted">
              {purchase.notes}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
