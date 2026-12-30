import {
  BadgeCheck,
  Copy,
  FileKey2,
  KeyRound,
  LifeBuoy,
  MonitorSmartphone,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { LicenseStatus } from '@pharmapro/contracts';
import { AuthFrame } from '../../components/AuthScreens';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { TextField, useFieldErrors } from '../../components/form';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { formatDateTime } from '../../lib/format';

/** Current licence status from the main process (the signed entitlement is verified there). */
export function useLicenseStatus() {
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const apply = useCallback((r: Awaited<ReturnType<typeof call<'getLicenseStatus'>>>) => {
    if (r.ok) {
      setStatus(r.data);
      setError(null);
    } else setError(r.error.message);
    return r.ok ? r.data : null;
  }, []);
  const reload = useCallback(async () => apply(await call('getLicenseStatus')), [apply]);
  useEffect(() => {
    let alive = true;
    void call('getLicenseStatus').then((r) => {
      if (alive) apply(r);
    });
    return () => {
      alive = false;
    };
  }, [apply]);
  return { status, error, reload, setStatus };
}

const STATE_TEXT: Record<LicenseStatus['state'], { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  activated: { label: 'Activated', tone: 'ok' },
  renewal_due: { label: 'Renewal due', tone: 'warn' },
  grace: { label: 'Expired — grace period', tone: 'warn' },
  emergency_continuity: { label: 'Expired — emergency continuity', tone: 'bad' },
  expired: { label: 'Expired', tone: 'bad' },
  suspended: { label: 'Suspended', tone: 'bad' },
  revoked: { label: 'Cancelled', tone: 'bad' },
  activation_required: { label: 'Not activated', tone: 'bad' },
};
const TYPE_TEXT = {
  trial: 'Trial',
  monthly: 'Monthly subscription',
  annual: 'Annual subscription',
  lifetime: 'Lifetime',
} as const;

/** One plain sentence about what the state means for the pharmacy, or null when all is well. */
export function licenseMessage(s: LicenseStatus): string | null {
  const until = (iso: string | null) => (iso ? formatDateTime(iso) : '');
  switch (s.state) {
    case 'activated':
      return null;
    case 'renewal_due':
      return `The licence ends on ${until(s.expiresAt)} (${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left). Contact Behtreen POS to renew.`;
    case 'grace':
      return `The licence ended on ${until(s.expiresAt)}. Behtreen POS keeps working normally until ${until(s.graceEndsAt)}. Renew now.`;
    case 'emergency_continuity':
      return `Final emergency period: Behtreen POS keeps working until ${until(s.emergencyEndsAt)}. After that new sales stop until the licence is renewed. Your records stay safe.`;
    case 'expired':
      return 'The licence has expired. New sales and purchases are paused; records, reports, returns and backups keep working. Renew to continue selling.';
    case 'suspended':
      return 'The licence is suspended. New sales and purchases are paused; records, reports, returns and backups keep working. Contact Behtreen POS support.';
    case 'revoked':
      return 'The licence has been cancelled. Records, reports, returns and backups keep working. Contact Behtreen POS support.';
    case 'activation_required':
      return s.reason === 'transferred'
        ? 'This licence was moved to another computer. Records here stay available. Activate this computer again if it is still used for sales.'
        : s.reason === 'device_mismatch'
          ? 'The licence on this computer belongs to another computer (the files were probably copied). Activate this computer with its own licence.'
          : 'Behtreen POS is not activated on this computer.';
  }
}

export function LicenseBadge({ status }: { status: LicenseStatus }) {
  const t = STATE_TEXT[status.state];
  return (
    <span
      data-testid="license-state"
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium',
        t.tone === 'ok' && 'bg-surface-sunken text-ok-700',
        t.tone === 'warn' && 'bg-surface-sunken text-warn-700',
        t.tone === 'bad' && 'bg-surface-sunken text-danger-700',
      )}
    >
      {t.tone === 'ok' ? (
        <BadgeCheck aria-hidden className="size-3.5" />
      ) : (
        <ShieldAlert aria-hidden className="size-3.5" />
      )}
      {t.label}
    </span>
  );
}

/** Banner across the workspace whenever the licence needs attention. Never a modal. */
/** True only when licensing actually stops something (enforced, and sales are paused). */
export function licenseBlocks(s: LicenseStatus): boolean {
  return (
    s.mode === 'enforce' &&
    ['expired', 'suspended', 'revoked', 'activation_required'].includes(s.state)
  );
}

