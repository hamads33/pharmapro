import { ArrowLeft, ClipboardList, FileDown, Printer, Trash2 } from 'lucide-react';
import { useState, useEffect } from 'react';
import type { ProductDetail } from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { PageHeader } from '../../components/PageHeader';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { productTitle } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { ProductPicker } from '../shared/ProductPicker';
import { SupplierEditor } from '../suppliers/SuppliersPage';

type Line = { product: ProductDetail; unitId: string; quantity: string };
type Draft = { supplierId: string; lines: Line[]; notes: string };
const drafts = new Map<string, Draft>();
const blank: Draft = { supplierId: '', lines: [], notes: '' };
const field =
  'h-10 rounded-xl border border-line-strong bg-surface px-3 text-sm text-ink focus:ring-2 focus:ring-ink';
function pack(u: ProductDetail['units'][number]) {
  return u.label + (u.baseUnitsPerUnit > 1 ? ' × ' + u.baseUnitsPerUnit : '');
}
export function DemandForm({ onBack }: { onBack: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const suppliers = useIpcQuery('listSuppliers', { query: '', includeInactive: false });
  const [draft, set] = useState(() => drafts.get(user.id) ?? blank);
  useEffect(() => {
    drafts.set(user.id, draft);
  }, [draft, user.id]);
  const { lines, notes, supplierId } = draft;
  const supplier = suppliers.data?.items.find((s) => s.id === supplierId);
  const [editor, setEditor] = useState(false);
  const [clear, setClear] = useState(false);
  const [width, setWidth] = useState<'58' | '80'>('80');
  const [busy, setBusy] = useState(false);
  const problem = !supplier
    ? 'Select a supplier to continue.'
    : !lines.length
      ? 'Add at least one item.'
      : lines.some((l) => !/^\d{1,6}$/.test(l.quantity) || Number(l.quantity) < 1)
        ? 'Enter whole quantities from 1 to 999,999.'
        : '';
  function change(i: number, patch: Partial<Line>) {
    set((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  }
  async function output(format: 'pdf' | '58' | '80') {
    if (problem || busy) return;
    setBusy(true);
    try {
      const r = await call('exportDocument', {
        kind: 'demand',
        demand: {
          supplierId,
          notes,
          format,
          lines: lines.map((l) => ({
            productId: l.product.id,
            unitId: l.unitId,
            quantity: Number(l.quantity),
          })),
        },
      });
      if (!r.ok) toast('error', r.error.message);
      else if (r.data.printed || r.data.path)
        toast('ok', r.data.printed ? 'Demand sent to printer' : 'Demand PDF saved');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Supplier demand"
        description="Request stock without posting a purchase. Your draft stays here until the app closes."
        actions={
          <Button icon={<ArrowLeft className="size-4" />} onClick={onBack}>
            Purchases
          </Button>
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(250px,30%)] gap-4 px-5 pb-4">
        <div className="flex min-h-0 flex-col gap-3">
          <div className="rounded-2xl border border-line bg-surface p-4">
            <div className="mb-3 flex items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold">
                Supplier
                <select
                  className={field}
                  value={supplierId}
                  onChange={(e) => set({ ...draft, supplierId: e.target.value })}
                >
                  <option value="">Choose supplier</option>
                  {suppliers.data?.items.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="ghost" onClick={() => setEditor(true)}>
                + New supplier
              </Button>
            </div>
            <ProductPicker
              placeholder="Scan barcode or search medicines"
              onPick={(product, id) => {
                const unitId =
                  id ??
                  [...product.units].sort((a, b) => b.baseUnitsPerUnit - a.baseUnitsPerUnit)[0]!.id;
                set((d) => {
                  const existing = d.lines.find((l) => l.unitId === unitId);
                  if (existing)
                    return {
                      ...d,
                      lines: d.lines.map((l) =>
                        l === existing ? { ...l, quantity: String(Number(l.quantity) + 1) } : l,
                      ),
                    };
                  if (d.lines.length >= 200) return d;
                  return { ...d, lines: [{ product, unitId, quantity: '1' }, ...d.lines] };
                });
              }}
            />
            {lines.length >= 200 && (
              <p>200 lines reached. Start another demand for additional items.</p>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto rounded-2xl border border-line bg-surface">
            <div className="sticky top-0 flex items-center justify-between border-b border-line bg-surface px-4 py-2">
              <strong>Items · {lines.length}</strong>
              <Button
                size="sm"
                variant="ghost"
                disabled={!lines.length && !notes && !supplierId}
                onClick={() => setClear(true)}
              >
                Clear draft
              </Button>
            </div>
            {!lines.length && (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-ink-subtle">
                <ClipboardList className="size-8" />
                <strong className="text-base text-ink">What do you need?</strong>Search above to add
                your first item. Scan again to increase quantity.
              </div>
            )}
            {lines.map((l, i) => (
              <div
                key={l.product.id + '-' + l.unitId}
                className="grid grid-cols-[minmax(0,1fr)_28%_19%_36px] items-center gap-2 border-b border-line px-3 py-3"
              >
                <div className="break-words text-sm font-semibold">
                  {productTitle(l.product)}
                  <div className="text-xs font-normal text-ink-muted">
                    {[l.product.dosageForm, l.product.manufacturer].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <label className="flex flex-col gap-1 text-xs text-ink-muted">
                  Pack
                  <select
                    className={field}
                    value={l.unitId}
                    onChange={(e) => change(i, { unitId: e.target.value })}
                  >
                    {l.product.units.map((u) => (
                      <option
                        key={u.id}
                        value={u.id}
                        disabled={lines.some((other) => other !== l && other.unitId === u.id)}
                      >
                        {pack(u)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-ink-muted">
                  Quantity
                  <input
                    className={field + ' w-full text-right font-semibold tabular-nums'}
                    inputMode="numeric"
                    maxLength={6}
                    onFocus={(e) => e.target.select()}
                    value={l.quantity}
                    onChange={(e) => {
                      if (/^\d*$/.test(e.target.value)) change(i, { quantity: e.target.value });
                    }}
                  />
                </label>
                <button
                  className="mt-4 rounded-lg p-2 text-ink-muted hover:bg-surface-muted hover:text-danger-700"
                  aria-label={'Remove ' + productTitle(l.product)}
                  onClick={() => set({ ...draft, lines: lines.filter((x) => x !== l) })}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
        <aside className="flex min-h-0 flex-col gap-2 overflow-auto rounded-2xl border border-line bg-surface p-3">
          <strong>Demand preview · {lines.length}</strong>
          <div className="min-h-20 flex-1 overflow-auto rounded-xl bg-surface-muted p-2 text-sm">
            <div className="mb-2 border-b border-dashed border-line-strong pb-2 font-semibold">
              {supplier?.name || 'Choose supplier'}
            </div>
            {lines.map((l) => (
              <div key={l.unitId} className="flex justify-between gap-2 py-1">
                <span>
                  {productTitle(l.product)}
                  <small className="block text-ink-muted">
                    {pack(l.product.units.find((u) => u.id === l.unitId)!)}
                  </small>
                </span>
                <strong>{l.quantity || '—'}</strong>
              </div>
            ))}
            {!lines.length && <span className="text-ink-muted">Your items will appear here.</span>}
          </div>
          <label className="flex flex-col gap-1 text-sm">
            Supplier notes
            <textarea
              className={field + ' min-h-12 py-1'}
              placeholder="Delivery instructions (optional)"
              value={notes}
              maxLength={400}
              onChange={(e) => set({ ...draft, notes: e.target.value })}
            />
          </label>
          <div className="flex items-center justify-between gap-2 text-sm">
            Paper
            <div className="flex rounded-xl bg-surface-muted p-1">
              {(['58', '80'] as const).map((w) => (
                <Button
                  key={w}
                  aria-pressed={width === w}
                  size="sm"
                  variant={width === w ? 'primary' : 'ghost'}
                  onClick={() => setWidth(w)}
                >
                  {w} mm
                </Button>
              ))}
            </div>
          </div>
          <p className="text-xs text-ink-muted" role="status">
            {problem || 'Match paper in printer settings.'}
          </p>
          <Button
            variant="primary"
            disabled={!!problem || busy}
            icon={<Printer className="size-4" />}
            onClick={() => void output(width)}
          >
            Print demand
          </Button>
          <Button
            disabled={!!problem || busy}
            icon={<FileDown className="size-4" />}
            onClick={() => void output('pdf')}
          >
            Save A4 PDF
          </Button>
        </aside>
      </div>
      {editor && (
        <SupplierEditor
          open
          supplier={null}
          readOnly={false}
          onClose={() => setEditor(false)}
          onSaved={(s) => {
            suppliers.reload();
            set({ ...draft, supplierId: s.id });
            setEditor(false);
          }}
        />
      )}
      <Dialog
        open={clear}
        title="Clear this demand?"
        onClose={() => setClear(false)}
        footer={
          <>
            <Button onClick={() => setClear(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                set(blank);
                setClear(false);
              }}
            >
              Clear demand
            </Button>
          </>
        }
      >
        This removes all items and notes from this draft.
      </Dialog>
    </div>
  );
}
