import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, downloadLicense, fmt, fmtDate, get, post } from '../lib/api';
import type { AuditEvent, Customer, Installation, License, Permission } from '../lib/api';
import { Button, Card, Field, Message, Pill, Select } from '../ui';
import { AuditTable } from './Audit';

interface Detail {
  customer: Customer;
  licenses: License[];
  notes: Array<{ id: number; body: string; at: string; by: string }>;
  history: AuditEvent[];
}
type Msg = { ok: boolean; text: string } | null;

const TYPE_LABEL = {
  trial: 'Trial',
  monthly: 'Monthly',
  annual: 'Annual',
  lifetime: 'Lifetime',
} as const;

export function CustomerPage({ id, has }: { id: string; has: (p: Permission) => boolean }) {
  const canWrite = has('licenses.manage');
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setD(await get<Detail>(`/vendor/v1/customers/${id}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load the customer.');
    }
  }, [id]);
  useEffect(() => {
    let alive = true;
    get<Detail>(`/vendor/v1/customers/${id}`).then(
      (r) => alive && setD(r),
      (e: unknown) =>
        alive && setError(e instanceof ApiError ? e.message : 'Could not load the customer.'),
    );
    return () => {
      alive = false;
    };
  }, [id]);
  if (error) return <Message m={{ ok: false, text: error }} />;
  if (!d) return <p className="text-sm text-ink-subtle">Loading…</p>;
  return (
    <div className="max-w-5xl space-y-4">
      <div>
        <a href="#/customers" className="text-[13px] text-accent-700 hover:underline">
          ← Customers
        </a>
        <h1 className="text-xl font-semibold">{d.customer.businessName}</h1>
        {has('staff.manage') && (
          <a
            href={`#/owner-support/${id}`}
            className="mt-3 inline-flex rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-accent-700"
          >
            View as pharmacy owner
          </a>
        )}
        <p className="text-sm text-ink-subtle">
          {d.customer.id} · <Pill value={d.customer.status} />
          {d.customer.statusReason && d.customer.status !== 'active' && (
            <span className="ml-2 text-ink-muted">{d.customer.statusReason}</span>
          )}
        </p>
      </div>
      {canWrite && <IssueLicense customerId={d.customer.id} onIssued={reload} />}
      {d.licenses.map((l) => (
        <LicenseCard
          key={l.id}
          license={l}
          canWrite={canWrite}
          canRelease={has('devices.manage')}
          onChanged={reload}
        />
      ))}
      {d.licenses.length === 0 && <p className="text-sm text-ink-subtle">No licences yet.</p>}
      <Organisation
        customer={d.customer}
        canLifecycle={has('customers.lifecycle')}
        canManage={has('customers.manage')}
        onSaved={reload}
      />
      <CustomerDetails customer={d.customer} canWrite={has('customers.manage')} onSaved={reload} />
      <Notes
        customerId={d.customer.id}
        notes={d.notes}
        onAdded={reload}
        canWrite={has('notes.write')}
      />
      <Card title="History">
        <AuditTable events={d.history} />
      </Card>
    </div>
  );
}