const CHIP_TEXT: Partial<Record<LicenseStatus['state'], string>> = {
  activation_required: 'Unlicensed',
  renewal_due: 'Renewal due',
  grace: 'Licence ended',
  emergency_continuity: 'Licence: final days',
  expired: 'Licence expired',
  suspended: 'Licence suspended',
  revoked: 'Licence cancelled',
};

/**
 * Small neutral footer chip for every licence state that needs attention but blocks nothing
 * (for example "Unlicensed" while licensing is advisory). Opens Settings › Licence.
 */
export function LicenseChip({ status, onOpen }: { status: LicenseStatus; onOpen: () => void }) {
  const message = licenseMessage(status);
  if (!message || licenseBlocks(status)) return null;
  const text =
    status.state === 'renewal_due' && status.daysLeft !== null
      ? `Renew in ${status.daysLeft} day${status.daysLeft === 1 ? '' : 's'}`
      : (CHIP_TEXT[status.state] ?? 'Licence');
  return (
    <button
      type="button"
      data-testid="license-chip"
      onClick={onOpen}
      title={`${message}${status.mode === 'advisory' ? ' (Licensing is not enforced in this version.)' : ''} Click for licence details.`}
      className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border whitespace-nowrap border-line-strong px-2 text-[11px] font-medium text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink"
    >
      <ShieldAlert aria-hidden className="size-3" />
      {text}
    </button>
  );
}

/** Full-width bar, shown only when licensing blocks something (then in red). */
export function LicenseBanner({ status, onOpen }: { status: LicenseStatus; onOpen: () => void }) {
  const message = licenseMessage(status);
  if (!message || !licenseBlocks(status)) return null;
  return (
    <div
      role="status"
      data-testid="license-banner"
      className={cx(
        'flex items-center gap-3 border-b border-transparent bg-surface-sunken px-4 py-2 text-[13px] text-danger-700',
      )}
    >
      <ShieldAlert aria-hidden className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        {message}
        {status.mode === 'advisory' &&
          status.state === 'activation_required' &&
          ' (Licensing is not enforced in this version.)'}
        {status.shiftContinuity && ' This shift may finish its sales.'}
      </p>
      <Button size="sm" variant="secondary" onClick={onOpen}>
        Licence details
      </Button>
    </div>
  );
}

type Tab = 'key' | 'file' | 'trial' | 'transfer' | 'help';
const TABS: Array<{ id: Tab; label: string; icon: typeof KeyRound }> = [
  { id: 'key', label: 'Licence key', icon: KeyRound },
  { id: 'file', label: 'Activation file (offline)', icon: FileKey2 },
  { id: 'trial', label: 'Trial', icon: Sparkles },
  { id: 'transfer', label: 'Replacement computer', icon: MonitorSmartphone },
  { id: 'help', label: 'Support', icon: LifeBuoy },
];

/** Activation actions (first screen and Settings › Licence). All checks happen in the main process. */
export function ActivationPanel({
  status,
  onChanged,
}: {
  status: LicenseStatus;
  onChanged: (s: LicenseStatus) => void;
}) {
  const [tab, setTab] = useState<Tab>(status.onlineActivationAvailable ? 'key' : 'file');
  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="How to activate"
        className="flex flex-wrap gap-1 rounded-lg bg-surface-muted p-1"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`license-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`license-panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={cx(
              'flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-100',
              tab === t.id
                ? 'bg-surface font-medium text-ink shadow-xs'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            <t.icon aria-hidden className="size-3.5" />
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`license-panel-${tab}`} aria-labelledby={`license-tab-${tab}`}>
        {tab === 'key' && <KeyActivation status={status} onChanged={onChanged} />}
        {tab === 'file' && <FileActivation status={status} onChanged={onChanged} />}
        {tab === 'trial' && <TrialInfo status={status} onChanged={onChanged} />}
        {tab === 'transfer' && <TransferRequest status={status} />}
        {tab === 'help' && <SupportInfo status={status} />}
      </div>
    </div>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const errors = useFieldErrors();
  return { busy, setBusy, message, setMessage, errors };
}

function KeyActivation({
  status,
  onChanged,
  trial = false,
}: {
  status: LicenseStatus;
  onChanged: (s: LicenseStatus) => void;
  trial?: boolean;
}) {
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const a = useAction();
  if (!status.onlineActivationAvailable)
    return (
      <Notice title="Online activation is not available in this version">
        Use the “Activation file (offline)” tab: it works without internet.
      </Notice>
    );
  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        a.setBusy(true);
        a.setMessage(null);
        const r = await call('activateLicenseOnline', { licenseKey: key, label });
        a.setBusy(false);
        if (r.ok) {
          setKey('');
          onChanged(r.data);
          a.setMessage({ tone: 'info', text: 'Activated. Thank you.' });
        } else {
          a.errors.set(r.error.fieldErrors ?? {});
          a.setMessage({ tone: 'warning', text: r.error.message });
        }
      }}
    >
      <TextField
        label={trial ? 'Trial key from Behtreen POS' : 'Licence key'}
        placeholder="PPRO-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
        value={key}
        onChange={(v) => {
          setKey(v);
          a.errors.clear('licenseKey');
        }}
        error={a.errors.get('licenseKey')}
        className="font-mono"
        required
      />
      <TextField
        label="Name for this computer (optional)"
        placeholder="Counter 1"
        value={label}
        onChange={setLabel}
        maxLength={60}
      />
      {a.message && <Notice tone={a.message.tone}>{a.message.text}</Notice>}
      <Button type="submit" variant="primary" disabled={a.busy || !key.trim()}>
        {a.busy ? 'Activating…' : 'Activate'}
      </Button>
    </form>
  );
}

