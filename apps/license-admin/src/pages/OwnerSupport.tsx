import { useState, useEffect } from 'react';
import { ApiError, get, post } from '../lib/api';
import type { SupportContext } from '../lib/api';
import { Button, Card, Field, Message, Select } from '../ui';
type Account = { id: string; email: string; displayName: string };
type OwnerView = {
  owner: Account;
  from: string;
  to: string;
  overview: {
    sales: { count: number; grossPaisa: number };
    returns: { count: number; refundedPaisa: number };
    netSalesPaisa: number;
    cash: { netPaisa: number };
  };
};
export function OwnerSupportPage({
  customerId,
  support,
  onChanged,
}: {
  customerId: string;
  support?: SupportContext | null;
  onChanged: () => void;
}) {
  const [reason, setReason] = useState('');
  const [grantId, setGrantId] = useState('');
  const [minutes, setMinutes] = useState('15');
  const [overview, setOverview] = useState(false);
  const [requestMessage, setRequestMessage] = useState('');
  const [operatorId, setOperatorId] = useState('');
  useEffect(() => {
    void get<{ admin: { id: string } }>('/vendor/v1/auth/me').then(
      (r) => setOperatorId(r.admin.id),
      () => undefined,
    );
  }, []);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [ownerId, setOwnerId] = useState('');
  const [view, setView] = useState<OwnerView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (support?.kind !== 'owner') return;
    let alive = true;
    void get<OwnerView>('/vendor/v1/support/owner/view').then(
      (r) => {
        if (alive) setView(r);
      },
      (e) => {
        if (alive) setError(e instanceof ApiError ? e.message : 'Could not load the owner view.');
      },
    );
    return () => {
      alive = false;
    };
  }, [support]);
  if (support?.kind === 'owner')
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold">Pharmacy owner view</h1>
        <p className="text-sm text-ink-subtle">
          Read-only overview as {support.targetName}. The owner’s account, password and sessions are
          unchanged.
        </p>
        {error && <Message m={{ ok: false, text: error }} />}
        {view && (
          <>
            <p className="text-sm text-ink-subtle">
              {view.from} – {view.to} · {view.owner.email}
            </p>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[
                ['Sales', String(view.overview.sales.count)],
                [
                  'Gross sales',
                  `Rs ${(view.overview.sales.grossPaisa / 100).toLocaleString('en-PK', { minimumFractionDigits: 2 })}`,
                ],
                [
                  'Net sales',
                  `Rs ${(view.overview.netSalesPaisa / 100).toLocaleString('en-PK', { minimumFractionDigits: 2 })}`,
                ],
                ['Returns', String(view.overview.returns.count)],
              ].map(([title, value]) => (
                <Card key={title} title={title}>
                  <p className="text-2xl font-semibold">{value}</p>
                </Card>
              ))}
            </div>
          </>
        )}
      </div>
    );
  return (
    <div className="max-w-2xl space-y-5">
      <h1 className="text-2xl font-semibold">View as pharmacy owner</h1>
      <p className="text-sm text-ink-subtle">
        A 15-minute, read-only support session for a connected customer. Your real operator identity
        and reason are recorded in both audit logs.
      </p>
      {error && <Message m={{ ok: false, text: error }} />}
      <Card title="Support access">
        <div className="space-y-4">
          <p className="text-sm">
            Ask the pharmacy owner to grant access to operator ID <code>{operatorId}</code>. An
            operator reason does not replace owner consent.
          </p>
          <Field
            label="Owner-issued support grant ID"
            value={grantId}
            onChange={setGrantId}
            required
          />
          <Field label="Support reason" value={reason} onChange={setReason} required />
          <Field label="Requested minutes (5–60)" value={minutes} onChange={setMinutes} required />
          <label className="block text-sm">
            <input
              type="checkbox"
              checked={overview}
              onChange={(e) => setOverview(e.target.checked)}
            />{' '}
            Request sales and cash overview
          </label>
          <Button
            disabled={
              busy ||
              reason.trim().length < 5 ||
              !Number.isInteger(Number(minutes)) ||
              Number(minutes) < 5 ||
              Number(minutes) > 60
            }
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const r = await post<{ requestId: string; expiresAt: string }>(
                  '/vendor/v1/support/owner/request',
                  {
                    customerId,
                    reason,
                    minutes: Number(minutes),
                    scopes: overview ? ['accounts', 'overview'] : ['accounts'],
                  },
                );
                setRequestMessage(
                  `Request ${r.requestId} awaits owner approval until ${r.expiresAt}. No operational access has been granted.`,
                );
              } catch (e) {
                setError(e instanceof ApiError ? e.message : 'Could not request access.');
              } finally {
                setBusy(false);
              }
            }}
          >
            Request owner approval
          </Button>
          {requestMessage && (
            <p role="status" className="text-sm">
              {requestMessage}
            </p>
          )}
          {!accounts ? (
            <Button
              variant="primary"
              disabled={busy || reason.trim().length < 5}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  const r = await post<{ accounts: Account[] }>(
                    '/vendor/v1/support/owner/accounts',
                    { customerId, reason, grantId },
                  );
                  setAccounts(r.accounts);
                  setOwnerId(r.accounts[0]?.id ?? '');
                } catch (e) {
                  setError(e instanceof ApiError ? e.message : 'Could not load owner accounts.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Connecting…' : 'Find owner accounts'}
            </Button>
          ) : (
            <>
              <Select
                label="Pharmacy owner"
                value={ownerId}
                onChange={setOwnerId}
                options={accounts.map((a) => [a.id, `${a.displayName} (${a.email})`])}
              />
              {accounts.length === 0 && (
                <p className="text-sm text-ink-subtle">
                  This customer has no active owner accounts.
                </p>
              )}
              <Button
                variant="primary"
                disabled={busy || !ownerId || reason.trim().length < 5}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await post('/vendor/v1/support/owner/start', {
                      customerId,
                      ownerId,
                      reason,
                      grantId,
                    });
                    onChanged();
                  } catch (e) {
                    setError(
                      e instanceof ApiError ? e.message : 'Could not start support session.',
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Start owner impersonation
              </Button>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
