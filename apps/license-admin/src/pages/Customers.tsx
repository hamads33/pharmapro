import { Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { go } from '../App';
import { ApiError, fmtDate, get, post } from '../lib/api';
import type { Customer } from '../lib/api';
import { Button, Card, Field, Message, Pill, Select } from '../ui';

export function CustomersPage({ canWrite }: { canWrite: boolean }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | 'active' | 'suspended' | 'archived'>('active');
  const [expiring, setExpiring] = useState<'' | '30'>('');
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      get<{ customers: Customer[] }>('/vendor/v1/customers', { q, status, expiring }).then(
        (r) => alive && (setRows(r.customers), setError(null)),
        (e: unknown) =>
          alive && setError(e instanceof ApiError ? e.message : 'Could not load customers.'),
      );
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, status, expiring]);
  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Customers</h1>
          <p className="text-sm text-ink-subtle">Pharmacies that hold PharmaPro licences.</p>
        </div>
        {canWrite && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden className="size-4" /> New customer
          </Button>
        )}
      </div>
      {creating && <NewCustomer onClose={() => setCreating(false)} />}
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem_14rem]">
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-[2.15rem] left-2.5 size-4 text-ink-subtle"
          />
          <Field
            label="Search (name, phone, e-mail, city, licence id or key ending)"
            value={q}
            onChange={setQ}
          />
        </div>
        <Select
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            ['active', 'Active'],
            ['suspended', 'Suspended'],
            ['archived', 'Archived'],
            ['', 'All'],
          ]}
        />
        <Select
          label="Renewal"
          value={expiring}
          onChange={setExpiring}
          options={[
            ['', 'Any'],
            ['30', 'Ending within 30 days'],
          ]}
        />
      </div>
      {error && <Message m={{ ok: false, text: error }} />}
      <Card>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-ink-subtle">
            <tr>
              <th className="py-2 font-medium">Pharmacy</th>
              <th className="font-medium">City</th>
              <th className="font-medium">Licences</th>
              <th className="font-medium">Active computers</th>
              <th className="font-medium">Next renewal</th>
              <th className="font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.id} className="border-t border-line">
                <td className="py-2">
                  <a
                    href={`#/customer/${c.id}`}
                    className="font-medium text-accent-700 hover:underline"
                  >
                    {c.businessName}
                  </a>
                  <span className="block text-xs text-ink-subtle">{c.contactName}</span>
                </td>
                <td>{c.city}</td>
                <td>{c.licenseCount}</td>
                <td>{c.activeDevices}</td>
                <td>{fmtDate(c.nextExpiry)}</td>
                <td>
                  <Pill value={c.status} />
                </td>
              </tr>
            ))}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-ink-subtle">
                  No customers match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function NewCustomer({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({
    businessName: '',
    contactName: '',
    phone: '',
    email: '',
    city: '',
    address: '',
  });
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <Card title="New customer">
      <form
        className="grid gap-3 sm:grid-cols-2"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const c = await post<Customer>('/vendor/v1/customers', f);
            go(`/customer/${c.id}`);
          } catch (err) {
            setM({ ok: false, text: err instanceof ApiError ? err.message : 'Could not save.' });
          }
        }}
      >
        <Field
          label="Pharmacy (business) name"
          value={f.businessName}
          onChange={set('businessName')}
          required
        />
        <Field label="Contact person" value={f.contactName} onChange={set('contactName')} />
        <Field label="Phone" value={f.phone} onChange={set('phone')} />
        <Field label="E-mail" value={f.email} onChange={set('email')} />
        <Field label="City" value={f.city} onChange={set('city')} />
        <Field label="Address" value={f.address} onChange={set('address')} />
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" variant="primary">
            Create customer
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
        <div className="sm:col-span-2">
          <Message m={m} />
        </div>
      </form>
    </Card>
  );
}