function FileActivation({
  status,
  onChanged,
}: {
  status: LicenseStatus;
  onChanged: (s: LicenseStatus) => void;
}) {
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [request, setRequest] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const a = useAction();
  const create = async (save: boolean) => {
    a.setMessage(null);
    const r = await call('createActivationRequest', { licenseKey: key, label, save });
    if (!r.ok) {
      a.errors.set(r.error.fieldErrors ?? {});
      a.setMessage({ tone: 'warning', text: r.error.message });
      return;
    }
    setRequest(r.data.text);
    if (r.data.savedTo) a.setMessage({ tone: 'info', text: `Saved to ${r.data.savedTo}.` });
  };
  const importLicense = async (content: string) => {
    a.setBusy(true);
    a.setMessage(null);
    const r = await call('importLicense', { content });
    a.setBusy(false);
    if (r.ok) {
      onChanged(r.data);
      setPasted('');
      if (r.data.state !== status.state || r.data.licenseId)
        a.setMessage({ tone: 'info', text: 'Licence file accepted.' });
    } else a.setMessage({ tone: 'warning', text: r.error.message });
  };
  return (
    <div className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-muted">
        <li>Create an activation request on this computer.</li>
        <li>Send it to Behtreen POS support (e-mail, WhatsApp or a USB stick).</li>
        <li>Load the licence file (.pplic) you receive. No internet is needed on this computer.</li>
      </ol>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Licence key (if you have one)"
          value={key}
          onChange={(v) => {
            setKey(v);
            a.errors.clear('licenseKey');
          }}
          error={a.errors.get('licenseKey')}
          className="font-mono"
        />
        <TextField
          label="Name for this computer (optional)"
          placeholder="Counter 1"
          value={label}
          onChange={setLabel}
          maxLength={60}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void create(false)}>Create activation request</Button>
        <Button variant="ghost" onClick={() => void create(true)}>
          Save request as a file…
        </Button>
      </div>
      {request && (
        <div className="space-y-2">
          <label htmlFor="activation-request" className="text-[13px] font-medium text-ink-muted">
            Activation request (send this exact text)
          </label>
          <textarea
            id="activation-request"
            readOnly
            value={request}
            rows={4}
            className="w-full rounded-full border border-line bg-surface-muted p-2 font-mono text-xs break-all"
            data-selectable
          />
          <Button
            size="sm"
            variant="ghost"
            icon={<Copy aria-hidden className="size-3.5" />}
            onClick={() => void navigator.clipboard?.writeText(request)}
          >
            Copy
          </Button>
        </div>
      )}
      <div className="space-y-2 border-t border-line pt-4">
        <p className="text-sm font-medium">Load the licence file</p>
        <div className="flex flex-wrap items-start gap-2">
          <Button variant="primary" disabled={a.busy} onClick={() => void importLicense('')}>
            Choose licence file…
          </Button>
        </div>
        <label htmlFor="license-paste" className="block text-[13px] text-ink-muted">
          …or paste its contents
        </label>
        <textarea
          id="license-paste"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          rows={3}
          className="w-full rounded-md border border-line-strong p-2 font-mono text-xs"
        />
        <Button
          disabled={a.busy || !pasted.trim()}
          onClick={() => void importLicense(pasted.trim())}
        >
          Use pasted licence
        </Button>
      </div>
      {a.message && <Notice tone={a.message.tone}>{a.message.text}</Notice>}
    </div>
  );
}

