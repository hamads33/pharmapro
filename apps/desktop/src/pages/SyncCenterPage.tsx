import {
  CheckCircle2,
  Cloud,
  CloudOff,
  KeyRound,
  Link2Off,
  RefreshCw,
  Scale,
  TriangleAlert,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { SyncStatus } from '@pharmapro/contracts';
import { AdminOnly } from '../components/AdminOnly';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import type { ChipTone } from '../components/Chip';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormField } from '../components/FormField';
import { Notice } from '../components/Notice';
import { PageHeader } from '../components/PageHeader';
import { TextField, useFieldErrors } from '../components/form';
import { useAuth } from '../lib/auth';
import { call } from '../lib/bridge';
import { cx } from '../lib/cx';
import { formatDateTime } from '../lib/format';
import type { Loadable } from '../lib/useSystemStatus';

const PHASE: Record<SyncStatus['phase'], { tone: ChipTone; label: string }> = {
  not_configured: { tone: 'neutral', label: 'Setup required' },
  idle: { tone: 'ok', label: 'Connected' },
  syncing: { tone: 'accent', label: 'Syncing…' },
  offline: { tone: 'warn', label: 'Offline' },
  error: { tone: 'danger', label: 'Needs attention' },
  revoked: { tone: 'danger', label: 'Disconnected by the cloud' },
};

/** What a person can do about each error (plain language; no codes on screen). */
const HINTS: Record<string, string> = {
  offline:
    'Check the internet connection. Sync retries automatically; sales, purchases and returns are not affected.',
  revoked:
    'Ask the cloud operator for a new pairing code, then Disconnect and pair this computer again. Nothing recorded here is lost.',
  unauthorized:
    'The cloud no longer accepts this computer’s credential. Disconnect and pair again with a new code.',
  unsupported_version:
    'This computer and the cloud service use different sync versions. Update PharmaPro or the cloud service, then press Sync now.',
  rejected_event:
    'The cloud refused a change. It is kept on this computer. Contact support with the change number shown.',
  event_conflict:
    'The cloud already holds a different version of a change. It is kept on this computer. Contact support.',
  event_too_large: 'A change is too large to send. It is kept on this computer. Contact support.',
  cloud_behind:
    'The cloud is missing changes it had already confirmed (for example, it was restored from an older backup). Sync is stopped to protect history. An administrator can send the lost changes again below while this computer still holds them (30 days); otherwise contact support. Do not disconnect.',
  installation_mismatch:
    'The cloud belongs to a different checkout installation. Contact support before pairing.',
  invalid_request:
    'The cloud gave an unexpected answer. Sync will retry; contact support if this stays.',
};

const fmt = (iso: string | null) => (iso ? formatDateTime(iso) : 'Never');
const n = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : v.toLocaleString('en-US');

/**
 * Cloud sync status and controls. Sync runs in the background in the main process; nothing here
 * can slow down or block checkout. Pairing, rotation and disconnecting are administrator actions.
 */
