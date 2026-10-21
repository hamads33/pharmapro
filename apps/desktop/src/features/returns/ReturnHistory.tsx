import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import type { ReturnDetail, ReturnListItem } from '@pharmapro/contracts';
import { RETURN_CONDITION_LABELS, RETURN_REASON_LABELS } from '@pharmapro/contracts';
import { formatExpiry, formatPaisa, paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { ListTable, SearchBox } from '../../components/ListTable';
import { useToast } from '../../components/Toast';
import { call } from '../../lib/bridge';
import { formatDateTime } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { PrintStatusPanel } from '../printing/PrintStatusPanel';

const money = (p: number) => formatPaisa(paisa(p));

export function KindChip({
  kind,
  refundPaisa,
}: {
  kind: ReturnListItem['kind'];
  refundPaisa: number;
}) {
  return kind === 'refund' ? (
    <Chip tone="accent">Cash refund {money(refundPaisa)}</Chip>
  ) : (
    <Chip tone="neutral">No refund</Chip>
  );
}

/** Saved returns (read-only records). */
export function ReturnHistory() {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const list = useIpcQuery('listReturns', { query, limit: 200 }, { debounceMs: query ? 150 : 0 });
  const [detail, setDetail] = useState<ReturnDetail | null>(null);
  const data = list.data;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <SearchBox
          label="Search returns"
          value={query}
          onChange={setQuery}
          placeholder="Return or receipt number"
        />
        {data && (
          <p className="ml-auto text-[13px] text-ink-muted tabular" aria-live="polite">
            <span className="font-semibold text-ink">{data.total}</span>{' '}
            {data.total === 1 ? 'return' : 'returns'} ·{' '}
            <span className="font-semibold text-ink">{money(data.refundedPaisa)}</span> refunded
          </p>
        )}
      </div>
      <ListTable<ReturnListItem>
        caption="Saved returns"
        total={data?.total}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        rowLabel={(r) => `Return ${r.returnNo}`}
        loading={list.status === 'loading' && !data}
        onOpen={async (r) => {
          const d = await call('getReturn', { id: r.id });
          if (d.ok) setDetail(d.data);
          else toast('warn', d.error.message);
        }}
        columns={[
          {
            key: 'no',
            header: 'Return',
            width: '9.5rem',
            render: (r) => <span className="font-semibold text-ink tabular">{r.returnNo}</span>,
          },
          {
            key: 'receipt',
            header: 'Original receipt',
            width: '9.5rem',
            render: (r) => <span className="tabular">{r.originalReceiptNo}</span>,
          },
          {
            key: 'time',
            header: 'Date & time',
            width: '11.5rem',
            hideBelow: 'lg',
            render: (r) => <span className="tabular">{formatDateTime(r.createdAt)}</span>,
          },
          { key: 'reason', header: 'Reason', render: (r) => RETURN_REASON_LABELS[r.reason] },
          {
            key: 'by',
            header: 'Authorised by',
            width: '10rem',
            hideBelow: 'md',
            render: (r) => r.authorizedByName,
          },
          {
            key: 'money',
            header: 'Money',
            width: '10.5rem',
            align: 'right',
            render: (r) => <KindChip kind={r.kind} refundPaisa={r.refundPaisa} />,
          },
        ]}
        empty={
          <EmptyState
            icon={<Undo2 aria-hidden />}
            title={query ? 'No return matches' : 'No returns yet'}
          >
            {query ? 'Check the return or receipt number.' : 'Saved returns appear here.'}
          </EmptyState>
        }
      />
      <ReturnDetailSheet detail={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

export function ReturnDetailSheet({
  detail,
  onClose,
}: {
  detail: ReturnDetail | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={detail !== null}
      onClose={onClose}
      variant="sheet"
      width="max-w-[44rem]"
      title={detail ? `Return ${detail.returnNo}` : 'Return'}
      description={
        detail
          ? `${formatDateTime(detail.createdAt)} · receipt ${detail.originalReceiptNo} · recorded by ${detail.recordedByName}, authorised by ${detail.authorizedByName}`
          : undefined
      }
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {detail && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <KindChip kind={detail.kind} refundPaisa={detail.refundPaisa} />
            <span className="text-[13px] text-ink-muted">
              {RETURN_REASON_LABELS[detail.reason]} — {detail.reasonNote}
            </span>
          </div>
          <section aria-label="Return receipt printing" className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-ink-subtle uppercase">
              Return receipt
            </h3>
            <PrintStatusPanel key={detail.id} saleId={detail.saleId} returnId={detail.id} />
          </section>
          <table className="w-full table-fixed text-sm">
            <caption className="sr-only">Returned lines</caption>
            <thead className="border-b border-line text-xs font-semibold text-ink-subtle uppercase">
              <tr>
                <th className="py-1.5 text-left">Medicine</th>
                <th className="w-40 py-1.5 text-left">Batch · expiry</th>
                <th className="w-24 py-1.5 text-right">Quantity</th>
                <th className="w-24 py-1.5 text-right">Refund</th>
              </tr>
            </thead>
            <tbody>
              {detail.lines.map((l) => (
                <tr key={l.lineNo} className="border-b border-line align-top">
                  <td className="py-2">
                    <p className="font-semibold">{l.productName}</p>
                    <p className="text-xs text-ink-subtle">
                      {RETURN_CONDITION_LABELS[l.condition]} ·{' '}
                      {l.stockAction === 'dispose' ? 'disposed' : 'held for inspection'}
                      {l.serials.length > 0 && ` · serials ${l.serials.join(', ')}`}
                    </p>
                  </td>
                  <td className="py-2 text-[13px] tabular">
                    {l.batches.map((b) => (
                      <span key={b.batchNo} className="block">
                        {b.batchNo} · {formatExpiry(b.expiryDate)}{' '}
                        <span className="text-ink-subtle">
                          ({b.quantityBase} {l.baseUnitPlural})
                        </span>
                      </span>
                    ))}
                  </td>
                  <td className="py-2 text-right tabular">
                    {l.quantity} {l.unitLabel}
                  </td>
                  <td className="py-2 text-right font-semibold tabular">
                    {detail.kind === 'refund' ? money(l.refundPaisa) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ml-auto flex max-w-xs justify-between text-base font-semibold tabular">
            <span>Refunded</span>
            <span>{money(detail.refundPaisa)}</span>
          </p>
        </div>
      )}
    </Dialog>
  );
}
