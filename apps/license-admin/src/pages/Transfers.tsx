import { useCallback, useEffect, useState } from 'react';
import { ApiError, fmt, get, post } from '../lib/api';
import type { Transfer } from '../lib/api';
import { Button, Card, Field, Message, Pill, Select } from '../ui';

export function TransfersPage({ canWrite }: { canWrite: boolean }) {
  const [status, setStatus] = useState<'requested' | 'approved' | 'rejected'>('requested');
  const [rows, setRows] = useState<Transfer[]>([]);
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(
    () => get<{ transfers: Transfer[] }>('/vendor/v1/transfers', { status }),
    [status],
  );
  useEffect(() => {
    let alive = true;
    load().then(
      (r) => alive && setRows(r.transfers),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [load]);
  return (
    <div className="max-w-5xl space-y-4">
      <h1 className="text-xl font-semibold">Transfer requests</h1>
      <p className="text-sm text-ink-subtle">
        A replacement computer asked to take over a licence. Confirm the customer's identity before
        approving; approving releases the old computer.
      </p>
      <div className="w-56">
        <Select
          label="Show"
          value={status}
          onChange={setStatus}
          options={[
            ['requested', 'Waiting for a decision'],
            ['approved', 'Approved'],
            ['rejected', 'Rejected'],
          ]}
        />
      </div>
      <Message m={m} />
      {rows.map((t) => (
        <TransferCard
          key={t.id}
          t={t}
          canWrite={canWrite}
          onDone={async (text) => {
            setM({ ok: true, text });
            setRows((await load()).transfers);
          }}
          onError={(text) => setM({ ok: false, text })}
        />
      ))}
      {rows.length === 0 && <p className="text-sm text-ink-subtle">Nothing here.</p>}
    </div>
  );
}

function TransferCard({
  t,
  canWrite,
  onDone,
  onError,
}: {
  t: Transfer;
  canWrite: boolean;
  onDone: (m: string) => void;
  onError: (m: string) => void;
}) {
  const [check, setCheck] = useState('');
  const decide = async (approve: boolean) => {
    try {
      await post(`/vendor/v1/transfers/${t.id}/decision`, { approve, identityCheck: check });
      onDone(
        approve
          ? 'Approved: the old computer is released; the customer can now activate the new one.'
          : 'Rejected.',
      );
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Could not record the decision.');
    }
  };
  return (
    <Card title={t.customerName ?? t.licenseId} action={<Pill value={t.status} />}>
      <dl className="grid grid-cols-[10rem_1fr] gap-y-1 text-sm">
        <dt className="text-ink-subtle">Licence</dt>
        <dd>
          <a className="text-accent-700 hover:underline" href={`#/customer/${t.customerId}`}>
            {t.licenseId}
          </a>
        </dd>
        <dt className="text-ink-subtle">New computer</dt>
        <dd className="font-mono text-xs">{t.toDeviceId}</dd>
        <dt className="text-ink-subtle">Reason given</dt>
        <dd>{t.reason}</dd>
        <dt className="text-ink-subtle">Requested</dt>
        <dd>{fmt(t.requestedAt)}</dd>
        {t.identityCheck && (
          <>
            <dt className="text-ink-subtle">Identity check</dt>
            <dd>{t.identityCheck}</dd>
          </>
        )}
      </dl>
      {canWrite && t.status === 'requested' && (
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <div className="min-w-72 flex-1">
            <Field
              label="How you verified the customer (required)"
              value={check}
              onChange={setCheck}
            />
          </div>
          <Button
            variant="primary"
            disabled={check.trim().length < 3}
            onClick={() => void decide(true)}
          >
            Approve transfer
          </Button>
          <Button
            variant="danger"
            disabled={check.trim().length < 3}
            onClick={() => void decide(false)}
          >
            Reject
          </Button>
        </div>
      )}
    </Card>
  );
}
