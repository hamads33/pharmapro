import { ArrowLeft, FileDown, Pencil, Printer } from 'lucide-react';
import { useState } from 'react';
import type { SavedDemand } from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/PageHeader';
import { useToast } from '../../components/Toast';
import { call } from '../../lib/bridge';
import { formatDateTime } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { DemandForm } from './DemandForm';

export function DemandHistory({
  initial,
  onBack,
}: {
  initial: SavedDemand | null;
  onBack: () => void;
}) {
  const [supplierId, filter] = useState(initial?.supplierId ?? '');
  const [query, search] = useState('');
  const [offset, page] = useState(0);
  const [detail, select] = useState(initial);
  const [editing, edit] = useState(false);
  const [paper, width] = useState<'58' | '80'>('80');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const suppliers = useIpcQuery('listSuppliers', { query: '', includeInactive: true });
  const list = useIpcQuery(
    'listDemands',
    { ...(supplierId ? { supplierId } : {}), query, offset },
    { debounceMs: query ? 150 : 0 },
  );
  const total = list.data?.total ?? 0;
  function reset() {
    page(0);
    select(null);
  }
  async function open(id: string) {
    setBusy(true);
    try {
      const result = await call('getDemand', { id });
      if (result.ok) select(result.data);
      else toast('error', result.error.message);
    } finally {
      setBusy(false);
    }
  }
  async function output(format: 'pdf' | '58' | '80') {
    if (!detail || busy) return;
    setBusy(true);
    try {
      const result = await call('exportDocument', {
        kind: 'demand',
        savedDemand: { id: detail.id, revision: detail.revision, format },
      });
      if (!result.ok) toast('error', result.error.message);
      else if (result.data.path || result.data.printed)
        toast('ok', result.data.printed ? 'Demand sent to printer' : 'Demand PDF saved');
    } finally {
      setBusy(false);
    }
  }
  if (editing && detail)
    return (
      <DemandForm
        saved={detail}
        onBack={() => edit(false)}
        onSaved={(d) => {
          select(d);
          filter(d.supplierId);
          search('');
          page(0);
          edit(false);
          list.reload();
        }}
      />
    );
  const field = 'h-10 w-full rounded-xl border border-line-strong bg-surface px-3 text-sm';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Demand history"
        description="Review saved requests by supplier. Most recently updated first."
        actions={
          <Button icon={<ArrowLeft className="size-4" />} onClick={onBack}>
            Purchases
          </Button>
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-[38%_minmax(0,1fr)] gap-4 px-5 pb-4">
        <section className="flex min-h-0 flex-col gap-2">
          <select
            className={field}
            aria-label="Filter by supplier"
            disabled={busy}
            value={supplierId}
            onChange={(e) => {
              filter(e.target.value);
              reset();
            }}
          >
            <option value="">All suppliers</option>
            {suppliers.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.isActive ? '' : ' (inactive)'}
              </option>
            ))}
          </select>
          <input
            className={field}
            type="search"
            aria-label="Search demands"
            placeholder="Search supplier, item or notes"
            disabled={busy}
            maxLength={100}
            value={query}
            onChange={(e) => {
              search(e.target.value);
              reset();
            }}
          />
          <div className="min-h-0 flex-1 overflow-auto rounded-2xl border border-line bg-surface">
            {list.status === 'error' ? (
              <p role="alert" className="p-4">
                {list.error.message}
              </p>
            ) : list.status === 'loading' ? (
              <p className="p-4">Loading demands…</p>
            ) : !total ? (
              <p className="p-4 text-sm">
                {query || supplierId
                  ? 'No demands match these filters.'
                  : 'No saved demands yet. Open New demand in Purchases to create one.'}
              </p>
            ) : (
              list.data.items.map((d) => (
                <button
                  type="button"
                  disabled={busy}
                  key={d.id}
                  aria-pressed={detail?.id === d.id}
                  className="block w-full border-b border-line p-3 text-left text-sm hover:bg-surface-muted aria-pressed:bg-night aria-pressed:text-on-night"
                  onClick={() => void open(d.id)}
                >
                  <strong className="block truncate">{d.supplierName}</strong>
                  <span className="block truncate">
                    {d.firstItem}
                    {d.lineCount > 1 ? ' + ' + (d.lineCount - 1) + ' more' : ''}
                  </span>
                  <span className="mt-1 block text-xs opacity-80">
                    {formatDateTime(d.updatedAt)} · #{d.id.slice(0, 8)}
                  </span>
                </button>
              ))
            )}
          </div>
          <div className="flex items-center justify-between text-xs">
            <Button
              size="sm"
              disabled={busy || !offset}
              onClick={() => {
                page(offset - 30);
                select(null);
              }}
            >
              Previous
            </Button>
            {total ? offset + 1 + '–' + Math.min(offset + 30, total) + ' of ' + total : '0 results'}
            <Button
              size="sm"
              disabled={busy || offset + 30 >= total}
              onClick={() => {
                page(offset + 30);
                select(null);
              }}
            >
              Next
            </Button>
          </div>
        </section>
        <section className="flex min-h-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
          {!detail ? (
            <div className="m-auto text-center text-sm text-ink-muted">
              <strong className="block text-lg text-ink">Select a demand</strong>Review items, edit
              quantities or print another copy.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-xl font-semibold">{detail.supplierName}</h2>
                  <div className="text-xs text-ink-muted">
                    #{detail.id.slice(0, 8)} · Created {formatDateTime(detail.createdAt)} · Version{' '}
                    {detail.revision}
                  </div>
                </div>
                <Button
                  disabled={busy}
                  icon={<Pencil className="size-4" />}
                  onClick={() => edit(true)}
                >
                  Edit demand
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full table-fixed text-left text-sm">
                  <thead className="sticky top-0 bg-surface-muted">
                    <tr>
                      <th className="w-1/2 p-2">Item</th>
                      <th className="w-1/3 p-2">Pack</th>
                      <th className="p-2 text-right">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.lines.map((l, i) => (
                      <tr key={i} className="border-b border-line">
                        <td className="break-words p-2">{l.item}</td>
                        <td className="break-words p-2">{l.unit}</td>
                        <td className="p-2 text-right font-semibold">{l.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {detail.notes && (
                  <p className="mt-3 whitespace-pre-wrap break-words rounded-xl bg-surface-muted p-3 text-sm">
                    <strong className="block">Supplier notes</strong>
                    {detail.notes}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Paper width"
                  className="h-10 rounded-xl border border-line-strong px-2 text-sm"
                  value={paper}
                  onChange={(e) => width(e.target.value === '58' ? '58' : '80')}
                >
                  <option value="58">58 mm</option>
                  <option value="80">80 mm</option>
                </select>
                <Button
                  disabled={busy}
                  variant="primary"
                  icon={<Printer className="size-4" />}
                  onClick={() => void output(paper)}
                >
                  Reprint
                </Button>
                <Button
                  disabled={busy}
                  icon={<FileDown className="size-4" />}
                  onClick={() => void output('pdf')}
                >
                  Export PDF
                </Button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
