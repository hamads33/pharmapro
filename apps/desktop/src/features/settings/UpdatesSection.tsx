import { Download, RefreshCw, ShieldCheck, Usb } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { formatDateTime } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';

const EVENT: Record<string, string> = {
  checked: 'Checked',
  offered: 'Update offered',
  not_offered: 'Not offered',
  downloaded: 'Downloaded and verified',
  verify_failed: 'Verification failed',
  install_refused: 'Install postponed',
  install_started: 'Installer started',
  installed: 'Installed',
  install_failed: 'Install failed',
  offline_verified: 'USB package verified',
  offline_rejected: 'USB package rejected',
  window_opened: 'Maintenance window opened',
  window_closed: 'Maintenance window closed',
};
const REASON: Record<string, string> = {
  not_newer: 'You already have the newest version on this channel.',
  withdrawn: 'The newest release was withdrawn by the vendor.',
  paused: 'The rollout of the newest release is paused.',
  not_in_rollout: 'This computer is not yet included in the staged rollout.',
  too_old_to_upgrade: 'This version is too old to upgrade directly; contact support.',
  database_newer_than_release: 'Your database is newer than that release (no downgrades).',
  incompatible_with_main_counter:
    'That release cannot talk to the main counter; it is installed in a coordinated maintenance window.',
  needs_coordinated_window:
    'That release would disconnect your counters. Open a maintenance window to update the branch together.',
  wrong_channel: 'That release is for another channel.',
};
const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;

