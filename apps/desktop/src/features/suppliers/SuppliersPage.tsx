import { Plus, Truck } from 'lucide-react';
import { useState } from 'react';
import type { Supplier } from '@pharmapro/contracts';
import { AdminOnly } from '../../components/AdminOnly';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { Checkbox, TextAreaField, TextField, useFieldErrors } from '../../components/form';
import { ListTable, SearchBox } from '../../components/ListTable';
import { PageHeader } from '../../components/PageHeader';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { formatDate } from '../../lib/format';
import { newId } from '../../lib/ids';
import { useIpcQuery } from '../../lib/useIpcQuery';

type SupplierForm = {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  address: string;
  notes: string;
  isActive: boolean;
};
const blank = (): SupplierForm => ({
  id: newId(),
  name: '',
  contactPerson: '',
  phone: '',
  address: '',
  notes: '',
  isActive: true,
});
const fromSupplier = (s: Supplier): SupplierForm => ({
  id: s.id,
  name: s.name,
  contactPerson: s.contactPerson ?? '',
  phone: s.phone ?? '',
  address: s.address ?? '',
  notes: s.notes ?? '',
  isActive: s.isActive,
});

export function SuppliersPage() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const list = useIpcQuery(
    'listSuppliers',
    { query, includeInactive: showInactive },
    { debounceMs: query ? 150 : 0 },
  );
  const [editing, setEditing] = useState<{ open: boolean; supplier: Supplier | null; key: number }>(
    { open: false, supplier: null, key: 0 },
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Suppliers"
        description="Distributors you buy from. Used on purchase entries."
        actions={
          <AdminOnly>
            <Button
              variant="primary"
              icon={<Plus aria-hidden className="size-4" />}
              onClick={() => setEditing((e) => ({ open: true, supplier: null, key: e.key + 1 }))}
            >
              Add supplier
            </Button>
          </AdminOnly>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox
            label="Search suppliers"
            value={query}
            onChange={setQuery}
            placeholder="Search name, contact or phone"
          />
          <Checkbox label="Show inactive" checked={showInactive} onChange={setShowInactive} />
        </div>
        <ListTable
          caption="Suppliers"
          rows={list.data?.items ?? []}
          rowKey={(s) => s.id}
          rowLabel={(s) => s.name}
          onOpen={(s) => setEditing((e) => ({ open: true, supplier: s, key: e.key + 1 }))}
          loading={list.status === 'loading' && !list.data}
          columns={[
            {
              key: 'name',
              header: 'Supplier',
              render: (s) => <span className="font-semibold text-ink">{s.name}</span>,
            },
            {
              key: 'contact',
              header: 'Contact',
              width: '24%',
              render: (s) => (
                <span className="text-[13px] text-ink-muted">
                  {[s.contactPerson, s.phone].filter(Boolean).join(' · ') || '—'}
                </span>
              ),
            },
            {
              key: 'purchases',
              header: 'Purchases',
              width: '7rem',
              align: 'right',
              render: (s) => s.purchaseCount,
            },
            {
              key: 'last',
              header: 'Last invoice',
              width: '8.5rem',
              hideBelow: 'md',
              render: (s) => (s.lastInvoiceDate ? formatDate(s.lastInvoiceDate) : '—'),
            },
            {
              key: 'status',
              header: 'Status',
              width: '6.5rem',
              render: (s) => (s.isActive ? <Chip tone="ok">Active</Chip> : <Chip>Inactive</Chip>),
            },
          ]}
          empty={
            <EmptyState
              icon={<Truck aria-hidden />}
              title={query ? 'No suppliers match' : 'No suppliers yet'}
            >
              {query
                ? 'Try a different search.'
                : 'Add the distributors you buy from before entering purchases.'}
            </EmptyState>
          }
        />
      </div>
      <SupplierEditor
        key={editing.key}
        open={editing.open}
        supplier={editing.supplier}
        readOnly={!isAdmin}
        onClose={() => setEditing((e) => ({ ...e, open: false }))}
        onSaved={(s) => {
          toast('ok', `Saved supplier ${s.name}`);
          setEditing((e) => ({ ...e, open: false }));
          list.reload();
        }}
      />
    </div>
  );
}

export function SupplierEditor({
  open,
  supplier,
  readOnly,
  onClose,
  onSaved,
}: {
  open: boolean;
  supplier: Supplier | null;
  readOnly: boolean;
  onClose: () => void;
  onSaved: (s: Supplier) => void;
}) {
  // Remounted (new `key`) for every opening, so state starts from the given supplier.
  const [form, setForm] = useState<SupplierForm>(() =>
    supplier ? fromSupplier(supplier) : blank(),
  );
  const [busy, setBusy] = useState(false);
  const errors = useFieldErrors();

  const set = (key: keyof SupplierForm) => (v: string) => {
    setForm((f) => ({ ...f, [key]: v }));
    errors.clear(key);
  };

  const save = async () => {
    setBusy(true);
    const r = await call('saveSupplier', form);
    setBusy(false);
    if (r.ok) onSaved(r.data);
    else errors.set(r.error.fieldErrors ?? { name: r.error.message });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      variant="sheet"
      width="max-w-lg"
      title={readOnly ? 'Supplier' : supplier ? 'Edit supplier' : 'Add supplier'}
      initialFocus={readOnly ? undefined : 'input'}
      footer={
        readOnly ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void save()} disabled={busy}>
              {busy ? 'Saving…' : 'Save supplier'}
            </Button>
          </>
        )
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={readOnly || busy} className="space-y-3">
          <TextField
            label="Supplier name"
            required
            value={form.name}
            onChange={set('name')}
            error={errors.get('name')}
          />
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label="Contact person"
              value={form.contactPerson}
              onChange={set('contactPerson')}
              error={errors.get('contactPerson')}
            />
            <TextField
              label="Phone"
              value={form.phone}
              onChange={set('phone')}
              error={errors.get('phone')}
              inputMode="tel"
              placeholder="03xx-xxxxxxx"
            />
          </div>
          <TextField
            label="Address"
            value={form.address}
            onChange={set('address')}
            error={errors.get('address')}
          />
          <TextAreaField
            label="Notes"
            value={form.notes}
            onChange={set('notes')}
            error={errors.get('notes')}
            hint="Payment terms, account numbers, delivery days…"
          />
          <Checkbox
            label="Active"
            checked={form.isActive}
            onChange={(v) => setForm((f) => ({ ...f, isActive: v }))}
            hint="Inactive suppliers cannot be chosen on new purchases."
          />
        </fieldset>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