function IssueLicense({ customerId, onIssued }: { customerId: string; onIssued: () => void }) {
  const [type, setType] = useState<License['type']>('annual');
  const [days, setDays] = useState('');
  const [devices, setDevices] = useState('1');
  const [branches, setBranches] = useState('1');
  const [issued, setIssued] = useState<{ licenseId: string; licenseKey: string } | null>(null);
  const [m, setM] = useState<Msg>(null);
  return (
    <Card title="Issue a licence or trial">
      <form
        className="grid gap-3 sm:grid-cols-4"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setM(null);
          try {
            const r = await post<{ licenseId: string; licenseKey: string }>('/vendor/v1/licenses', {
              customerId,
              type,
              maxDevices: Number(devices),
              maxBranches: Number(branches),
              ...(days && type !== 'lifetime' ? { durationDays: Number(days) } : {}),
            });
            setIssued(r);
            onIssued();
          } catch (err) {
            setM({
              ok: false,
              text: err instanceof ApiError ? err.message : 'Could not issue the licence.',
            });
          }
        }}
      >
        <Select
          label="Type"
          value={type}
          onChange={setType}
          options={[
            ['trial', 'Trial'],
            ['monthly', 'Monthly subscription'],
            ['annual', 'Annual subscription'],
            ['lifetime', 'Lifetime'],
          ]}
        />
        <Field
          label="Validity (days)"
          value={days}
          onChange={setDays}
          hint={type === 'lifetime' ? 'No end date' : 'Empty: trial 14, monthly 31, annual 365'}
        />
        <Field label="Computers allowed" value={devices} onChange={setDevices} />
        <Field label="Branches allowed" value={branches} onChange={setBranches} />
        <div className="sm:col-span-4">
          <Button type="submit" variant="primary">
            Issue
          </Button>
        </div>
      </form>
      <Message m={m} />
      {issued && (
        <div className="rounded-lg border border-warn-200 bg-warn-50 p-3 text-sm" role="status">
          <p className="font-semibold text-warn-700">
            Licence key — shown only now. Give it to the customer securely.
          </p>
          <p className="mt-1 font-mono text-base select-all" data-testid="issued-key">
            {issued.licenseKey}
          </p>
          <p className="mt-1 text-xs text-ink-subtle">
            {issued.licenseId}. Only a hash is stored; it cannot be shown again.
          </p>
        </div>
      )}
    </Card>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <>
      <dt className="text-ink-subtle">{k}</dt>
      <dd>{v}</dd>
    </>
  );
}

