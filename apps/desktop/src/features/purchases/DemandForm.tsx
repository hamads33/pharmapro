import { ArrowLeft, PencilLine, ClipboardList, FileDown, Printer, Trash2 } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import type { SavedDemand, ProductDetail } from '@pharmapro/contracts';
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

type Line =
  | { product: ProductDetail; unitId: string; quantity: string }
  | { product: null; unitId: string; name: string; unit: string; quantity: string };
function title(l: Line) {
  return l.product ? productTitle(l.product) : l.name.trim() || 'Unnamed item';
}
type Draft = { supplierId: string; lines: Line[]; notes: string };
const drafts = new Map<string, Draft>();
const blank: Draft = { supplierId: '', lines: [], notes: '' };
const field =
  'h-10 rounded-xl border border-line-strong bg-surface px-3 text-sm text-ink focus:ring-2 focus:ring-ink';
function pack(u: ProductDetail['units'][number]) {
  return u.label + (u.baseUnitsPerUnit > 1 ? ' × ' + u.baseUnitsPerUnit : '');
}
export function DemandForm({
  onBack,
  saved,
  onSaved,
}: {
  onBack: () => void;
  saved?: SavedDemand;
  onSaved: (d: SavedDemand) => void;
}) {
  const [id] = useState(() => saved?.id ?? crypto.randomUUID());
  const [discard, confirmDiscard] = useState(false);
  const { user } = useAuth();
  const toast = useToast();
  const search = useRef<HTMLInputElement>(null);
  const [pickerKey, resetPicker] = useState(0);
  function manual() {
    if (lines.length >= 200) return;
    const name = search.current?.value.trim() || '';
    if (name.length > 160) {
      toast('warn', 'Shorten the item name to 160 characters.');
      return;
    }
    const row: Line = { product: null, unitId: crypto.randomUUID(), name, unit: '', quantity: '1' };
    set((d) => ({ ...d, lines: [row, ...d.lines] }));
    resetPicker((k) => k + 1);
  }
  const suppliers = useIpcQuery('listSuppliers', { query: '', includeInactive: false });
  const [initial] = useState<Draft>(() =>
    saved
      ? {
          supplierId: saved.supplierId,
          notes: saved.notes,
          lines: saved.lines.map((l) => ({
            unitId: crypto.randomUUID(),
            product: null,
            name: l.item,
            unit: l.unit,
            quantity: String(l.quantity),
          })),
        }
      : (drafts.get(user.id) ?? blank),
  );
  const [draft, set] = useState(initial);
  const dirty = JSON.stringify(initial) !== JSON.stringify(draft);
  useEffect(() => {
    if (!saved) drafts.set(user.id, draft);
  }, [draft, user.id, saved]);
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
      : lines.some((l) => !l.product && !l.name.trim())
        ? 'Enter a name for each manual item.'
        : lines.some((l) => !/^\d{1,6}$/.test(l.quantity) || Number(l.quantity) < 1)
          ? 'Enter whole quantities from 1 to 999,999.'
          : '';
  function change(
    i: number,
    patch: { quantity?: string; unitId?: string; name?: string; unit?: string },
  ) {
    set((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  }
  async function output(format: 'pdf' | '58' | '80' | 'save') {
    if (problem || busy) return;
    setBusy(true);
    try {
      const demand = {
        supplierId,
        notes,
        format: format === 'save' ? ('pdf' as const) : format,
        lines: lines.map((l) =>
          !l.product
            ? { name: l.name.trim(), unit: l.unit.trim(), quantity: Number(l.quantity) }
            : {
                productId: l.product.id,
                unitId: l.unitId,
                quantity: Number(l.quantity),
              },
        ),
      };
      if (format === 'save') {
        const result = await call('saveDemand', { ...demand, id, revision: saved?.revision ?? 0 });
        if (!result.ok) {
          toast('error', result.error.message);
          return;
        }
        if (!saved) drafts.delete(user.id);
        toast('ok', saved ? 'Demand updated' : 'Demand saved');
        onSaved(result.data);
        return;
      }
      const r = await call('exportDocument', { kind: 'demand', demand });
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
        title={saved ? 'Edit demand' : 'Supplier demand'}
        description={
          saved
            ? 'Changes update this demand only. Stock stays unchanged.'
            : 'Save to demand history for later. Printing alone does not save a demand.'
        }
        actions={
          <>
            <Button
              disabled={busy}
              icon={<ArrowLeft className="size-4" />}
              onClick={() => (saved && dirty ? confirmDiscard(true) : onBack())}
            >
              {saved ? 'History' : 'Purchases'}
            </Button>
            <Button
              variant="primary"
              disabled={busy || !!problem || (!!saved && !dirty)}
              onClick={() => void output('save')}
            >
              {saved ? 'Save changes' : 'Save demand'}
            </Button>
          </>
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
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <ProductPicker
                  key={pickerKey}
                  inputRef={search}
                  placeholder="Scan barcode or search medicines"
                  onPick={(product, id) => {
                    const unitId =
                      id ??
                      [...product.units].sort((a, b) => b.baseUnitsPerUnit - a.baseUnitsPerUnit)[0]!
                        .id;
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
              </div>
              <Button
                className="h-11"
                disabled={lines.length >= 200}
                onClick={manual}
                icon={<PencilLine className="size-4" />}
              >
                Type item
              </Button>
            </div>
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
                <strong className="text-base text-ink">What do you need?</strong>Scan a pack, search
                the catalog, or choose “Type item” for anything else.
              </div>
            )}
            {lines.map((l, i) => (
              <div
                key={l.unitId}
                className="grid grid-cols-[minmax(0,1fr)_28%_19%_36px] items-center gap-2 border-b border-line px-3 py-3"
              >
                {!l.product ? (
                  <>
                    <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-muted">
                      {saved ? 'Item name' : 'Item name · manual'}
                      <input
                        autoFocus
                        onFocus={(e) => e.target.select()}
                        className={field + ' w-full font-semibold'}
                        maxLength={480}
                        value={l.name}
                        placeholder="e.g. Cotton rolls 100 g"
                        onChange={(e) => change(i, { name: e.target.value })}
                      />
                    </label>
                    <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-muted">
                      Pack or unit
                      <input
                        className={field + ' w-full'}
                        maxLength={96}
                        placeholder="Piece"
                        value={l.unit}
                        onChange={(e) => change(i, { unit: e.target.value })}
                      />
                    </label>
                  </>
                ) : (
                  <>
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
                  </>
                )}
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
                  aria-label={'Remove ' + title(l)}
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
                <span className="min-w-0 break-words">
                  {title(l)}
                  <small className="block text-ink-muted">
                    {l.product
                      ? pack(l.product.units.find((u) => u.id === l.unitId)!)
                      : l.unit.trim() || 'Piece'}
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
      <Dialog
        open={discard}
        onClose={() => confirmDiscard(false)}
        title="Discard unsaved changes?"
        footer={
          <>
            <Button onClick={() => confirmDiscard(false)}>Keep editing</Button>
            <Button variant="danger" onClick={onBack}>
              Discard changes
            </Button>
          </>
        }
      >
        The saved demand will stay as it was.
      </Dialog>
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