function TrialInfo({
  status,
  onChanged,
}: {
  status: LicenseStatus;
  onChanged: (s: LicenseStatus) => void;
}) {
  return (
    <div className="space-y-3">
      <Notice title="Authorised trials">
        Trials are issued by Behtreen POS for one computer. Ask support for a trial key, then enter it
        here (or use an activation file without internet). Everything you enter during the trial is
        kept when you buy a licence.
      </Notice>
      <KeyActivation status={status} onChanged={onChanged} trial />
    </div>
  );
}

function TransferRequest({ status }: { status: LicenseStatus }) {
  const [key, setKey] = useState('');
  const [reason, setReason] = useState('');
  const [label, setLabel] = useState('');
  const a = useAction();
  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        a.setBusy(true);
        a.setMessage(null);
        const r = await call('requestLicenseTransfer', { licenseKey: key, reason, label });
        a.setBusy(false);
        if (r.ok)
          a.setMessage({
            tone: 'info',
            text: `Transfer requested (${r.data.transferId}). Behtreen POS will confirm it with you, then activate this computer with the same key.`,
          });
        else {
          a.errors.set(r.error.fieldErrors ?? {});
          a.setMessage({ tone: 'warning', text: r.error.message });
        }
      }}
    >
      <Notice>
        Use this when this computer replaces the one the licence is on (new PC, Windows reinstalled,
        repair, theft). The licence moves only after Behtreen POS has confirmed it with you. Moving
        your pharmacy records is separate: restore a backup (Settings › Backup).
      </Notice>
      {!status.onlineActivationAvailable && (
        <Notice tone="warning">
          Without internet, call Behtreen POS support and send an activation request file from this
          computer.
        </Notice>
      )}
      <TextField
        label="Licence key"
        value={key}
        onChange={setKey}
        error={a.errors.get('licenseKey')}
        className="font-mono"
        required
      />
      <TextField
        label="Why is the licence moving?"
        value={reason}
        onChange={setReason}
        error={a.errors.get('reason')}
        placeholder="Old computer's hard disk failed"
        required
      />
      <TextField
        label="Name for this computer (optional)"
        value={label}
        onChange={setLabel}
        maxLength={60}
      />
      {a.message && <Notice tone={a.message.tone}>{a.message.text}</Notice>}
      <Button type="submit" disabled={a.busy || !status.onlineActivationAvailable}>
        Request transfer
      </Button>
    </form>
  );
}

function SupportInfo({ status }: { status: LicenseStatus }) {
  const unset = 'Not configured in this version';
  return (
    <dl className="grid grid-cols-[10rem_1fr] gap-y-1.5 text-sm">
      {!status.support.configured && (
        <dd className="col-span-2 text-ink-subtle">
          The Behtreen POS support contact has not been set in this version. Ask the person who
          installed Behtreen POS, and quote the installation ID below.
        </dd>
      )}
      <dt className="text-ink-subtle">Phone / WhatsApp</dt>
      <dd>{status.support.phone || unset}</dd>
      <dt className="text-ink-subtle">E-mail</dt>
      <dd>{status.support.email || unset}</dd>
      <dt className="text-ink-subtle">Response</dt>
      <dd>{status.support.hours || unset}</dd>
      <dt className="text-ink-subtle">Installation ID</dt>
      <dd className="font-mono text-xs break-all" data-selectable data-testid="installation-id">
        {status.deviceId}
      </dd>
    </dl>
  );
}