function LicenseCard({
  license: l,
  canWrite,
  canRelease,
  onChanged,
}: {
  license: License;
  canWrite: boolean;
  canRelease: boolean;
  onChanged: () => void;
}) {
  const [m, setM] = useState<Msg>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('365');
  const [convertTo, setConvertTo] = useState<License['type']>('annual');
  const [devices, setDevices] = useState(String(l.maxDevices));
  const act = async (path: string, body: unknown, ok: string) => {
    setM(null);
    try {
      await post(path, body);
      setM({ ok: true, text: ok });
      setReason('');
      onChanged();
    } catch (err) {
      setM({ ok: false, text: err instanceof ApiError ? err.message : 'That did not work.' });
    }
  };
  return (
    <Card
      title={`${TYPE_LABEL[l.type]} licence · …${l.keyHint}`}
      action={<Pill value={l.status} />}
    >
      <dl className="grid grid-cols-[11rem_1fr] gap-y-1 text-sm" data-testid={`license-${l.id}`}>
        <Row k="Licence id" v={<span className="font-mono text-xs">{l.id}</span>} />
        <Row
          k="Valid"
          v={`${fmtDate(l.validFrom)} – ${l.expiresAt ? fmtDate(l.expiresAt) : 'no end date'}`}
        />
        <Row
          k="Computers"
          v={`${l.activeDevices} active of ${l.maxDevices} allowed · branches ${l.maxBranches}`}
        />
        <Row
          k="After expiry"
          v={`warn ${l.policy.renewalWarningDays} d before · grace ${l.policy.graceDays} d · emergency ${l.policy.emergencyDays} d`}
        />
      </dl>
      <div>
        <h3 className="mb-1 text-[13px] font-semibold">Computers</h3>
        <table className="w-full text-[13px]">
          <thead className="text-left text-xs text-ink-subtle">
            <tr>
              <th className="py-1 font-medium">Installation</th>
              <th className="font-medium">Name</th>
              <th className="font-medium">Activated</th>
              <th className="font-medium">Last seen</th>
              <th className="font-medium">State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {l.installations.map((i) => (
              <tr key={i.id} className="border-t border-line">
                <td className="py-1 font-mono text-xs">{i.deviceId}</td>
                <td>
                  {i.label || '—'}
                  <span className="block text-xs text-ink-subtle">Desktop {i.appVersion}</span>
                </td>
                <td>{fmt(i.activatedAt)}</td>
                <td>{fmt(i.lastSeenAt)}</td>
                <td>
                  <Pill value={i.status} />
                  {i.restricted && (
                    <div className="mt-2 max-w-48 text-xs text-amber-800">
                      <strong>Restriction configured</strong>
                      <p>{i.restrictionReason}</p>
                      <p>Delivered at the next licence check. Requires desktop 0.1.1+.</p>
                    </div>
                  )}
                  {i.releaseReason && (
                    <span className="block text-xs text-ink-subtle">{i.releaseReason}</span>
                  )}
                </td>
                <td className="space-x-1 text-right">
                  {canWrite && (
                    <Button
                      className="h-7 text-xs"
                      onClick={async () => {
                        try {
                          const r = await post<{ license: unknown }>(
                            `/vendor/v1/installations/${i.id}/entitlement`,
                          );
                          downloadLicense(
                            r.license,
                            `PharmaPro-${l.keyHint}-${i.deviceId.slice(4, 12)}`,
                          );
                        } catch (err) {
                          setM({
                            ok: false,
                            text:
                              err instanceof ApiError ? err.message : 'Could not create the file.',
                          });
                        }
                      }}
                    >
                      Licence file
                    </Button>
                  )}
                  {canRelease && i.status === 'active' && (
                    <div className="flex flex-wrap justify-end gap-2">
                      <RestrictionButton installation={i} onDone={onChanged} setM={setM} />
                      <ReleaseButton installationId={i.id} onDone={onChanged} setM={setM} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {l.installations.length === 0 && (
              <tr>
                <td colSpan={6} className="py-2 text-ink-subtle">
                  Not activated on any computer yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {canWrite && l.status !== 'revoked' && (
        <div className="space-y-3 border-t border-line pt-3">
          <Field
            label="Reason (recorded in the history)"
            value={reason}
            onChange={setReason}
            required
          />
          <div className="flex flex-wrap items-end gap-2">
            {l.type !== 'lifetime' && (
              <>
                <div className="w-28">
                  <Field label="Extend (days)" value={days} onChange={setDays} />
                </div>
                <Button
                  onClick={() =>
                    act(
                      `/vendor/v1/licenses/${l.id}/renew`,
                      { extendDays: Number(days), reason },
                      'Renewed. The computer receives it at its next online check, or send the licence file.',
                    )
                  }
                >
                  Renew
                </Button>
              </>
            )}
            <div className="w-40">
              <Select
                label="Convert to"
                value={convertTo}
                onChange={setConvertTo}
                options={[
                  ['monthly', 'Monthly'],
                  ['annual', 'Annual'],
                  ['lifetime', 'Lifetime'],
                ]}
              />
            </div>
            <Button
              onClick={() =>
                act(
                  `/vendor/v1/licenses/${l.id}/convert`,
                  { type: convertTo, reason },
                  'Converted. Activations and pharmacy data are unchanged.',
                )
              }
            >
              Convert
            </Button>
            <div className="w-28">
              <Field label="Computers" value={devices} onChange={setDevices} />
            </div>
            <Button
              onClick={() =>
                act(
                  `/vendor/v1/licenses/${l.id}/terms`,
                  { maxDevices: Number(devices), maxBranches: l.maxBranches, reason },
                  'Terms changed.',
                )
              }
            >
              Change limit
            </Button>
            {l.status === 'active' ? (
              <Button
                variant="danger"
                onClick={() =>
                  act(
                    `/vendor/v1/licenses/${l.id}/status`,
                    { status: 'suspended', reason },
                    'Suspended.',
                  )
                }
              >
                Suspend
              </Button>
            ) : (
              <Button
                onClick={() =>
                  act(
                    `/vendor/v1/licenses/${l.id}/status`,
                    { status: 'active', reason },
                    'Reinstated.',
                  )
                }
              >
                Reinstate
              </Button>
            )}
            <Button
              variant="danger"
              onClick={() => {
                if (window.confirm('Revoke this licence permanently? This cannot be undone.'))
                  void act(
                    `/vendor/v1/licenses/${l.id}/status`,
                    { status: 'revoked', reason },
                    'Revoked.',
                  );
              }}
            >
              Revoke…
            </Button>
          </div>
        </div>
      )}
      <Message m={m} />
      {l.changes.length > 0 && (
        <details>
          <summary className="cursor-pointer text-[13px] font-medium text-accent-700">
            Licence history ({l.changes.length})
          </summary>
          <ul className="mt-2 space-y-1 text-[13px]">
            {l.changes.map((c, i) => (
              <li key={i}>
                <span className="text-ink-subtle">{fmt(c.at)}</span> · <strong>{c.change}</strong>{' '}
                by {c.by}: {c.reason}
                {c.toExpiry && ` (until ${fmtDate(c.toExpiry)})`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function RestrictionButton({
  installation,
  onDone,
  setM,
}: {
  installation: Installation;
  onDone: () => void;
  setM: (m: Msg) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  if (!open)
    return (
      <Button
        className="h-7 text-xs"
        variant={installation.restricted ? 'secondary' : 'danger'}
        onClick={() => setOpen(true)}
      >
        {installation.restricted ? 'Remove restriction' : 'Restrict PC…'}
      </Button>
    );
  return (
    <div className="w-full max-w-sm space-y-3 rounded-xl border border-line bg-surface p-4 text-left">
      <p className="font-medium">
        {installation.restricted ? 'Restore this computer’s access' : 'Restrict this computer'}
      </p>
      <p className="text-xs text-ink-subtle">
        {installation.label || installation.deviceId} · Applies after its next online licence check.
        Offline computers cannot receive changes immediately. Desktop 0.1.1 or later enforces
        installation restrictions; older builds must be updated.
      </p>
      <Field
        label="Reason for installation restriction"
        value={reason}
        onChange={setReason}
        required
      />
      <label className="flex items-start gap-2 text-xs">
        <input
          className="mt-0.5"
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        I confirm this applies only to this PC. Records, backups, reports and returns remain
        available.
      </label>
      <div className="flex gap-2">
        <Button
          variant="danger"
          disabled={busy || reason.trim().length < 3 || !confirmed}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await post<{ delivery: string }>(
                `/vendor/v1/installations/${installation.id}/restriction`,
                { restricted: !installation.restricted, reason },
              );
              setM({ ok: true, text: r.delivery });
              setOpen(false);
              onDone();
            } catch (e) {
              setM({
                ok: false,
                text: e instanceof ApiError ? e.message : 'Could not change restriction.',
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Saving…' : installation.restricted ? 'Restore access' : 'Confirm restriction'}
        </Button>
        <Button disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ReleaseButton({
  installationId,
  onDone,
  setM,
}: {
  installationId: string;
  onDone: () => void;
  setM: (m: Msg) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [check, setCheck] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <Button className="h-7 text-xs" variant="danger" onClick={() => setOpen(true)}>
        Unpair PC…
      </Button>
    );
  return (
    <div className="mt-2 space-y-2 rounded-md border border-line p-2 text-left">
      <p className="max-w-sm text-xs text-ink-subtle">
        Unpair this licence activation and free its computer slot. The PC receives the change at its
        next licence check; its pharmacy records are kept.
      </p>
      <Field label="Why (broken, stolen, replaced…)" value={reason} onChange={setReason} />
      <Field
        label="How you verified the customer"
        value={check}
        onChange={setCheck}
        hint="e.g. called the owner on the registered number"
      />
      <div className="flex gap-2">
        <Button
          variant="danger"
          className="h-7 text-xs"
          disabled={busy || reason.trim().length < 3 || check.trim().length < 5}
          onClick={async () => {
            setBusy(true);
            try {
              await post(`/vendor/v1/installations/${installationId}/release`, {
                reason,
                identityCheck: check,
              });
              setM({
                ok: true,
                text: 'PC unpaired. The activation slot is available for a replacement. The old PC receives the change at its next signed licence check.',
              });
              setOpen(false);
              onDone();
            } catch (err) {
              setM({
                ok: false,
                text: err instanceof ApiError ? err.message : 'Could not unpair PC.',
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          Confirm unpair PC
        </Button>
        <Button className="h-7 text-xs" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function CustomerDetails({
  customer,
  canWrite,
  onSaved,
}: {
  customer: Customer;
  canWrite: boolean;
  onSaved: () => void;
}) {
  const [f, setF] = useState(customer);
  const [m, setM] = useState<Msg>(null);
  const set = (k: keyof Customer) => (v: string) => setF({ ...f, [k]: v });
  return (
    <Card title="Business and contact details">
      <form
        className="grid gap-3 sm:grid-cols-2"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const { businessName, contactName, phone, email, city, address } = f;
            await post(`/vendor/v1/customers/${customer.id}`, {
              businessName,
              contactName,
              phone,
              email,
              city,
              address,
            });
            setM({ ok: true, text: 'Saved.' });
            onSaved();
          } catch (err) {
            setM({ ok: false, text: err instanceof ApiError ? err.message : 'Could not save.' });
          }
        }}
      >
        <Field
          label="Pharmacy (business) name"
          value={f.businessName}
          onChange={set('businessName')}
        />
        <Field label="Contact person" value={f.contactName} onChange={set('contactName')} />
        <Field label="Phone" value={f.phone} onChange={set('phone')} />
        <Field label="E-mail" value={f.email} onChange={set('email')} />
        <Field label="City" value={f.city} onChange={set('city')} />
        <Field label="Address" value={f.address} onChange={set('address')} />
        {canWrite && (
          <div className="flex items-end">
            <Button type="submit" variant="primary">
              Save details
            </Button>
          </div>
        )}
      </form>
      <Message m={m} />
    </Card>
  );
}

function Notes({
  customerId,
  notes,
  onAdded,
  canWrite,
}: {
  customerId: string;
  notes: Detail['notes'];
  onAdded: () => void;
  canWrite: boolean;
}) {
  const [body, setBody] = useState('');
  const [m, setM] = useState<Msg>(null);
  return (
    <Card title="Internal notes">
      <ul className="space-y-2 text-sm">
        {notes.map((n) => (
          <li key={n.id} className="rounded-md bg-surface-muted px-3 py-2">
            <p className="whitespace-pre-wrap">{n.body}</p>
            <p className="mt-0.5 text-xs text-ink-subtle">
              {n.by} · {fmt(n.at)}
            </p>
          </li>
        ))}
      </ul>
      {canWrite && (
        <form
          className="flex items-end gap-2"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await post(`/vendor/v1/customers/${customerId}/notes`, { body });
              setBody('');
              onAdded();
            } catch (err) {
              setM({
                ok: false,
                text: err instanceof ApiError ? err.message : 'Could not add the note.',
              });
            }
          }}
        >
          <div className="flex-1">
            <Field
              label="Add a note (vendor staff only; never shown to the pharmacy)"
              value={body}
              onChange={setBody}
            />
          </div>
          <Button type="submit" disabled={!body.trim()}>
            Add note
          </Button>
        </form>
      )}
      <Message m={m} />
    </Card>
  );
}

type Staff = { id: string; displayName: string; role: string; status: string };

/** Organisation lifecycle (suspend / reinstate / archive, with a reason) and account management. */
function Organisation({
  customer,
  canLifecycle,
  canManage,
  onSaved,
}: {
  customer: Customer;
  canLifecycle: boolean;
  canManage: boolean;
  onSaved: () => void;
}) {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [acct, setAcct] = useState({
    supportRepId: customer.supportRepId ?? '',
    onboardingStatus: customer.onboardingStatus,
    renewalStatus: customer.renewalStatus,
  });
  const [reason, setReason] = useState('');
  const [m, setM] = useState<Msg>(null);
  useEffect(() => {
    get<{ staff: Staff[] }>('/vendor/v1/staff').then(
      (r) => setStaff(r.staff.filter((x) => x.status === 'active')),
      () => undefined,
    );
  }, []);
  const lifecycle = async (status: Customer['status']) => {
    try {
      await post(`/vendor/v1/customers/${customer.id}/status`, { status, reason });
      setReason('');
      setM({ ok: true, text: `Organisation is now ${status}.` });
      onSaved();
    } catch (err) {
      setM({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Could not change the status.',
      });
    }
  };
  return (
    <Card title="Organisation and account">
      <div className="grid gap-3 sm:grid-cols-3">
        <Select
          label="Support representative"
          value={acct.supportRepId}
          onChange={(v) => setAcct({ ...acct, supportRepId: v })}
          options={[
            ['', 'Not assigned'],
            ...staff.map((x) => [x.id, x.displayName] as [string, string]),
          ]}
        />
        <Select
          label="Onboarding"
          value={acct.onboardingStatus}
          onChange={(v) =>
            setAcct({ ...acct, onboardingStatus: v as Customer['onboardingStatus'] })
          }
          options={[
            ['not_started', 'Not started'],
            ['installing', 'Installing'],
            ['training', 'Training'],
            ['live', 'Live'],
          ]}
        />
        <Select
          label="Renewal"
          value={acct.renewalStatus}
          onChange={(v) => setAcct({ ...acct, renewalStatus: v as Customer['renewalStatus'] })}
          options={[
            ['none', 'No action'],
            ['due_soon', 'Due soon'],
            ['contacted', 'Contacted'],
            ['renewed', 'Renewed'],
            ['lapsed', 'Lapsed'],
          ]}
        />
      </div>
      {canManage && (
        <div className="mt-3">
          <Button
            onClick={async () => {
              try {
                await post(`/vendor/v1/customers/${customer.id}/account`, {
                  ...acct,
                  supportRepId: acct.supportRepId || null,
                });
                setM({ ok: true, text: 'Account details saved.' });
                onSaved();
              } catch (err) {
                setM({
                  ok: false,
                  text: err instanceof ApiError ? err.message : 'Could not save.',
                });
              }
            }}
          >
            Save account details
          </Button>
        </div>
      )}
      {canLifecycle && (
        <div className="mt-4 space-y-2 border-t border-line pt-3">
          <Field
            label="Reason (required, recorded in the audit)"
            value={reason}
            onChange={setReason}
          />
          <div className="flex flex-wrap gap-2">
            {customer.status !== 'suspended' && (
              <Button
                variant="danger"
                disabled={reason.trim().length < 3}
                onClick={() => void lifecycle('suspended')}
              >
                Suspend organisation
              </Button>
            )}
            {customer.status !== 'active' && (
              <Button disabled={reason.trim().length < 3} onClick={() => void lifecycle('active')}>
                Reinstate
              </Button>
            )}
            {customer.status !== 'archived' && (
              <Button
                variant="ghost"
                disabled={reason.trim().length < 3}
                onClick={() => void lifecycle('archived')}
              >
                Archive
              </Button>
            )}
          </div>
          <p className="text-xs text-ink-subtle">
            Suspending an organisation is an account status for our team. It does not change any
            licence or reach the pharmacy's computers; licence actions are separate and signed.
          </p>
        </div>
      )}
      <Message m={m} />
    </Card>
  );
}