export function SyncCenterPage({
  sync,
  onRefresh,
}: {
  sync: Loadable<SyncStatus>;
  onRefresh: () => void;
}) {
  const [live, setLive] = useState<SyncStatus | null>(sync.state === 'loaded' ? sync.value : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const reload = useCallback(async () => {
    const r = await call('getSyncStatus');
    if (!r.ok) return;
    setLive((prev) => {
      // Keep the status bar and footer in step when something meaningful changed.
      if (
        prev &&
        (prev.phase !== r.data.phase ||
          prev.lastSuccessAt !== r.data.lastSuccessAt ||
          prev.pendingEvents !== r.data.pendingEvents)
      )
        window.setTimeout(onRefresh, 0);
      return r.data;
    });
  }, [onRefresh]);

  // Live view while the page is open (cheap local read; no network).
  useEffect(() => {
    const first = window.setTimeout(() => void reload(), 0);
    const t = window.setInterval(() => void reload(), 2_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
    };
  }, [reload]);

  const act = async (
    label: string,
    fn: () => ReturnType<typeof call<'syncNow'>>,
    ok?: (s: SyncStatus) => string,
  ) => {
    setBusy(label);
    setMessage(null);
    const r = await fn();
    setBusy(null);
    if (r.ok) {
      setLive(r.data);
      if (ok) setMessage({ tone: 'ok', text: ok(r.data) });
    } else setMessage({ tone: 'error', text: r.error.message });
    onRefresh();
  };

  const s = live;
  const phase = s ? PHASE[s.phase] : null;
  const paired = !!s?.connection;
  const init = s?.initialSync;
  const pct = init && init.total > 0 ? Math.floor((init.done / init.total) * 100) : 100;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Sync Center"
        description="Sends everything recorded on this computer to the owner's cloud database in the background. Checkout never waits for it."
        actions={
          paired && (
            <>
              <Button
                variant="secondary"
                icon={
                  <RefreshCw
                    aria-hidden
                    className={cx('size-4', busy === 'sync' && 'animate-spin')}
                  />
                }
                disabled={busy !== null}
                onClick={() => void act('sync', () => call('syncNow'))}
              >
                Sync now
              </Button>
              <Button
                variant="secondary"
                icon={<Scale aria-hidden className="size-4" />}
                disabled={busy !== null || (s?.pendingEvents ?? 1) > 0}
                title={
                  (s?.pendingEvents ?? 1) > 0
                    ? 'Available when nothing is waiting to be sent'
                    : undefined
                }
                onClick={() =>
                  void act(
                    'compare',
                    () => call('reconcileSync'),
                    (st) =>
                      st.lastReconciliation?.matched
                        ? 'The cloud matches this computer.'
                        : 'The cloud does NOT match this computer. See the comparison below.',
                  )
                }
              >
                Compare with cloud
              </Button>
            </>
          )
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-4 px-6 py-5">
          <section aria-label="Sync status" className="rounded-xl border border-line bg-surface">
            <div className="flex items-start gap-3 border-b border-line px-5 py-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-ink-muted">
                {paired && s?.phase !== 'offline' ? (
                  <Cloud aria-hidden className="size-5" />
                ) : (
                  <CloudOff aria-hidden className="size-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold">Cloud sync</h2>
                  {phase ? <Chip tone={phase.tone}>{phase.label}</Chip> : <Chip>Checking…</Chip>}
                  {s?.connection && (
                    <span className="truncate text-xs text-ink-subtle">
                      {new URL(s.connection.apiUrl).host}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[13px] text-ink-muted" data-testid="sync-detail">
                  {s?.detail ?? (sync.state === 'failed' ? sync.message : 'Reading status…')}
                </p>
              </div>
            </div>
            <dl className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
              {[
                [
                  'Waiting to send',
                  `${n(s?.pendingEvents)} change${s?.pendingEvents === 1 ? '' : 's'}`,
                ],
                ['Last successful sync', fmt(s?.lastSuccessAt ?? null)],
                ['Cloud has up to', s ? `#${n(s.ackedSeq)} of #${n(s.latestSeq)}` : '—'],
                [
                  'Next attempt',
                  paired && s?.nextAttemptAt && (s.pendingEvents ?? 0) > 0
                    ? fmt(s.nextAttemptAt)
                    : paired
                      ? '—'
                      : 'After pairing',
                ],
              ].map(([k, v]) => (
                <div key={k} className="px-5 py-3">
                  <dt className="text-xs text-ink-subtle">{k}</dt>
                  <dd
                    className="mt-0.5 text-sm font-semibold tabular"
                    data-testid={`sync-${k!.toLowerCase().replace(/\s+/g, '-')}`}
                  >
                    {v}
                  </dd>
                </div>
              ))}
            </dl>
            {init && init.total > 0 && (
              <div className="border-t border-line px-5 py-3">
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-medium text-ink-muted">
                    Initial upload of existing records
                  </span>
                  <span className="tabular text-ink-subtle">
                    {init.complete ? 'Complete' : `${n(init.done)} of ${n(init.total)} (${pct}%)`}
                  </span>
                </div>
                <div
                  className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-sunken"
                  role="progressbar"
                  aria-label="Initial upload"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={cx(
                      'h-full rounded-full',
                      init.complete ? 'bg-ok-700' : 'bg-accent-600',
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )}
          </section>

          {message && (
            <p
              role={message.tone === 'error' ? 'alert' : 'status'}
              className={cx(
                'text-[13px] font-medium',
                message.tone === 'error' ? 'text-danger-700' : 'text-ok-700',
              )}
            >
              {message.text}
            </p>
          )}

          {s?.lastError && s.lastErrorCode && (
            <Notice
              tone="warning"
              title={s.phase === 'offline' ? 'The cloud cannot be reached' : 'Sync needs attention'}
            >
              {s.lastError !== 'The cloud cannot be reached.' && <p>{s.lastError}</p>}
              <p>{HINTS[s.lastErrorCode] ?? 'Sync will retry. Contact support if this stays.'}</p>
              <p className="mt-1 text-xs">Last attempt {fmt(s.lastAttemptAt)}.</p>
              {s.lastErrorCode === 'cloud_behind' && (
                <AdminOnly>
                  <ResendLost
                    onDone={(st) => {
                      setLive(st);
                      onRefresh();
                    }}
                  />
                </AdminOnly>
              )}
            </Notice>
          )}

          {!paired && s && (
            <PairForm
              onPaired={(st) => {
                setLive(st);
                onRefresh();
              }}
              protection={s.credentialProtection}
            />
          )}

          {paired && s?.lastReconciliation && <Comparison rec={s.lastReconciliation} />}

          {paired && s && (
            <section
              aria-label="This computer's connection"
              className="rounded-xl border border-line bg-surface px-5 py-4"
            >
              <h2 className="text-[15px] font-semibold">This computer’s connection</h2>
              <dl className="mt-2 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-[10rem_1fr]">
                <dt className="text-ink-subtle">Cloud address</dt>
                <dd className="truncate">{s.connection!.apiUrl}</dd>
                <dt className="text-ink-subtle">Paired</dt>
                <dd>{fmt(s.connection!.enrolledAt)}</dd>
                <dt className="text-ink-subtle">Credential</dt>
                <dd>
                  {s.credentialProtection === 'os'
                    ? 'Protected by Windows'
                    : s.credentialProtection === 'insecure_dev'
                      ? 'Development store — NOT protected'
                      : 'Unavailable'}
                </dd>
              </dl>
              <div className="mt-3 flex flex-wrap gap-2">
                <AdminOnly>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<KeyRound aria-hidden className="size-4" />}
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        'rotate',
                        () => call('rotateSyncCredential'),
                        () => 'A new credential is now in use. The old one no longer works.',
                      )
                    }
                  >
                    Replace credential
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<Link2Off aria-hidden className="size-4" />}
                    disabled={busy !== null}
                    onClick={() => setConfirmDisconnect(true)}
                  >
                    Disconnect…
                  </Button>
                </AdminOnly>
              </div>
            </section>
          )}

          <Notice title="Sync is not a backup">
            The cloud copy helps the owner see the business. It does not replace backups of this
            computer, and restoring this computer from the cloud is not supported. Records are sent
            in the order they were made; the cloud stores each change once and checks that sales,
            payments, refunds and stock add up.
          </Notice>
        </div>
      </div>
      <ConfirmDialog
        open={confirmDisconnect}
        title="Disconnect this computer from the cloud?"
        confirmLabel="Disconnect"
        tone="danger"
        busy={busy === 'disconnect'}
        onCancel={() => setConfirmDisconnect(false)}
        onConfirm={() =>
          void act('disconnect', () => call('disconnectSync', { confirm: true })).then(() =>
            setConfirmDisconnect(false),
          )
        }
      >
        <p>
          The credential is removed from this computer. Sales and all records stay here and keep
          being recorded for a later pairing.
        </p>
        <p>Ask the cloud operator to revoke the old device too.</p>
      </ConfirmDialog>
    </div>
  );
}

/** Cloud restored to an earlier point: resend (unchanged) what it lost. Re-authenticated. */
function ResendLost({ onDone }: { onDone: (s: SyncStatus) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setWorking(true);
        const r = await call('resendToCloud', { password, confirm: true });
        setWorking(false);
        setPassword('');
        if (r.ok) {
          setError(null);
          onDone(r.data);
        } else setError(r.error.message);
      }}
    >
      <FormField
        label="Your password, to send lost changes again"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <Button type="submit" size="sm" variant="primary" disabled={working || !password}>
        {working ? 'Checking…' : 'Send lost changes again'}
      </Button>
      {error && (
        <p role="alert" className="w-full text-[13px] font-medium text-danger-700">
          {error}
        </p>
      )}
    </form>
  );
}

function PairForm({
  onPaired,
  protection,
}: {
  onPaired: (s: SyncStatus) => void;
  protection: SyncStatus['credentialProtection'];
}) {
  const { isAdmin } = useAuth();
  const [apiUrl, setApiUrl] = useState('https://');
  const [code, setCode] = useState('');
  const [name, setName] = useState('Checkout PC');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors = useFieldErrors();
  if (!isAdmin)
    return (
      <Notice title="Not paired with the cloud">
        An administrator pairs this computer with the owner’s cloud. Until then everything is kept
        here and nothing is lost.
      </Notice>
    );
  return (
    <section
      aria-label="Pair with the cloud"
      className="rounded-xl border border-line bg-surface px-5 py-4"
    >
      <h2 className="text-[15px] font-semibold">Pair this computer with the cloud</h2>
      <p className="mt-0.5 text-[13px] text-ink-subtle">
        The cloud operator creates a one-time pairing code (valid 15 minutes). Existing records are
        then uploaded in the background.
      </p>
      {protection === 'unavailable' && (
        <Notice tone="warning" className="mt-3" title="Credential protection unavailable">
          Windows cannot protect the sync credential for this user, so pairing is not allowed. Sign
          in to Windows with a normal user account and try again.
        </Notice>
      )}
      <form
        className="mt-3 grid gap-3 sm:grid-cols-[1fr_12rem]"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          errors.clear();
          const r = await call('enrollSyncDevice', { apiUrl, pairingCode: code, deviceName: name });
          setBusy(false);
          if (r.ok) onPaired(r.data);
          else {
            setError(r.error.message);
            errors.set(r.error.fieldErrors ?? {});
          }
        }}
      >
        <TextField
          label="Cloud address"
          value={apiUrl}
          onChange={setApiUrl}
          error={errors.get('apiUrl')}
          autoComplete="off"
          spellCheck={false}
        />
        <TextField
          label="Pairing code"
          value={code}
          onChange={(v) => setCode(v.toUpperCase())}
          error={errors.get('pairingCode')}
          placeholder="ABCD-EFGH-JKLM"
          autoComplete="off"
          spellCheck={false}
        />
        <TextField
          label="Name of this computer"
          value={name}
          onChange={setName}
          error={errors.get('deviceName')}
          fieldClassName="sm:col-span-2"
        />
        {error && !errors.get('apiUrl') && !errors.get('pairingCode') && (
          <p role="alert" className="text-[13px] font-medium text-danger-700 sm:col-span-2">
            {error}
          </p>
        )}
        <div className="sm:col-span-2">
          <Button type="submit" variant="primary" disabled={busy || protection === 'unavailable'}>
            {busy ? 'Pairing…' : 'Pair with the cloud'}
          </Button>
        </div>
      </form>
    </section>
  );
}

function Comparison({ rec }: { rec: NonNullable<SyncStatus['lastReconciliation']> }) {
  return (
    <section
      aria-label="Comparison with the cloud"
      className="rounded-xl border border-line bg-surface px-5 py-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        {rec.matched ? (
          <CheckCircle2 aria-hidden className="size-5 text-ok-700" />
        ) : (
          <TriangleAlert aria-hidden className="size-5 text-danger-700" />
        )}
        <h2 className="text-[15px] font-semibold">
          {rec.matched
            ? 'The cloud matches this computer'
            : 'The cloud does not match this computer'}
        </h2>
        <span className="text-xs text-ink-subtle">
          Checked {formatDateTime(rec.checkedAt)} · up to change #
          {rec.throughSeq.toLocaleString('en-US')}
        </span>
      </div>
      <p className="mt-1 text-[13px] text-ink-muted">
        Sales, payments, returns, refunds, stock movements, batch balances, returned stock and
        purchases were counted separately here and in the cloud.
      </p>
      {!rec.matched && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13px] text-danger-700">
          {[...rec.differences, ...rec.cloudProblems].map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
