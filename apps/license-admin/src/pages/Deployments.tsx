import { useCallback, useEffect, useState } from 'react';
import { ApiError, fmt, get, post } from '../lib/api';
import { Button, Card, Field, Message, Pill, Select } from '../ui';

type Channel = 'development' | 'qa' | 'pilot' | 'stable';
interface Deployment {
  installationId: string;
  customerId: string;
  customerName: string;
  deviceId: string;
  label: string;
  role: 'main' | 'client' | 'unknown';
  branchCode: string;
  counterCode: string;
  appVersion: string;
  outdated: boolean;
  releaseChannel: Channel;
  updateStatus: string;
  licenseStatus: string;
  licenseType: string;
  licenseExpiresAt: string | null;
  lastSeenAt: string;
  online: boolean;
}

/**
 * Deployment registry (Phase 2 foundation): every activated PharmaPro computer, its version,
 * release channel and last contact. "Online" means seen in the last 15 minutes, never assumed.
 * Remote updates are NOT enabled: channels are assignments for the future update service.
 */
export function DeploymentsPage({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState<'' | 'online' | 'offline' | 'outdated'>('');
  const [channel, setChannel] = useState<'' | Channel>('');
  const [data, setData] = useState<{ latestVersion: string | null; items: Deployment[] } | null>(
    null,
  );
  const [editing, setEditing] = useState<Deployment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ latestVersion: string | null; items: Deployment[] }>('/vendor/v1/deployments', {
      status,
      channel,
    }).then(setData, (e: unknown) =>
      setError(e instanceof ApiError ? e.message : 'Could not load deployments.'),
    );
  }, [status, channel]);
  useEffect(load, [load]);
  const items = data?.items ?? [];
  return (
    <div className="max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Deployments</h1>
          <p className="text-sm text-ink-subtle">
            Every activated computer across all customers. Newest version seen:{' '}
            <strong>{data?.latestVersion ?? '—'}</strong>. Remote updates are not enabled yet.
          </p>
        </div>
        <div className="flex gap-2">
          <Select
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              ['', 'All'],
              ['online', 'Online (15 min)'],
              ['offline', 'Offline'],
              ['outdated', 'Outdated'],
            ]}
          />
          <Select
            label="Channel"
            value={channel}
            onChange={setChannel}
            options={[
              ['', 'All'],
              ['development', 'Development'],
              ['qa', 'QA / staging'],
              ['pilot', 'Pilot'],
              ['stable', 'Stable'],
            ]}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="deployment-stats">
        {[
          ['Computers', items.length],
          ['Online now', items.filter((d) => d.online).length],
          ['Outdated', items.filter((d) => d.outdated).length],
          ['Licence not active', items.filter((d) => d.licenseStatus !== 'active').length],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line bg-surface p-3">
            <p className="text-xs text-ink-subtle">{k}</p>
            <p className="text-2xl font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      {error && <Message m={{ ok: false, text: error }} />}
      <Card title="Computers">
        <table className="w-full text-[13px]" aria-label="Deployments">
          <thead className="text-left text-xs text-ink-subtle">
            <tr>
              <th className="py-1 font-medium">Customer</th>
              <th className="font-medium">Computer</th>
              <th className="font-medium">Version</th>
              <th className="font-medium">Channel</th>
              <th className="font-medium">Licence</th>
              <th className="font-medium">Last contact</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((d) => (
              <tr key={d.installationId} className="border-t border-line align-top">
                <td className="py-1.5">
                  <a
                    className="text-accent-700 hover:underline"
                    href={`#/customer/${d.customerId}`}
                  >
                    {d.customerName}
                  </a>
                </td>
                <td>
                  {d.label || d.deviceId.slice(0, 12)}
                  <span className="block text-xs text-ink-subtle">
                    {d.role === 'main'
                      ? 'Main counter'
                      : d.role === 'client'
                        ? 'Counter'
                        : 'Role unknown'}
                    {d.branchCode && ` · ${d.branchCode}`}
                    {d.counterCode && ` / ${d.counterCode}`}
                  </span>
                </td>
                <td className="tabular-nums">
                  {d.appVersion || '—'} {d.outdated && <Pill value="outdated" />}
                </td>
                <td>{d.releaseChannel}</td>
                <td>
                  <Pill value={d.licenseStatus} />
                </td>
                <td>
                  <span className={d.online ? 'text-ok-700' : 'text-ink-muted'}>
                    {d.online ? 'Online' : 'Offline'}
                  </span>
                  <span className="block text-xs text-ink-subtle">{fmt(d.lastSeenAt)}</span>
                </td>
                <td className="text-right">
                  {canManage && (
                    <Button variant="ghost" onClick={() => setEditing(d)}>
                      Edit
                    </Button>
                  )}
                </td>
              </tr>
            ))}
            {data && items.length === 0 && (
              <tr>
                <td colSpan={7} className="py-3 text-ink-subtle">
                  No computers match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      {editing && (
        <EditDeployment
          key={editing.installationId}
          d={editing}
          onDone={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function EditDeployment({ d, onDone }: { d: Deployment; onDone: () => void }) {
  const [f, setF] = useState({
    releaseChannel: d.releaseChannel,
    role: d.role,
    branchCode: d.branchCode,
    counterCode: d.counterCode,
    reason: '',
  });
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Card title={`Edit ${d.label || d.deviceId.slice(0, 12)} (${d.customerName})`}>
      <div className="grid gap-3 sm:grid-cols-4">
        <Select
          label="Release channel"
          value={f.releaseChannel}
          onChange={(v) => setF({ ...f, releaseChannel: v })}
          options={[
            ['development', 'Development'],
            ['qa', 'QA / staging'],
            ['pilot', 'Pilot'],
            ['stable', 'Stable'],
          ]}
        />
        <Select
          label="Role"
          value={f.role}
          onChange={(v) => setF({ ...f, role: v })}
          options={[
            ['main', 'Main counter (branch server)'],
            ['client', 'Counter'],
            ['unknown', 'Unknown'],
          ]}
        />
        <Field
          label="Branch code"
          value={f.branchCode}
          onChange={(v) => setF({ ...f, branchCode: v })}
        />
        <Field
          label="Counter no."
          value={f.counterCode}
          onChange={(v) => setF({ ...f, counterCode: v })}
        />
      </div>
      <div className="mt-3 flex items-end gap-2">
        <div className="flex-1">
          <Field
            label="Reason (required, recorded in the audit)"
            value={f.reason}
            onChange={(v) => setF({ ...f, reason: v })}
          />
        </div>
        <Button
          variant="primary"
          disabled={f.reason.trim().length < 3}
          onClick={async () => {
            try {
              await post(`/vendor/v1/deployments/${d.installationId}`, f);
              onDone();
            } catch (e) {
              setM({ ok: false, text: e instanceof ApiError ? e.message : 'Could not save.' });
            }
          }}
        >
          Save
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <Message m={m} />
    </Card>
  );
}
