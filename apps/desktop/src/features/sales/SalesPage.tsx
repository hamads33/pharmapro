import { FileText, QrCode, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import type { PrintJobStatus, SaleDetail, SaleListItem } from '@pharmapro/contracts';
import { formatExpiry, formatPaisa, karachiToday, paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import type { ChipTone } from '../../components/Chip';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { ListTable, SearchBox } from '../../components/ListTable';
import { addDays, PeriodPicker } from '../../components/PeriodPicker';
import type { PeriodValue } from '../../components/PeriodPicker';
import { PageHeader } from '../../components/PageHeader';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { call } from '../../lib/bridge';
import { formatDate, formatDateTime } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { PrintStatusPanel } from '../printing/PrintStatusPanel';

type Preset = 'today' | 'yesterday' | 'week' | 'all';

const printLabel: Record<PrintJobStatus, { tone: ChipTone; label: string }> = {
  pending: { tone: 'warn', label: 'Not printed' },
  processing: { tone: 'accent', label: 'Printing' },
  completed: { tone: 'ok', label: 'Sent to printer' },
  failed: { tone: 'danger', label: 'Print failed' },
  uncertain: { tone: 'danger', label: 'Check paper' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
};

/** Completed sales saved on this computer (SAL-06). Sales are read-only records. */
export function SalesPage() {
  const toast = useToast();
  const [pick, setPick] = useState<PeriodValue<Preset>>({ preset: 'today' });
  const [query, setQuery] = useState('');
  const today = karachiToday(new Date());
  const [dateFrom, dateTo] =
    pick.preset === 'custom'
      ? [pick.from, pick.to]
      : pick.preset === 'today'
        ? [today, today]
        : pick.preset === 'yesterday'
          ? [addDays(today, -1), addDays(today, -1)]
          : pick.preset === 'week'
            ? [addDays(today, -6), today]
            : [null, null];
  const list = useIpcQuery(
    'listSales',
    { query, businessDate: null, dateFrom, dateTo, limit: 200 },
    { debounceMs: query ? 150 : 0 },
  );
  const [detail, setDetail] = useState<SaleDetail | null>(null);
  const attention = useIpcQuery('listPrintJobs', { filter: 'attention', limit: 1 });
  const counts = attention.data?.counts;
  const waiting = counts ? counts.pending + counts.failed + counts.uncertain : 0;
  const data = list.data;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Sales history"
        description="Every completed bill saved on this computer. A sale cannot be edited; reprints are marked copies and refunds are separate returns (see Returns)."
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <PeriodPicker
            presets={[
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'week', label: 'Last 7 days' },
              { id: 'all', label: 'All sales' },
            ]}
            value={pick}
            onChange={setPick}
            today={today}
          />
          <SearchBox
            label="Search sales"
            value={query}
            onChange={setQuery}
            placeholder="Receipt number"
          />
          {data && (
            <p className="ml-auto text-[13px] text-ink-muted tabular" aria-live="polite">
              <span className="font-semibold text-ink">{data.total.toLocaleString('en-US')}</span>{' '}
              {data.total === 1 ? 'sale' : 'sales'} ·{' '}
              <span className="font-semibold text-ink">{formatPaisa(paisa(data.totalPaisa))}</span>{' '}
              cash
            </p>
          )}
        </div>
        {counts && waiting > 0 && (
          <Notice tone="warning" title="Receipts waiting">
            {[
              counts.uncertain > 0 &&
                `${counts.uncertain} may or may not have printed (check the paper)`,
              counts.failed > 0 && `${counts.failed} failed to print`,
              counts.pending > 0 && `${counts.pending} not printed yet`,
            ]
              .filter(Boolean)
              .join(' · ')}
            . Open a sale to print, retry or record what happened. Sales themselves are saved.
          </Notice>
        )}
        <ListTable<SaleListItem>
          caption="Completed sales"
          total={data?.total}
          rows={data?.items ?? []}
          rowKey={(s) => s.id}
          rowLabel={(s) => `Receipt ${s.receiptNo}`}
          loading={list.status === 'loading' && !data}
          onOpen={async (s) => {
            const r = await call('getSale', { id: s.id });
            if (r.ok) setDetail(r.data);
            else toast('warn', r.error.message);
          }}
          columns={[
            {
              key: 'receipt',
              header: 'Receipt',
              width: '9.5rem',
              render: (s) => <span className="font-semibold text-ink tabular">{s.receiptNo}</span>,
            },
            {
              key: 'time',
              header: 'Date & time',
              width: '12rem',
              render: (s) => <span className="tabular">{formatDateTime(s.completedAt)}</span>,
            },
            {
              key: 'lines',
              header: 'Lines',
              width: '5rem',
              align: 'right',
              render: (s) => s.lineCount,
            },
            {
              key: 'cashier',
              header: 'Cashier',
              render: (s) => s.cashierName,
            },
            {
              key: 'print',
              header: 'Receipt print',
              width: '9rem',
              hideBelow: 'lg',
              render: (s) => (
                <Chip tone={printLabel[s.printStatus].tone}>{printLabel[s.printStatus].label}</Chip>
              ),
            },
            {
              key: 'total',
              header: 'Total',
              width: '8.5rem',
              align: 'right',
              render: (s) => (
                <span className="font-semibold tabular">{formatPaisa(paisa(s.totalPaisa))}</span>
              ),
            },
          ]}
          empty={
            <EmptyState
              icon={<ReceiptText aria-hidden />}
              title={
                query
                  ? 'No sale matches that receipt number'
                  : pick.preset === 'today'
                    ? 'No sales today yet'
                    : pick.preset === 'all'
                      ? 'No sales recorded'
                      : 'No sales on these dates'
              }
            >
              {query
                ? 'Check the number on the receipt, or switch to All sales.'
                : 'Completed bills from Checkout appear here as soon as they are saved.'}
            </EmptyState>
          }
        />
      </div>
      <SaleDetailSheet
        sale={detail}
        onClose={() => setDetail(null)}
        onPrintChanged={() => {
          list.reload();
          attention.reload();
        }}
      />
    </div>
  );
}

function SaleDetailSheet({
  sale,
  onClose,
  onPrintChanged,
}: {
  sale: SaleDetail | null;
  onClose: () => void;
  onPrintChanged: () => void;
}) {
  return (
    <Dialog
      open={sale !== null}
      onClose={onClose}
      variant="sheet"
      width="max-w-[46rem]"
      title={sale ? `Receipt ${sale.receiptNo}` : 'Sale'}
      description={
        sale
          ? `${formatDateTime(sale.completedAt)} · cashier ${sale.cashierName} · business date ${formatDate(sale.businessDate)}`
          : undefined
      }
      footer={
        <>
          {sale && (
            <Button
              icon={<FileText aria-hidden className="size-4" />}
              onClick={() => void call('exportDocument', { kind: 'invoice', saleId: sale.id })}
            >
              A4 invoice (PDF)
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      {sale && (
        <div className="space-y-4">
          <section aria-label="Receipt printing" className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-ink-subtle uppercase">
              Receipt printing · paid in cash
            </h3>
            <PrintStatusPanel key={sale.id} saleId={sale.id} onChanged={onPrintChanged} />
          </section>
          {sale.returns.length > 0 && (
            <Notice tone="info" title="Returns against this sale">
              <ul>
                {sale.returns.map((r) => (
                  <li key={r.id} className="tabular">
                    {r.returnNo} · {formatDateTime(r.createdAt)} ·{' '}
                    {r.kind === 'refund'
                      ? `${formatPaisa(paisa(r.refundPaisa))} refunded in cash`
                      : 'no refund'}
                  </li>
                ))}
              </ul>
              <p className="mt-1">The sale below is unchanged; totals are as originally sold.</p>
            </Notice>
          )}
          <table className="w-full table-fixed text-sm">
            <caption className="sr-only">Sale lines</caption>
            <thead className="border-b border-line text-xs font-semibold text-ink-subtle uppercase">
              <tr>
                <th className="w-8 py-1.5 text-left">#</th>
                <th className="py-1.5 text-left">Medicine</th>
                <th className="w-40 py-1.5 text-left">Batch · expiry</th>
                <th className="w-28 py-1.5 text-right">Quantity</th>
                <th className="w-28 py-1.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {sale.lines.map((l) => (
                <tr key={l.lineNo} className="border-b border-line align-top">
                  <td className="py-2 text-ink-subtle tabular">{l.lineNo}</td>
                  <td className="py-2">
                    <p className="font-semibold">{l.productName}</p>
                    <p className="text-xs text-ink-subtle tabular">
                      {formatPaisa(paisa(l.unitPricePaisa))} per {l.unitLabel.toLowerCase()}
                      {l.genericName && ` · ${l.genericName}`}
                    </p>
                    {l.serials.length > 0 && (
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-ink-subtle">
                        <QrCode aria-hidden className="size-3.5" />
                        Serials {l.serials.join(', ')}
                      </p>
                    )}
                  </td>
                  <td className="py-2 text-[13px] tabular">
                    {l.allocations.map((a) => (
                      <span key={a.batchNo} className="block">
                        {a.batchNo} · {formatExpiry(a.expiryDate)}
                        {l.allocations.length > 1 && (
                          <span className="text-ink-subtle">
                            {' '}
                            ({a.quantityBase} {l.baseUnitPlural})
                          </span>
                        )}
                      </span>
                    ))}
                    {l.pinned && <span className="text-xs text-ink-subtle">from 2D scan</span>}
                  </td>
                  <td className="py-2 text-right tabular">
                    {l.quantity} {l.unitLabel}
                    {l.baseQuantity !== l.quantity && (
                      <span className="block text-xs text-ink-subtle">
                        {l.baseQuantity.toLocaleString('en-US')} {l.baseUnitPlural}
                      </span>
                    )}
                    {l.returnedQuantity > 0 && (
                      <Chip tone="warn" className="mt-0.5">
                        {l.returnedQuantity} returned
                      </Chip>
                    )}
                  </td>
                  <td className="py-2 text-right font-semibold tabular">
                    {formatPaisa(paisa(l.lineTotalPaisa))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ml-auto w-full max-w-xs space-y-1 text-sm tabular">
            {[
              ['Subtotal', sale.subtotalPaisa],
              ['Discount', sale.discountPaisa],
              ['Tax', sale.taxPaisa],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between text-ink-muted">
                <dt>{label}</dt>
                <dd>{formatPaisa(paisa(value as number))}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-line pt-1 text-base font-semibold">
              <dt>Total</dt>
              <dd>{formatPaisa(paisa(sale.totalPaisa))}</dd>
            </div>
            <div className="flex justify-between text-ink-muted">
              <dt>Cash received</dt>
              <dd>{formatPaisa(paisa(sale.tenderedPaisa))}</dd>
            </div>
            <div className="flex justify-between text-ink-muted">
              <dt>Change given</dt>
              <dd>{formatPaisa(paisa(sale.changePaisa))}</dd>
            </div>
          </dl>
        </div>
      )}
    </Dialog>
  );
}
