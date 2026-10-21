import { CircleCheck, QrCode, ReceiptText, ShieldCheck, Undo2 } from 'lucide-react';
import { useRef, useState } from 'react';
import type {
  ReturnCondition,
  ReturnDetail,
  ReturnReason,
  ReturnStockAction,
  SaleForReturn,
} from '@pharmapro/contracts';
import { RETURN_CONDITION_LABELS, RETURN_REASON_LABELS } from '@pharmapro/contracts';
import { formatExpiry, formatPaisa, paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState';
import { SearchBox, Segmented } from '../../components/ListTable';
import { Notice } from '../../components/Notice';
import { IntegerInput, SelectField, TextField, useFieldErrors } from '../../components/form';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { formatDateTime } from '../../lib/format';
import { newId } from '../../lib/ids';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { PrintStatusPanel } from '../printing/PrintStatusPanel';

interface LineState {
  quantity: string;
  condition: ReturnCondition;
  stockAction: ReturnStockAction;
  serialCodeIds: string[];
}
const EMPTY_LINE: LineState = {
  quantity: '',
  condition: 'not_inspected',
  stockAction: 'quarantine',
  serialCodeIds: [],
};

const REASONS = Object.entries(RETURN_REASON_LABELS).map(([value, label]) => ({ value, label }));
const CONDITIONS = Object.entries(RETURN_CONDITION_LABELS).map(([value, label]) => ({
  value,
  label,
}));
const STOCK_ACTIONS = [
  { value: 'quarantine', label: 'Hold for inspection' },
  { value: 'dispose', label: 'Dispose now' },
];

const money = (p: number) => formatPaisa(paisa(p));

/**
 * Find receipt → choose items and quantities → reason and condition → administrator
 * authorisation → confirm the amount → save → print the return receipt. One screen, one
 * confirmation. Returned medicine always goes to quarantine (or disposal), never to the shelf.
 */
export function NewReturn({ onSaved }: { onSaved: () => void }) {
  const [sale, setSale] = useState<SaleForReturn | null>(null);
  const [done, setDone] = useState<ReturnDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Re-mounting the form for each sale gives it a fresh return id and empty fields.
  const [formKey, setFormKey] = useState(0);

  const open = async (saleId: string) => {
    setLoadError(null);
    const r = await call('getSaleForReturn', { saleId });
    if (r.ok) {
      setSale(r.data);
      setFormKey((k) => k + 1);
    } else setLoadError(r.error.message);
  };

  if (done)
    return (
      <ReturnSaved
        detail={done}
        onAnother={() => {
          setDone(null);
          setSale(null);
        }}
      />
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {!sale ? (
        <FindReceipt onPick={(id) => void open(id)} error={loadError} />
      ) : (
        <ReturnForm
          key={formKey}
          sale={sale}
          onChangeSale={() => setSale(null)}
          onReload={() => void open(sale.saleId)}
          onSaved={(d) => {
            setDone(d);
            onSaved();
          }}
        />
      )}
    </div>
  );
}

function FindReceipt({
  onPick,
  error,
}: {
  onPick: (saleId: string) => void;
  error: string | null;
}) {
  const [query, setQuery] = useState('');
  const list = useIpcQuery(
    'listSales',
    { query, businessDate: null, limit: 8, offset: 0 },
    { debounceMs: query ? 150 : 0 },
  );
  const items = list.data?.items ?? [];
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="text-[15px] font-semibold">Find the original receipt</h2>
      <p className="mt-0.5 text-[13px] text-ink-subtle">
        Every return starts from the sale it came from. The original sale is never changed.
      </p>
      <div className="mt-3">
        <SearchBox
          label="Receipt number"
          value={query}
          onChange={setQuery}
          placeholder="Type the receipt number, e.g. 000123"
        />
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[13px] font-medium text-danger-700">
          {error}
        </p>
      )}
      <h3 className="mt-4 text-xs font-semibold tracking-wide text-ink-subtle uppercase">
        {query ? 'Matching receipts' : 'Recent receipts'}
      </h3>
      {items.length === 0 && list.status !== 'loading' ? (
        <EmptyState icon={<ReceiptText aria-hidden />} title="No receipt found" className="py-6">
          {query
            ? 'Check the number printed on the customer’s receipt.'
            : 'Completed sales appear here.'}
        </EmptyState>
      ) : (
        <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
          {items.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onPick(s.id)}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-muted focus:bg-surface-muted focus:outline-none"
              >
                <span className="w-32 font-semibold tabular">{s.receiptNo}</span>
                <span className="flex-1 text-[13px] text-ink-muted tabular">
                  {formatDateTime(s.completedAt)} · {s.lineCount}{' '}
                  {s.lineCount === 1 ? 'line' : 'lines'} · {s.cashierName}
                </span>
                <span className="font-semibold tabular">{money(s.totalPaisa)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ReturnForm({
  sale,
  onChangeSale,
  onReload,
  onSaved,
}: {
  sale: SaleForReturn;
  onChangeSale: () => void;
  onReload: () => void;
  onSaved: (detail: ReturnDetail) => void;
}) {
  const { user, isAdmin } = useAuth();
  const returnId = useRef(newId());
  const [lines, setLines] = useState<Record<string, LineState>>({});
  const [kind, setKind] = useState<'refund' | 'inventory_only'>('refund');
  const [reason, setReason] = useState<ReturnReason | ''>('');
  const [note, setNote] = useState('');
  const [adminUser, setAdminUser] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const errors = useFieldErrors();

  const get = (id: string) => lines[id] ?? EMPTY_LINE;
  const update = (id: string, patch: Partial<LineState>) =>
    setLines((ls) => ({ ...ls, [id]: { ...get(id), ...patch } }));

  const chosen = sale.lines
    .map((l) => {
      const s = get(l.saleItemId);
      const quantity = l.serials.length > 0 ? s.serialCodeIds.length : Number(s.quantity || 0);
      return { line: l, state: s, quantity };
    })
    .filter((c) => c.quantity > 0);
  const over = chosen.filter((c) => c.quantity > c.line.returnableQuantity);
  const refund =
    kind === 'refund' ? chosen.reduce((s, c) => s + c.quantity * c.line.unitPricePaisa, 0) : 0;
  const blocked = sale.blockedReason !== null;
  const allReturned = sale.lines.every((l) => l.returnableQuantity === 0);

  const missing: string[] = [];
  if (chosen.length === 0) missing.push('choose what came back');
  if (over.length > 0) missing.push('reduce quantities to what can still be returned');
  if (!reason) missing.push('choose a reason');
  if (note.trim().length < 3) missing.push('describe the reason');
  if (!isAdmin && (!adminUser.trim() || !adminPassword)) missing.push('an administrator must sign');

  const submit = async () => {
    setBusy(true);
    setMessage(null);
    errors.clear();
    const r = await call('completeReturn', {
      returnId: returnId.current,
      saleId: sale.saleId,
      kind,
      reason: reason as ReturnReason,
      reasonNote: note.trim(),
      lines: chosen.map((c) => ({
        saleItemId: c.line.saleItemId,
        quantity: c.quantity,
        condition: c.state.condition,
        stockAction: c.state.stockAction,
        serialCodeIds: c.state.serialCodeIds,
      })),
      expectedRefundPaisa: refund,
      authorization: isAdmin
        ? { mode: 'self' }
        : { mode: 'administrator', username: adminUser.trim(), password: adminPassword },
      confirmed: true,
    });
    setBusy(false);
    setConfirming(false);
    setAdminPassword('');
    if (r.ok) {
      onSaved(r.data);
      return;
    }
    setMessage(r.error.message);
    // Translate line-index paths ("lines.0.quantity") back to the sale line they belong to.
    const fieldErrors: Record<string, string> = {};
    for (const [path, text] of Object.entries(r.error.fieldErrors ?? {})) {
      const m = /^lines\.(\d+)\.(\w+)$/.exec(path);
      const c = m ? chosen[Number(m[1])] : undefined;
      fieldErrors[c ? `${c.line.saleItemId}.${m![2]}` : path] = text;
    }
    errors.set(fieldErrors);
    // The remaining quantities may have changed (another return was saved meanwhile).
    if (r.error.code === 'VALIDATION' || r.error.code === 'CONFLICT') onReload();
  };

  return (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <section
        aria-label="Items to return"
        className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold">
              Receipt <span className="tabular">{sale.receiptNo}</span>
            </h2>
            <p className="text-[13px] text-ink-subtle tabular">
              {formatDateTime(sale.completedAt)} · {sale.cashierName} · total{' '}
              {money(sale.totalPaisa)} ·{' '}
              {sale.ageDays === 0
                ? 'sold today'
                : `sold ${sale.ageDays} day${sale.ageDays === 1 ? '' : 's'} ago`}
            </p>
            {sale.previousReturns.length > 0 && (
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                Earlier returns:
                {sale.previousReturns.map((p) => (
                  <Chip key={p.id} tone="neutral">
                    {p.returnNo} ·{' '}
                    {p.kind === 'refund' ? `${money(p.refundPaisa)} refunded` : 'no refund'}
                  </Chip>
                ))}
              </p>
            )}
          </div>
          <Button size="sm" variant="secondary" onClick={onChangeSale}>
            Change receipt
          </Button>
        </div>
        {blocked && (
          <Notice tone="warning" title="Returns are blocked for this sale" className="m-4 mb-0">
            {sale.blockedReason}
          </Notice>
        )}
        {allReturned && !blocked && (
          <Notice
            tone="info"
            title="Everything on this receipt was already returned"
            className="m-4 mb-0"
          >
            Nothing more can be returned against it.
          </Notice>
        )}
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full table-fixed text-sm">
            <caption className="sr-only">Lines on the original receipt</caption>
            <thead className="sticky top-0 z-10 bg-surface-muted text-xs font-semibold text-ink-subtle uppercase shadow-[inset_0_-1px_0_var(--color-line)]">
              <tr>
                <th className="px-4 py-2 text-left">Medicine</th>
                <th className="w-16 py-2 text-right">Sold</th>
                <th className="w-20 py-2 text-right">Returned</th>
                <th className="w-[4.5rem] py-2 text-right">Can return</th>
                <th className="w-28 px-3 py-2 text-right">Return now</th>
                <th className="w-24 py-2 pr-4 text-right">Refund</th>
              </tr>
            </thead>
            {sale.lines.map((l) => {
              const s = get(l.saleItemId);
              const serialized = l.serials.length > 0;
              const qty = serialized ? s.serialCodeIds.length : Number(s.quantity || 0);
              const qtyError =
                errors.get(`${l.saleItemId}.quantity`) ??
                (qty > l.returnableQuantity
                  ? `Only ${l.returnableQuantity} can still be returned`
                  : undefined);
              const disabled = blocked || l.returnableQuantity === 0;
              return (
                <tbody
                  key={l.saleItemId}
                  className={cx('border-b border-line', qty > 0 && 'bg-accent-50/40')}
                >
                  <tr className="align-top">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold">{l.productName}</p>
                      <p className="text-xs text-ink-subtle tabular">
                        {money(l.unitPricePaisa)} per {l.unitLabel.toLowerCase()} ·{' '}
                        {l.batches
                          .map((b) => `${b.batchNo} ${formatExpiry(b.expiryDate)}`)
                          .join(', ')}
                      </p>
                    </td>
                    <td className="py-2.5 text-right tabular">
                      {l.soldQuantity}{' '}
                      <span className="text-xs text-ink-subtle">{l.unitLabel}</span>
                    </td>
                    <td className="py-2.5 text-right tabular">
                      {l.returnedQuantity > 0 ? (
                        <Chip tone="neutral">{l.returnedQuantity} returned</Chip>
                      ) : (
                        <span className="text-ink-subtle">—</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right font-semibold tabular">
                      {l.returnableQuantity}
                    </td>
                    <td className="px-3 py-2">
                      {serialized ? (
                        <p className="pt-1.5 text-right text-[13px] tabular">
                          {qty} {qty === 1 ? 'pack' : 'packs'}
                        </p>
                      ) : (
                        <IntegerInput
                          aria-label={`Quantity of ${l.productName} to return, in ${l.unitLabel}`}
                          value={s.quantity}
                          disabled={disabled}
                          placeholder="0"
                          invalid={Boolean(qtyError)}
                          onChange={(v) => {
                            errors.clear(`${l.saleItemId}.quantity`);
                            update(l.saleItemId, { quantity: v });
                          }}
                          className="h-8"
                        />
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-semibold tabular">
                      {qty > 0 ? (kind === 'refund' ? money(qty * l.unitPricePaisa) : 'None') : ''}
                    </td>
                  </tr>
                  {serialized && !disabled && (
                    <tr>
                      <td colSpan={6} className="px-4 pb-2">
                        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          <legend className="sr-only">Serialized packs that came back</legend>
                          <span className="flex items-center gap-1 text-xs text-ink-subtle">
                            <QrCode aria-hidden className="size-3.5" /> Packs that came back:
                          </span>
                          {l.serials.map((sn) => (
                            <label
                              key={sn.codeId}
                              className={cx(
                                'flex items-center gap-1.5 text-[13px] tabular',
                                sn.returned && 'text-ink-disabled line-through',
                              )}
                            >
                              <input
                                type="checkbox"
                                disabled={sn.returned}
                                checked={s.serialCodeIds.includes(sn.codeId)}
                                onChange={(e) =>
                                  update(l.saleItemId, {
                                    serialCodeIds: e.target.checked
                                      ? [...s.serialCodeIds, sn.codeId]
                                      : s.serialCodeIds.filter((x) => x !== sn.codeId),
                                  })
                                }
                                className="size-4 accent-accent-600"
                              />
                              {sn.serial}
                              {sn.returned && <span className="sr-only"> (already returned)</span>}
                            </label>
                          ))}
                        </fieldset>
                        {errors.get(`${l.saleItemId}.serialCodeIds`) && (
                          <p role="alert" className="mt-1 text-xs font-medium text-danger-700">
                            {errors.get(`${l.saleItemId}.serialCodeIds`)}
                          </p>
                        )}
                      </td>
                    </tr>
                  )}
                  {qtyError && (
                    <tr>
                      <td colSpan={6} className="px-4 pb-2">
                        <p role="alert" className="text-xs font-medium text-danger-700">
                          {qtyError}
                        </p>
                      </td>
                    </tr>
                  )}
                  {qty > 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 pb-3">
                        <div className="grid grid-cols-2 gap-3">
                          <SelectField
                            label="Condition of what came back"
                            value={s.condition}
                            onChange={(v) =>
                              update(l.saleItemId, { condition: v as ReturnCondition })
                            }
                            options={CONDITIONS}
                          />
                          <SelectField
                            label="What happens to it now"
                            value={s.stockAction}
                            onChange={(v) =>
                              update(l.saleItemId, { stockAction: v as ReturnStockAction })
                            }
                            options={STOCK_ACTIONS}
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              );
            })}
          </table>
        </div>
        <p className="border-t border-line px-4 py-2 text-xs text-ink-subtle">
          Returned medicine is not put back on sale. It is held as returned stock until an
          administrator inspects it, or disposed of now.
        </p>
      </section>

      <aside aria-label="Refund" className="flex min-h-0 flex-col gap-3">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
          <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
            <Segmented
              label="Money"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'refund', label: 'Cash refund' },
                { value: 'inventory_only', label: 'No refund' },
              ]}
            />
            <SelectField
              label="Reason"
              required
              value={reason}
              placeholder="Choose a reason"
              onChange={(v) => setReason(v as ReturnReason)}
              options={REASONS}
            />
            <TextField
              label="What happened"
              required
              value={note}
              onChange={setNote}
              maxLength={200}
              placeholder={kind === 'refund' ? 'e.g. bought twice by mistake' : 'e.g. exchanged'}
              error={errors.get('reasonNote')}
            />
          </section>

          <section className="space-y-2 rounded-xl border border-line bg-surface p-4">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
              <ShieldCheck aria-hidden className="size-4 text-accent-700" /> Administrator
              authorisation
            </h3>
            {isAdmin ? (
              <p className="text-[13px] text-ink-muted">
                You ({user.displayName}) authorise this return when you confirm it.
              </p>
            ) : (
              <>
                <p className="text-xs text-ink-subtle">
                  Every return needs an administrator. Ask one to enter their details.
                </p>
                <TextField
                  label="Administrator username"
                  value={adminUser}
                  onChange={setAdminUser}
                  autoComplete="off"
                  error={errors.get('authorization')}
                />
                <TextField
                  label="Administrator password"
                  type="password"
                  value={adminPassword}
                  onChange={setAdminPassword}
                  autoComplete="off"
                />
              </>
            )}
          </section>
        </div>
        <section className="shrink-0 space-y-3 rounded-xl border border-line bg-surface p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-medium text-ink-muted">
              {kind === 'refund' ? 'Cash to refund' : 'No money is refunded'}
            </span>
            <span className="text-2xl font-semibold tabular" data-testid="refund-total">
              {money(refund)}
            </span>
          </div>
          {message && (
            <p role="alert" className="text-[13px] font-medium text-danger-700">
              {message}
            </p>
          )}
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            icon={<Undo2 aria-hidden className="size-5" />}
            disabled={blocked || missing.length > 0}
            onClick={() => setConfirming(true)}
          >
            Review return
          </Button>
          {!blocked && missing.length > 0 && (
            <p className="text-xs text-ink-subtle">To continue: {missing.join(', ')}.</p>
          )}
        </section>
      </aside>

      <ConfirmDialog
        open={confirming}
        title={
          kind === 'refund' ? `Refund ${money(refund)} in cash?` : 'Record return without refund?'
        }
        confirmLabel={kind === 'refund' ? `Refund ${money(refund)}` : 'Record return'}
        busy={busy}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void submit()}
      >
        <p>
          Against receipt <strong className="text-ink tabular">{sale.receiptNo}</strong>:
        </p>
        <ul className="space-y-1 rounded-md border border-line bg-surface-muted px-3 py-2 text-ink">
          {chosen.map((c) => (
            <li key={c.line.saleItemId} className="flex justify-between gap-3 tabular">
              <span className="min-w-0 truncate">
                {c.quantity} {c.line.unitLabel} · {c.line.productName}
              </span>
              <span className="shrink-0">
                {kind === 'refund' ? money(c.quantity * c.line.unitPricePaisa) : '—'}
              </span>
            </li>
          ))}
        </ul>
        <p>
          {kind === 'refund' ? (
            <>
              Pay the customer <strong className="text-ink">{money(refund)}</strong> from the cash
              drawer after saving.
            </>
          ) : (
            'No money changes hands.'
          )}{' '}
          The items{' '}
          {chosen.some((c) => c.state.stockAction === 'quarantine')
            ? 'go to returned stock for inspection'
            : 'are recorded as disposed'}
          ; they are not put back on sale. This cannot be undone.
        </p>
      </ConfirmDialog>
    </div>
  );
}

function ReturnSaved({ detail, onAnother }: { detail: ReturnDetail; onAnother: () => void }) {
  return (
    <section
      aria-label="Return saved"
      className="mx-auto w-full max-w-xl space-y-4 rounded-xl border border-line bg-surface p-6"
    >
      <div className="flex items-start gap-3">
        <CircleCheck aria-hidden className="mt-0.5 size-7 shrink-0 text-ok-700" />
        <div>
          <h2 className="text-lg font-semibold">
            Return <span className="tabular">{detail.returnNo}</span> saved
          </h2>
          <p className="text-[13px] text-ink-subtle">
            Against receipt {detail.originalReceiptNo} · authorised by {detail.authorizedByName}
          </p>
        </div>
      </div>
      <div className="rounded-lg bg-surface-muted px-4 py-3">
        {detail.kind === 'refund' ? (
          <p className="flex items-baseline justify-between">
            <span className="font-medium">Pay the customer</span>
            <span className="text-3xl font-semibold tabular">{money(detail.refundPaisa)}</span>
          </p>
        ) : (
          <p className="font-medium">No money refunded (goods returned only).</p>
        )}
      </div>
      <ul className="space-y-1 text-[13px] text-ink-muted">
        {detail.lines.map((l) => (
          <li key={l.lineNo} className="flex justify-between gap-3 tabular">
            <span>
              {l.quantity} {l.unitLabel} · {l.productName}
            </span>
            <span>{l.stockAction === 'dispose' ? 'Disposed' : 'Held for inspection'}</span>
          </li>
        ))}
      </ul>
      <PrintStatusPanel saleId={detail.saleId} returnId={detail.id} compact />
      <Button variant="primary" size="lg" onClick={onAnother}>
        Start another return
      </Button>
    </section>
  );
}