/** Settings › Updates (administrators). */
export function UpdatesSection() {
  const { isAdmin } = useAuth();
  const q = useIpcQuery('getUpdateStatus', undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { reload } = q;
  const watch = isAdmin && q.data?.mode === 'production' && !busy;
  useEffect(() => {
    if (!watch) return;
    const timer = window.setInterval(reload, 15_000);
    return () => window.clearInterval(timer);
  }, [watch, reload]);
  if (!isAdmin)
    return (
      <Notice tone="warning" title="Administrators only">
        Sign in as an administrator to manage updates.
      </Notice>
    );
  if (q.status === 'error' && !q.data)
    return (
      <Notice tone="warning" title="Updates unavailable">
        {q.error.message}
      </Notice>
    );
  const v = q.data;
  if (!v) return <p className="text-sm text-ink-subtle">Reading update status…</p>;

  const act = async (
    label: string,
    fn: () => Promise<{ ok: boolean; error?: { message: string } }>,
    done?: (r: never) => string,
  ) => {
    setBusy(label);
    setMsg(null);
    const r = (await fn()) as { ok: boolean; data?: unknown; error?: { message: string } };
    setBusy(null);
    if (!r.ok) setMsg({ ok: false, text: r.error?.message ?? 'Failed' });
    else if (done) setMsg({ ok: true, text: done(r.data as never) });
    q.reload();
  };
  const disabled = v.mode === 'disabled';
  const detail = v.state === 'no_update' && v.detail ? (REASON[v.detail] ?? v.detail) : v.detail;

  return (
    <div className="space-y-4" data-testid="updates-section">
      <section className="rounded-2xl bg-surface p-5 shadow-md">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Software updates</h2>
            <p className="text-sm text-ink-muted">
              Behtreen POS {v.currentVersion} · channel <b>{v.channel}</b> ·{' '}
              {v.role === 'main' ? 'main counter' : 'this computer'}
            </p>
          </div>
          <Button
            variant="secondary"
            disabled={disabled || !!busy}
            onClick={() => void act('check', () => call('checkForUpdates'))}
          >
            <RefreshCw aria-hidden className="size-4" />{' '}
            {busy === 'check' ? 'Checking…' : 'Check now'}
          </Button>
        </div>
        {disabled ? (
          <Notice className="mt-4" title="Automatic updates are not enabled in this version">
            Contact your provider for a verified installer. Back up this computer before upgrading.
          </Notice>
        ) : v.mode === 'production' ? (
          <Notice className="mt-4" title="Provider updates">
            Behtreen POS checks for signed releases every 15 minutes. Review the release notes and
            download the update. Open a maintenance window before choosing Back up and install.
          </Notice>
        ) : (
          <Notice className="mt-4" tone="warning" title="Development update trust">
            This computer trusts DEVELOPMENT-signed releases only. Not for customer use.
          </Notice>
        )}
        {detail && !disabled && (
          <p className="mt-3 text-sm text-ink-muted" data-testid="update-detail">
            {detail}
          </p>
        )}
        {v.offered && (
          <div className="mt-4 rounded-xl border border-line p-4">
            <p className="font-medium text-ink">
              Version {v.offered.version} ({mb(v.offered.size)})
            </p>
            {v.offered.notes && <p className="mt-1 text-sm text-ink-muted">{v.offered.notes}</p>}
            {v.progress && (
              <progress
                className="mt-3 w-full"
                max={v.progress.total}
                value={v.progress.received}
              />
            )}
            {v.publisher && (
              <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-muted">
                <ShieldCheck aria-hidden className="size-4" /> Verified publisher: {v.publisher}
              </p>
            )}
            {v.blockers.length > 0 && (
              <Notice className="mt-3" tone="warning" title="Not now">
                <ul className="list-disc pl-5">
                  {v.blockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </Notice>
            )}
            <div className="mt-3 flex gap-2">
              {v.state === 'available' && (
                <Button
                  variant="primary"
                  disabled={!!busy}
                  onClick={() => void act('download', () => call('downloadUpdate'))}
                >
                  <Download aria-hidden className="size-4" />{' '}
                  {busy === 'download' ? 'Downloading…' : 'Download and verify'}
                </Button>
              )}
              {v.state === 'ready' && (
                <Button
                  variant="primary"
                  disabled={!!busy || v.blockers.length > 0}
                  onClick={() =>
                    void act(
                      'install',
                      () => call('installUpdate'),
                      (r: { started: boolean; reasons: string[] }) =>
                        r.started
                          ? 'Backup made. The installer is starting; Behtreen POS will restart.'
                          : r.reasons.join(' '),
                    )
                  }
                >
                  Back up and install
                </Button>
              )}
            </div>
          </div>
        )}
        {msg && (
          <p
            className={msg.ok ? 'mt-3 text-sm text-ink' : 'mt-3 text-sm text-danger-700'}
            role="status"
          >
            {msg.text}
          </p>
        )}
      </section>

      {!disabled && (
        <section className="rounded-2xl bg-surface p-5 shadow-md">
          <h3 className="font-semibold text-ink">Maintenance window</h3>
          <p className="mt-1 text-sm text-ink-muted">
            Opening maintenance pauses new branch work on every counter, including after a restart
            or lease expiry. Resume only after every PC has confirmed its target version.
            Protocol-breaking upgrades require supervised offline branch recovery.
          </p>
          <div className="mt-3 flex items-center gap-2">
            {v.windowUntil ? (
              <>
                <span className="text-sm" data-testid="window-open">
                  Open until {formatDateTime(v.windowUntil)}
                </span>
                <Button
                  variant="secondary"
                  disabled={!!busy}
                  onClick={() => void act('close', () => call('closeMaintenanceWindow'))}
                >
                  Close window
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                disabled={!!busy}
                onClick={() =>
                  void act('open', () => call('openMaintenanceWindow', { minutes: 60 }))
                }
              >
                Open 60-minute window
              </Button>
            )}
          </div>
        </section>
      )}

      {!disabled && (
        <section className="rounded-2xl bg-surface p-5 shadow-md">
          <h3 className="font-semibold text-ink">Update from USB</h3>
          <p className="mt-1 text-sm text-ink-muted">
            Choose the installer; its signed release file (<code>.manifest.json</code>) must be next
            to it.
          </p>
          <Button
            className="mt-3"
            variant="secondary"
            disabled={!!busy}
            onClick={() =>
              void act(
                'usb',
                () => call('verifyOfflineUpdate'),
                (r: { ok: boolean; detail: string }) => r.detail,
              )
            }
          >
            <Usb aria-hidden className="size-4" /> Verify a USB package
          </Button>
        </section>
      )}

      <section className="rounded-2xl bg-surface p-5 shadow-md">
        <h3 className="font-semibold text-ink">Update history</h3>
        {v.history.length === 0 ? (
          <p className="mt-2 text-sm text-ink-subtle">No update activity on this computer.</p>
        ) : (
          <table className="mt-2 w-full text-sm" data-testid="update-history">
            <tbody>
              {v.history.map((h, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-1.5 pr-3 text-ink-muted">{formatDateTime(h.at)}</td>
                  <td className="py-1.5 pr-3">{EVENT[h.event] ?? h.event}</td>
                  <td className="py-1.5 pr-3">{h.version ?? ''}</td>
                  <td className="py-1.5 text-ink-muted">
                    {h.detail ? (REASON[h.detail] ?? h.detail) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
