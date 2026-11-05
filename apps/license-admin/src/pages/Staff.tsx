import { useCallback, useEffect, useState } from 'react';
import { ApiError, fmt, get, post } from '../lib/api';
import { Button, Card, Field, Message, Pill, Select } from '../ui';
import { StaffSecurity } from './StaffSecurity';

type Role = 'super_admin' | 'operations_admin' | 'support_engineer' | 'license_manager' | 'auditor';
interface Member {
  id: string;
  email?: string;
  displayName: string;
  role: Role;
  status: 'active' | 'disabled';
  mfaEnabled?: boolean;
  lastSignInAt?: string | null;
}
interface RoleInfo {
  id: Role;
  label: string;
  permissions: string[];
}

/** Vendor staff (our company only). Only a Super Admin changes accounts; never their own. */
export function StaffPage({
  canManage,
  selfId,
  onImpersonated,
}: {
  canManage: boolean;
  selfId: string;
  onImpersonated?: () => void;
}) {
  const [staff, setStaff] = useState<Member[]>([]);
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [form, setForm] = useState({
    email: '',
    displayName: '',
    role: 'support_engineer' as Role,
    reason: '',
  });
  const load = useCallback(() => {
    get<{ staff: Member[]; roles: RoleInfo[] }>('/vendor/v1/staff').then(
      (r) => {
        setStaff(r.staff);
        setRoles(r.roles);
      },
      (e: unknown) =>
        setM({ ok: false, text: e instanceof ApiError ? e.message : 'Could not load.' }),
    );
  }, []);
  useEffect(load, [load]);
  const label = (r: Role) => roles.find((x) => x.id === r)?.label ?? r;
  const act = async (path: string, body: unknown, ok: string) => {
    const reason = window.prompt('Reason (recorded in the audit):')?.trim();
    if (!reason || reason.length < 3) return;
    try {
      await post(path, { ...(body as object), reason });
      setM({ ok: true, text: ok });
      load();
    } catch (e) {
      setM({ ok: false, text: e instanceof ApiError ? e.message : 'Could not save.' });
    }
  };
  return (
    <div className="max-w-5xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Vendor staff</h1>
        <p className="text-sm text-ink-subtle">
          Our company's team only. Pharmacy owners and their staff never have accounts here.
          Two-step verification is mandatory for everyone.
        </p>
      </div>
      <Message m={m} />
      {link && (
        <Card title="One-time set-up link">
          <p className="text-sm">
            Give this link to the new staff member over a trusted channel. It works once and expires
            in 30 minutes; they choose a password and enrol two-step verification.
          </p>
          <code
            className="mt-2 block break-all rounded bg-surface-sunken p-2 text-xs"
            data-testid="setup-link"
          >
            {link}
          </code>
        </Card>
      )}
      <Card title="Team">
        <table className="w-full text-[13px]" aria-label="Vendor staff">
          <thead className="text-left text-xs text-ink-subtle">
            <tr>
              <th className="py-1 font-medium">Name</th>
              <th className="font-medium">Role</th>
              <th className="font-medium">Status</th>
              {canManage && <th className="font-medium">Two-step / last sign-in</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {staff.map((s) => (
              <tr key={s.id} className="border-t border-line align-top">
                <td className="py-1.5">
                  {s.displayName}{' '}
                  {s.id === selfId && <span className="text-ink-subtle">(you)</span>}
                  {s.email && <span className="block text-xs text-ink-subtle">{s.email}</span>}
                </td>
                <td>{label(s.role)}</td>
                <td>
                  <Pill value={s.status} />
                </td>
                {canManage && (
                  <td className="text-xs">
                    {s.mfaEnabled ? 'Enrolled' : 'Not yet'} ·{' '}
                    {s.lastSignInAt ? fmt(s.lastSignInAt) : 'never'}
                  </td>
                )}
                <td className="text-right">
                  {canManage && s.id !== selfId && (
                    <span className="flex flex-wrap justify-end gap-1">
                      {s.status === 'active' && s.role !== 'super_admin' && (
                        <Button
                          onClick={async () => {
                            const reason = window
                              .prompt(
                                'Support reason (recorded in audit; read-only access for 15 minutes):',
                              )
                              ?.trim();
                            if (!reason || reason.length < 5) return;
                            try {
                              await post('/vendor/v1/support/staff/start', {
                                targetId: s.id,
                                reason,
                              });
                              onImpersonated?.();
                            } catch (e) {
                              setM({
                                ok: false,
                                text:
                                  e instanceof ApiError
                                    ? e.message
                                    : 'Could not start impersonation.',
                              });
                            }
                          }}
                        >
                          Impersonate
                        </Button>
                      )}
                      {s.status === 'active' && (
                        <StaffSecurity
                          id={s.id}
                          onMessage={setM}
                          onLink={setLink}
                          onChanged={load}
                        />
                      )}
                      <select
                        aria-label={`Role of ${s.displayName}`}
                        className="h-8 rounded-md border border-line bg-surface px-2 text-xs"
                        value={s.role}
                        onChange={(e) =>
                          void act(
                            `/vendor/v1/staff/${s.id}/role`,
                            { role: e.target.value },
                            'Role changed; their sessions were ended.',
                          )
                        }
                      >
                        {roles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                      <Button
                        variant={s.status === 'active' ? 'danger' : 'secondary'}
                        onClick={() =>
                          void act(
                            `/vendor/v1/staff/${s.id}/status`,
                            { status: s.status === 'active' ? 'disabled' : 'active' },
                            s.status === 'active' ? 'Account disabled.' : 'Account enabled.',
                          )
                        }
                      >
                        {s.status === 'active' ? 'Disable' : 'Enable'}
                      </Button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {canManage && (
        <Card title="Add a staff member">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="E-mail"
              value={form.email}
              onChange={(v) => setForm({ ...form, email: v })}
            />
            <Field
              label="Name"
              value={form.displayName}
              onChange={(v) => setForm({ ...form, displayName: v })}
            />
            <Select
              label="Role"
              value={form.role}
              onChange={(v) => setForm({ ...form, role: v })}
              options={roles.map((r) => [r.id, r.label] as [Role, string])}
            />
            <Field
              label="Reason (recorded in the audit)"
              value={form.reason}
              onChange={(v) => setForm({ ...form, reason: v })}
            />
          </div>
          <div className="mt-3">
            <Button
              variant="primary"
              disabled={form.reason.trim().length < 3}
              onClick={async () => {
                try {
                  const r = await post<{ setupToken: string }>('/vendor/v1/staff', form);
                  setLink(
                    `${window.location.origin}${window.location.pathname}#/setup/${r.setupToken}`,
                  );
                  setForm({ email: '', displayName: '', role: 'support_engineer', reason: '' });
                  load();
                } catch (e) {
                  setM({
                    ok: false,
                    text: e instanceof ApiError ? e.message : 'Could not create.',
                  });
                }
              }}
            >
              Create account and set-up link
            </Button>
          </div>
        </Card>
      )}
      <Card title="What each role may do">
        <table className="w-full text-[13px]">
          <tbody>
            {roles.map((r) => (
              <tr key={r.id} className="border-t border-line align-top">
                <td className="w-56 py-1.5 font-medium">{r.label}</td>
                <td className="text-xs text-ink-muted">{r.permissions.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
