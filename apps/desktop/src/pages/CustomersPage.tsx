import { BookUser, HandCoins, Plus, Scale, Search } from 'lucide-react';
import { useState } from 'react';
import type { Customer, CustomerStatement } from '@pharmapro/contracts';
import { formatPaisa, paisa, parseRupees } from '@pharmapro/domain';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { Dialog } from '../components/Dialog';
import { TextField, useFieldErrors } from '../components/form';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../components/Toast';
import { useAuth } from '../lib/auth';
import { call } from '../lib/bridge';
import { cx } from '../lib/cx';
import { formatDateTime } from '../lib/format';
import { useIpcQuery } from '../lib/useIpcQuery';

const rs = (p: number) => formatPaisa(paisa(p));
const KIND = {
  sale: 'Bought on account',
  payment: 'Paid',
  return: 'Return credited',
  adjustment: 'Adjustment',
} as const;

/** Customers and their khata: who owes what, statements, payments received. */
export function CustomersPage() {
  const { isAdmin } = useAuth();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'owing' | 'inactive'>('all');
  const [editing, setEditing] = useState<Customer | 'new' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const list = useIpcQuery('listCustomers', { query, filter }, { debounceMs: 150 });
  const items = list.data?.items ?? [];
  const pendingBalance = list.status === 'error' ? 'Unavailable' : '…';
  const current = selected ?? items[0]?.id ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Customers"
        description="Regular customers and their khata (credit). Balances come from every sale, payment and return."
        actions={
          <Button
            variant="primary"
            icon={<Plus aria-hidden className="size-4" />}
            onClick={() => setEditing('new')}
          >
            Add customer
          </Button>
        }
      />
      <div className="grid min-h-0 flex-1 gap-4 px-6 pb-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <section className="flex min-h-0 flex-col rounded-[16px] bg-surface p-4 shadow-sm">
          <div className="rounded-2xl bg-night p-4 text-on-night">
            <p className="text-xs text-on-night/60">Total owed to the pharmacy</p>
            <p className="text-3xl font-semibold tracking-tight tabular" data-testid="total-owed">
              {list.status === 'ready' ? rs(list.data.totalOwedPaisa) : pendingBalance}
            </p>
          </div>
          <div className="mt-3 flex items-center gap-2 rounded-full bg-surface-muted px-3">
            <Search aria-hidden className="size-4 text-ink-subtle" />
            <input
              aria-label="Search customers"
              placeholder="Name or phone"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-10 min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
            />
          </div>
          <div className="mt-2 flex gap-1" role="tablist">
            {(
              [
                ['all', 'All'],
                ['owing', 'Owing'],
                ['inactive', 'Inactive'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={filter === k}
                onClick={() => setFilter(k)}
                className={cx(
                  'rounded-full px-3 py-1.5 text-[13px] font-medium',
                  filter === k ? 'bg-night text-on-night' : 'text-ink-muted hover:bg-surface-muted',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <ul className="mt-2 min-h-0 flex-1 overflow-y-auto" aria-label="Customer list">
            {items.map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => setSelected(c.id)}
                  className={cx(
                    'flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left',
                    c.id === current ? 'bg-accent-50' : 'hover:bg-surface-muted',
                  )}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-sunken text-xs font-semibold text-ink-muted">
                    {c.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{c.name}</span>
                    <span className="block truncate text-xs text-ink-subtle">
                      {c.phone ?? 'No phone'}
                    </span>
                  </span>
                  <span
                    className={cx(
                      'text-sm font-semibold tabular',
                      c.balancePaisa > 0 ? 'text-danger-700' : 'text-ink-subtle',
                    )}
                  >
                    {list.status !== 'ready' ? pendingBalance : c.balancePaisa === 0 ? '—' : rs(c.balancePaisa)}
                  </span>
                </button>
              </li>
            ))}
            {list.status === 'ready' && items.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-ink-subtle">
                No customers yet. Add regular customers to sell on khata.
              </li>
            )}
          </ul>
        </section>
        {current ? (
          <Statement
            key={current}
            customerId={current}
            isAdmin={isAdmin}
            onEdit={setEditing}
            onChanged={list.reload}
          />
        ) : (
          <section className="flex items-center justify-center rounded-[16px] bg-surface p-6 text-ink-subtle shadow-sm">
            <BookUser aria-hidden className="mr-2 size-5" /> Choose a customer to see their khata.
          </section>
        )}
      </div>
      <CustomerDialog
        key={editing === 'new' ? 'new' : (editing?.id ?? 'none')}
        customer={editing}
        isAdmin={isAdmin}
        onClose={() => setEditing(null)}
        onSaved={(c) => {
          setEditing(null);
          setSelected(c.id);
          list.reload();
        }}
      />
    </div>
  );
}

function Statement({
  customerId,
  isAdmin,
  onEdit,
  onChanged,
}: {
  customerId: string;
  isAdmin: boolean;
  onEdit: (c: Customer) => void;
  onChanged: () => void;
}) {
  const q = useIpcQuery('getCustomerStatement', { customerId });
  const [paying, setPaying] = useState<'payment' | 'adjust' | null>(null);
  if (q.status === 'error') return <section>Could not load the customer statement.</section>;
  const s = q.status === 'ready' ? q.data : null;
  if (!s) return <section className="rounded-[16px] bg-surface p-6 shadow-sm">Loading…</section>;
  const c = s.customer;
  const room = c.creditLimitPaisa - c.balancePaisa;
  return (
    <section
      className="flex min-h-0 flex-col rounded-[16px] bg-surface p-5 shadow-sm"
      data-testid="statement"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-normal tracking-tight">{c.name}</h2>
          <p className="text-sm text-ink-subtle">
            {[c.phone, c.notes].filter(Boolean).join(' · ') || 'No phone or notes'}
          </p>
          {!c.isActive && <Chip>Inactive</Chip>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            icon={<HandCoins aria-hidden className="size-4" />}
            disabled={c.balancePaisa <= 0}
            onClick={() => setPaying('payment')}
          >
            Receive payment
          </Button>
          {isAdmin && (
            <Button
              icon={<Scale aria-hidden className="size-4" />}
              onClick={() => setPaying('adjust')}
            >
              Adjust
            </Button>
          )}
          <Button variant="ghost" onClick={() => onEdit(c)}>
            Edit
          </Button>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3">
        <Tile label="Owes now" value={rs(c.balancePaisa)} dark testId="balance" />
        <Tile
          label="Credit limit"
          value={c.creditLimitPaisa ? rs(c.creditLimitPaisa) : 'No credit'}
        />
        <Tile label="Can still buy on khata" value={rs(Math.max(0, room))} />
      </div>
      <h3 className="mt-5 mb-2 text-sm font-semibold text-ink-muted">Khata statement</h3>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-subtle">
              <th className="py-2 font-medium">Date</th>
              <th className="font-medium">Entry</th>
              <th className="text-right font-medium">Amount</th>
              <th className="text-right font-medium">Balance</th>
            </tr>
          </thead>
          <tbody>
            {s.entries.map((e) => (
              <tr key={e.id} className="border-t border-line">
                <td className="py-2.5 text-ink-muted">{formatDateTime(e.createdAt)}</td>
                <td>
                  <span className="font-medium">{KIND[e.kind]}</span>
                  <span className="block text-xs text-ink-subtle">
                    {[
                      e.receiptNo && `Receipt ${e.receiptNo}`,
                      e.returnNo && `Return ${e.returnNo}`,
                      e.note,
                      `by ${e.byName}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </td>
                <td
                  className={cx(
                    'text-right font-semibold tabular',
                    e.amountPaisa > 0 ? 'text-danger-700' : 'text-ok-700',
                  )}
                >
                  {e.amountPaisa > 0 ? '+' : '−'}
                  {rs(Math.abs(e.amountPaisa))}
                </td>
                <td className="text-right tabular">{rs(e.balanceAfterPaisa)}</td>
              </tr>
            ))}
            {s.entries.length === 0 && (
              <tr>
                <td colSpan={4} className="py-4 text-ink-subtle">
                  Nothing on khata yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <MoneyDialog
        mode={paying}
        statement={s}
        onClose={() => setPaying(null)}
        onDone={(next) => {
          setPaying(null);
          q.reload();
          onChanged();
          void next;
        }}
      />
    </section>
  );
}

function Tile({
  label,
  value,
  dark,
  testId,
}: {
  label: string;
  value: string;
  dark?: boolean;
  testId?: string;
}) {
  return (
    <div className={cx('rounded-2xl p-3', dark ? 'bg-night text-on-night' : 'bg-surface-muted')}>
      <p className={cx('text-xs', dark ? 'text-on-night/60' : 'text-ink-subtle')}>{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular" data-testid={testId}>
        {value}
      </p>
    </div>
  );
}

function MoneyDialog({
  mode,
  statement,
  onClose,
  onDone,
}: {
  mode: 'payment' | 'adjust' | null;
  statement: CustomerStatement;
  onClose: () => void;
  onDone: (s: CustomerStatement) => void;
}) {
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [sign, setSign] = useState<1 | -1>(-1);
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const errors = useFieldErrors();
  const c = statement.customer;
  const save = async () => {
    const p = parseRupees(amount);
    if (p === null || p <= 0) return errors.set({ amountPaisa: 'Enter an amount like 500' });
    setBusy(true);
    const r =
      mode === 'payment'
        ? await call('receiveCustomerPayment', {
            requestId,
            customerId: c.id,
            amountPaisa: p,
            note: note || null,
          })
        : await call('adjustCustomerBalance', {
            requestId,
            customerId: c.id,
            amountPaisa: p * sign,
            note,
          });
    setBusy(false);
    if (!r.ok) return errors.set(r.error.fieldErrors ?? { amountPaisa: r.error.message });
    toast(
      'ok',
      mode === 'payment' ? `Received ${rs(p)} from ${c.name}` : `Adjusted ${c.name}'s khata`,
    );
    onDone(r.data);
  };
  return (
    <Dialog
      open={mode !== null}
      onClose={onClose}
      title={mode === 'payment' ? `Receive payment — ${c.name}` : `Adjust khata — ${c.name}`}
      description={`Owes ${rs(c.balancePaisa)} now.`}
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {mode === 'payment' ? 'Record cash received' : 'Save adjustment'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {mode === 'adjust' && (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={sign === -1 ? 'primary' : 'secondary'}
              onClick={() => setSign(-1)}
            >
              Reduce what they owe
            </Button>
            <Button
              size="sm"
              variant={sign === 1 ? 'primary' : 'secondary'}
              onClick={() => setSign(1)}
            >
              Add to what they owe
            </Button>
          </div>
        )}
        <TextField
          label="Amount (Rs)"
          inputMode="decimal"
          value={amount}
          onChange={(v) => {
            setAmount(v);
            errors.clear('amountPaisa');
          }}
          error={errors.get('amountPaisa')}
        />
        {mode === 'payment' && c.balancePaisa > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setAmount(String(c.balancePaisa / 100))}>
            Full balance {rs(c.balancePaisa)}
          </Button>
        )}
        <TextField
          label={mode === 'adjust' ? 'Reason (required)' : 'Note (optional)'}
          value={note}
          onChange={(v) => {
            setNote(v);
            errors.clear('note');
          }}
          error={errors.get('note')}
        />
        {mode === 'payment' && (
          <p className="text-xs text-ink-subtle">
            The cash goes into this counter's drawer for the current shift.
          </p>
        )}
      </div>
    </Dialog>
  );
}

function CustomerDialog({
  customer,
  isAdmin,
  onClose,
  onSaved,
}: {
  customer: Customer | 'new' | null;
  isAdmin: boolean;
  onClose: () => void;
  onSaved: (c: Customer) => void;
}) {
  const existing = customer && customer !== 'new' ? customer : null;
  const [form, setForm] = useState({
    name: existing?.name ?? '',
    phone: existing?.phone ?? '',
    notes: existing?.notes ?? '',
    limit: existing ? String(existing.creditLimitPaisa / 100) : '0',
    isActive: existing?.isActive ?? true,
  });
  const [id] = useState(() => existing?.id ?? crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const errors = useFieldErrors();
  const set = (k: keyof typeof form) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    errors.clear(k === 'limit' ? 'creditLimitPaisa' : k);
  };
  const save = async () => {
    const limit = parseRupees(form.limit || '0');
    if (limit === null || limit < 0)
      return errors.set({ creditLimitPaisa: 'Enter an amount like 5000' });
    setBusy(true);
    const r = await call('saveCustomer', {
      id,
      name: form.name,
      phone: form.phone || null,
      notes: form.notes || null,
      creditLimitPaisa: limit,
      isActive: form.isActive,
    });
    setBusy(false);
    if (!r.ok) return errors.set(r.error.fieldErrors ?? { name: r.error.message });
    onSaved(r.data);
  };
  return (
    <Dialog
      open={customer !== null}
      onClose={onClose}
      title={existing ? `Edit ${existing.name}` : 'Add customer'}
      width="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            Save customer
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Name"
          value={form.name}
          onChange={set('name')}
          error={errors.get('name')}
          fieldClassName="col-span-2"
        />
        <TextField
          label="Phone"
          value={form.phone}
          onChange={set('phone')}
          error={errors.get('phone')}
          inputMode="tel"
        />
        <TextField
          label="Credit limit (Rs)"
          value={form.limit}
          onChange={set('limit')}
          error={errors.get('creditLimitPaisa')}
          inputMode="decimal"
          disabled={!isAdmin}
          hint={isAdmin ? '0 = cash only' : 'Only an administrator sets credit'}
        />
        <TextField
          label="Notes"
          value={form.notes}
          onChange={set('notes')}
          error={errors.get('notes')}
          fieldClassName="col-span-2"
        />
        {existing && (
          <label className="col-span-2 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
            />
            Active
            {errors.get('isActive') && (
              <span className="text-xs text-danger-700">{errors.get('isActive')}</span>
            )}
          </label>
        )}
      </div>
    </Dialog>
  );
}
