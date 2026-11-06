import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../lib/api';
import { Button, Card } from '../components/kit';

export function SupportConsentBanner() {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const refresh = () =>
      void apiGet<State>('/owner/v1/auth/support/grants').then(
        (s) =>
          setActive(
            s.grants.filter((g) => !g.revokedAt && Date.parse(g.expiresAt) > Date.now()).length,
          ),
        () => setActive(0),
      );
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);
  return active ? (
    <div role="status" className="border-b border-warn-200 bg-warn-50 px-4 py-2 text-sm">
      {active} temporary vendor support grant(s) active.{' '}
      <a href="#/account" className="underline">
        Review or revoke access
      </a>
    </div>
  ) : null;
}

type Grant = {
  id: string;
  operatorId: string;
  installationId: string;
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  purpose: string | null;
};
type SupportRequest = {
  id: string;
  operatorId: string;
  operatorName: string;
  purpose: string;
  scopes: string[];
  minutes: number;
  expiresAt: string;
};
type State = {
  requests: SupportRequest[];
  grants: Grant[];
  audit: Array<{ at: string; action: string; detail: string }>;
};
export function SupportConsentSection() {
  const [state, setState] = useState<State | null>(null),
    [operator, setOperator] = useState('');
  const [overview, setOverview] = useState(false),
    [minutes, setMinutes] = useState('15');
  const [purpose, setPurpose] = useState('');
  const [request, setRequest] = useState<SupportRequest | null>(null);
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const refresh = () => apiGet<State>('/owner/v1/auth/support/grants').then(setState);
  useEffect(() => {
    void refresh().catch(() => setState(null));
  }, []);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
      setMessage('Support permissions updated.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Support request refused.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Vendor support access" padded className="max-w-lg">
      {!state ? (
        <p className="text-sm">
          Operational support is disabled or requires two-step verification. No vendor access is
          granted.
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm">
            Share only with the named support operator. Access is read-only, expires automatically,
            and can be revoked here at any time.
          </p>
          <button
            className="text-sm underline"
            onClick={() =>
              void refresh().catch(() => setMessage('Could not refresh support requests.'))
            }
          >
            Refresh support requests
          </button>
          {state.requests.map((r) => (
            <div className="rounded border p-3 text-sm" key={r.id}>
              <p>Request: {r.id}</p>
              <p>
                Vendor: {r.operatorName} ({r.operatorId})
              </p>
              <p>Purpose: {r.purpose}</p>
              <p>
                {r.scopes.join(', ')} · {r.minutes} minutes · approval expires {r.expiresAt}
              </p>
              <Button
                onClick={() => {
                  setRequest(r);
                  setOperator(r.operatorId);
                  setPurpose(r.purpose);
                  setMinutes(String(r.minutes));
                  setOverview(r.scopes.includes('overview'));
                }}
              >
                Review request
              </Button>
            </div>
          ))}
          {request && (
            <p className="text-sm">
              Reviewing request {request.id}. Confirm purpose and reduce scope/duration if
              appropriate.{' '}
              <button className="underline" onClick={() => setRequest(null)}>
                Use a new owner-initiated grant instead
              </button>
            </p>
          )}
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() =>
                apiPost('/owner/v1/auth/support/grants', {
                  operatorId: operator,
                  minutes: Number(minutes),
                  scopes: (overview ? ['accounts', 'overview'] : ['accounts']).filter(
                    (scope) => !request || request.scopes.includes(scope),
                  ),
                  purpose,
                  ...(request ? { requestId: request.id } : {}),
                }),
              );
            }}
          >
            <label className="block">
              Vendor operator ID
              <input
                className="block w-full rounded border p-2"
                required
                readOnly={!!request}
                value={operator}
                onChange={(e) => setOperator(e.target.value)}
              />
            </label>
            <label className="block">
              Support purpose
              <input
                className="block w-full rounded border p-2"
                required
                minLength={5}
                maxLength={500}
                value={purpose}
                readOnly={!!request}
                onChange={(e) => setPurpose(e.target.value)}
              />
            </label>
            <label className="block">
              Minutes (5–60)
              <input
                className="block w-full rounded border p-2"
                type="number"
                min="5"
                max={request?.minutes ?? 60}
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
              />
            </label>
            <label className="block">
              <input
                type="checkbox"
                checked={overview}
                disabled={!!request && !request.scopes.includes('overview')}
                onChange={(e) => setOverview(e.target.checked)}
              />{' '}
              Allow sales and cash overview (otherwise account identity only)
            </label>
            <Button type="submit" disabled={busy} variant="primary">
              Grant temporary support access
            </Button>
          </form>
          {state.grants.map((g) => (
            <div key={g.id} className="rounded border p-3 text-sm">
              <p>
                Grant ID: <code>{g.id}</code>
              </p>
              <p>Operator: {g.operatorId}</p>
              <p>Installation: {g.installationId}</p>
              <p>Approved purpose: {g.purpose ?? 'Legacy grant; fresh consent required'}</p>
              <p>
                {g.scopes.join(', ')} · expires {g.expiresAt}
              </p>
              {g.revokedAt ? (
                <p>Revoked</p>
              ) : (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void act(() => apiPost('/owner/v1/auth/support/revoke', { grantId: g.id }))
                  }
                >
                  Revoke access
                </Button>
              )}
            </div>
          ))}
          <details>
            <summary>Support activity</summary>
            {state.audit.map((a, i) => (
              <p key={i} className="text-sm">
                {a.at} · {a.action} · {a.detail}
              </p>
            ))}
          </details>
        </div>
      )}
      {message && (
        <p role="status" className="mt-2 text-sm">
          {message}
        </p>
      )}
    </Card>
  );
}