export function LicenseDetails({ status }: { status: LicenseStatus }) {
  const rows: Array<[string, ReactNode]> = [
    ['Status', <LicenseBadge key="b" status={status} />],
    ['Licensed to', status.customerName ?? '—'],
    [
      'Licence',
      status.licenseId ? `${status.licenseId} · ${status.type ? TYPE_TEXT[status.type] : ''}` : '—',
    ],
    [
      'Valid until',
      status.type === 'lifetime'
        ? 'No end date'
        : status.expiresAt
          ? formatDateTime(status.expiresAt)
          : '—',
    ],
    ['Computers allowed', status.maxDevices ?? '—'],
    [
      'Installation ID',
      <span key="d" className="font-mono text-xs break-all" data-selectable>
        {status.deviceId}
      </span>,
    ],
    [
      'Key protection',
      status.keyProtection === 'os'
        ? 'Windows data protection'
        : status.keyProtection === 'insecure_dev'
          ? 'DEVELOPMENT ONLY (not protected)'
          : 'Unavailable',
    ],
    ['Last online check', status.lastRefreshAt ? formatDateTime(status.lastRefreshAt) : 'Never'],
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[10rem_1fr] gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-subtle">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {licenseMessage(status) && (
        <Notice tone={STATE_TEXT[status.state].tone === 'ok' ? 'info' : 'warning'}>
          {licenseMessage(status)}
        </Notice>
      )}
      {status.clockRollbackDetected && (
        <Notice tone="warning">
          This computer's clock is behind the latest time Behtreen POS has seen. Correct the Windows
          date and time.
        </Notice>
      )}
      {status.deviceKeyReplaced && (
        <Notice tone="warning">
          This computer's licence key could not be read (the files were probably copied from another
          computer), so it has a new installation ID.
        </Notice>
      )}
      {status.lastRefreshError && (
        <Notice tone="warning">Last online check: {status.lastRefreshError}</Notice>
      )}
      {!status.trustedKeysConfigured && (
        <Notice>
          This version has no licence-signing keys configured yet, so licences cannot be loaded.
          This is expected before the commercial launch.
        </Notice>
      )}
    </div>
  );
}

/** Settings › Licence (administrators). */
export function LicenseSection({ onChanged }: { onChanged?: () => void }) {
  const { status, error, setStatus: setLocal } = useLicenseStatus();
  const setStatus = (s: LicenseStatus) => {
    setLocal(s);
    onChanged?.();
  };
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (error) return <Notice tone="warning">{error}</Notice>;
  if (!status) return <p className="text-sm text-ink-subtle">Reading the licence…</p>;
  return (
    <>
      <section className="rounded-2xl bg-surface shadow-md">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">Licence</h2>
          <LicenseBadge status={status} />
        </div>
        <div className="space-y-4 px-5 py-4">
          <LicenseDetails status={status} />
          {status.licenseId && status.onlineActivationAvailable && (
            <div className="flex items-center gap-3">
              <Button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const r = await call('refreshLicense');
                  setBusy(false);
                  if (r.ok) {
                    setStatus(r.data);
                    setMessage('Licence checked with Behtreen POS.');
                  } else setMessage(r.error.message);
                }}
              >
                {busy ? 'Checking…' : 'Check for renewal now'}
              </Button>
              {message && <span className="text-sm text-ink-subtle">{message}</span>}
            </div>
          )}
        </div>
      </section>
      <section className="rounded-2xl bg-surface shadow-md">
        <div className="border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">Activate, renew or move the licence</h2>
        </div>
        <div className="px-5 py-4">
          <ActivationPanel status={status} onChanged={setStatus} />
        </div>
      </section>
    </>
  );
}

/**
 * First screen of a new installation (before the administrator account is created). In an
 * enforcing build setup waits for a usable licence; in an advisory build it can be skipped.
 */
export function ActivationScreen({
  status,
  onChanged,
  onContinue,
}: {
  status: LicenseStatus;
  onChanged: (s: LicenseStatus) => void;
  onContinue: () => void;
}) {
  const usable = status.commercialUse;
  return (
    <AuthFrame
      icon={<KeyRound aria-hidden />}
      title="Activate Behtreen POS"
      subtitle="Each pharmacy computer is activated with its own licence. Your data stays on this computer."
      wide
    >
      <div className="space-y-4">
        <LicenseDetails status={status} />
        {usable ? (
          <Button variant="primary" size="lg" className="w-full" onClick={onContinue}>
            Continue to pharmacy set-up
          </Button>
        ) : (
          <ActivationPanel status={status} onChanged={onChanged} />
        )}
        {!usable && status.mode === 'advisory' && (
          <div className="border-t border-line pt-3">
            <Button variant="ghost" onClick={onContinue}>
              Continue without activating
            </Button>
            <p className="mt-1 text-xs text-ink-subtle">
              Licensing is not enforced in this version of Behtreen POS.
            </p>
          </div>
        )}
      </div>
    </AuthFrame>
  );
}
