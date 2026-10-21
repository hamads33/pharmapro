import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  DatabaseBackup,
  RotateCcw,
} from 'lucide-react';
import { useState } from 'react';
import type {
  BackupEntry,
  BackupStatus,
  ReadinessItem,
  ReadinessState,
} from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { FormField } from '../../components/FormField';
import { Notice } from '../../components/Notice';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { formatDateTime } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { useNow } from '../../lib/useNow';

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
const KIND: Record<BackupEntry['kind'], string> = {
  scheduled: 'Automatic',
  manual: 'Manual',
  'pre-upgrade': 'Before upgrade',
  imported: 'Imported (encrypted copy)',
  'pre-restore': 'Before restore',
};

/** Settings › Backup (administrators). Status, settings, backup now, test restore, restore. */
export function BackupSection() {
  const { isAdmin } = useAuth();
  const q = useIpcQuery('getBackupStatus', undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const status = q.data;
  const run = async (
    label: string,
    fn: () => Promise<{ ok: boolean; error?: { message: string } }>,
    done: string,
  ) => {
    setBusy(label);
    setMessage(null);
    const r = await fn();
    setBusy(null);
    setMessage(r.ok ? { ok: true, text: done } : { ok: false, text: r.error?.message ?? 'Failed' });
    q.reload();
  };
  if (!status) return <p className="text-sm text-ink-subtle">Reading backup status…</p>;
  const latest = status.backups.find((b) => b.intact && b.check.ok);
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-line bg-surface">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">Backup</h2>
          <BackupBadge status={status} />
        </div>
        <div className="space-y-4 px-5 py-4 text-sm">
          <dl className="grid grid-cols-[11rem_1fr] gap-y-1.5" data-testid="backup-status">
            <dt className="text-ink-subtle">Last successful backup</dt>
            <dd className="font-medium">
              {status.lastSuccessAt ? formatDateTime(status.lastSuccessAt) : 'Never'}
            </dd>
            <dt className="text-ink-subtle">Next automatic backup</dt>
            <dd>
              {!status.settings.enabled
                ? 'Automatic backups are off'
                : status.nextDueAt
                  ? `${formatDateTime(status.nextDueAt)} or later, while PharmaPro is open`
                  : '—'}
            </dd>
            <dt className="text-ink-subtle">Restore tested</dt>
            <dd>
              {(() => {
                const t = status.backups.find((b) => b.restoreTest);
                return !t?.restoreTest
                  ? 'Not yet — press "Test restore" on the newest backup'
                  : t.restoreTest.ok
                    ? `Yes, ${formatDateTime(t.restoreTest.at)} (${t.file})`
                    : `FAILED ${formatDateTime(t.restoreTest.at)}: ${t.restoreTest.problems[0] ?? ''}`;
              })()}
            </dd>
            <dt className="text-ink-subtle">Second copy</dt>
            <dd>
              {!status.settings.extraDirectory
                ? 'Not set — backups exist only on this PC'
                : !status.encryption.enabled
                  ? 'Refused — set a recovery passphrase below (copies are never written unencrypted)'
                  : status.extra.sameDevice
                    ? 'On the same disk as the main backups — NOT a second copy'
                    : status.extra.lastError
                      ? 'Failed — see the warning below'
                      : status.extra.lastSuccessAt &&
                          (!status.encryption.setAt ||
                            status.extra.lastSuccessAt >= status.encryption.setAt)
                        ? `Verified ${formatDateTime(status.extra.lastSuccessAt)}, encrypted`
                        : 'No encrypted copy yet — press Back up now'}
            </dd>
            <dt className="text-ink-subtle">Folder</dt>
            <dd className="font-mono text-[13px] break-all" data-selectable>
              {status.directory}
            </dd>
          </dl>
          {status.lastError && (
            <Notice tone="warning" title="Last backup problem">
              {status.lastError}
            </Notice>
          )}
          {!!status.extra.plainCopies && (
            <Notice tone="warning" title="Old unencrypted copies on the extra drive">
              {status.extra.plainCopies} backup file(s) written by an earlier version are not
              encrypted and can be read by anyone with the drive. Once the second copy shows
              “Verified, encrypted”, delete the pharmapro-backup-*.sqlite and .json files in{' '}
              {status.settings.extraDirectory}.
            </Notice>
          )}
          <Notice title="What a backup is">
            A consistent copy of this computer’s database, checked inside the copy (sales =
            payments, stock = movements). The cloud sync credential is never included: after a
            restore the computer is paired again. Cloud sync is not a backup.
          </Notice>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                icon={<DatabaseBackup aria-hidden className="size-4" />}
                disabled={!!busy || status.running}
                onClick={() =>
                  void run('backup', () => call('runBackupNow'), 'Backup saved and checked.')
                }
              >
                {busy === 'backup' ? 'Backing up…' : 'Back up now'}
              </Button>
              {latest && (
                <Button
                  disabled={!!busy || status.running}
                  onClick={() =>
                    void run(
                      'test',
                      () => call('testRestoreBackup', { file: latest.file }),
                      'Restore test finished: see "Restore tested".',
                    )
                  }
                >
                  {busy === 'test' ? 'Testing…' : 'Test restore of the newest backup'}
                </Button>
              )}
            </div>
          )}
          {message && (
            <p
              role={message.ok ? 'status' : 'alert'}
              className={cx(
                'text-[13px] font-medium',
                message.ok ? 'text-ok-700' : 'text-danger-700',
              )}
            >
              {message.text}
            </p>
          )}
        </div>
      </section>
      {isAdmin && <BackupSettingsForm status={status} onSaved={q.reload} />}
      {isAdmin && <PassphraseForm status={status} onSaved={q.reload} />}
      <RestorePanel status={status} onChanged={q.reload} />
    </div>
  );
}

function BackupBadge({ status }: { status: BackupStatus }) {
  const now = useNow(60_000);
  const latest = status.backups.find((b) => b.intact && b.check.ok);
  const stale =
    !latest ||
    now.getTime() - Date.parse(latest.createdAt) > 2 * status.settings.intervalHours * 3_600_000;
  return (
    <span
      className={cx(
        'text-xs font-medium',
        status.lastError || stale ? 'text-warn-700' : 'text-ok-700',
      )}
    >
      {!latest ? 'No backup yet' : stale ? 'Backup overdue' : 'Backed up'}
    </span>
  );
}

function BackupSettingsForm({ status, onSaved }: { status: BackupStatus; onSaved: () => void }) {
  const s = status.settings;
  const [form, setForm] = useState({
    enabled: s.enabled,
    intervalHours: String(s.intervalHours),
    keepCount: String(s.keepCount),
    maxTotalMb: String(s.maxTotalMb),
    extraDirectory: s.extraDirectory ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <section className="rounded-xl border border-line bg-surface">
      <div className="border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">Backup settings</h2>
      </div>
      <form
        className="space-y-3 px-5 py-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await call('saveBackupSettings', { ...form, enabled: form.enabled } as never);
          if (r.ok) {
            setErrors({});
            setSaved('Saved.');
            onSaved();
          } else {
            setErrors(r.error.fieldErrors ?? {});
            setSaved(r.error.message);
          }
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          Back up automatically while PharmaPro is open
        </label>
        <div className="grid grid-cols-3 gap-3">
          <FormField
            label="Every (hours)"
            inputMode="numeric"
            value={form.intervalHours}
            onChange={(e) => setForm({ ...form, intervalHours: e.target.value })}
            hint={errors['intervalHours']}
          />
          <FormField
            label="Keep (backups)"
            inputMode="numeric"
            value={form.keepCount}
            onChange={(e) => setForm({ ...form, keepCount: e.target.value })}
            hint={errors['keepCount']}
          />
          <FormField
            label="At most (MB)"
            inputMode="numeric"
            value={form.maxTotalMb}
            onChange={(e) => setForm({ ...form, maxTotalMb: e.target.value })}
            hint={errors['maxTotalMb']}
          />
        </div>
        <FormField
          label="Extra copy to folder (optional)"
          placeholder="E:\PharmaPro backups"
          value={form.extraDirectory}
          onChange={(e) => setForm({ ...form, extraDirectory: e.target.value })}
          hint={
            errors['extraDirectory'] ??
            'A USB drive or second disk, so a failed or stolen PC does not take the backups with it. Copies there are always encrypted with the recovery passphrase below; without a passphrase nothing is copied.'
          }
        />
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary">
            Save backup settings
          </Button>
          {saved && (
            <span role="status" className="text-[13px] text-ink-muted">
              {saved}
            </span>
          )}
        </div>
      </form>
    </section>
  );
}

/**
 * Restore (also shown when the database cannot be opened). Authorised with an administrator
 * account from the chosen backup; applied at the next start, never while the app runs.
 */
export function RestorePanel({
  status,
  onChanged,
}: {
  status: BackupStatus;
  onChanged: () => void;
}) {
  const [choice, setChoice] = useState<BackupEntry | null>(null);
  const [form, setForm] = useState({ username: '', password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const pending = status.pendingRestore;
  return (
    <section className="rounded-xl border border-line bg-surface">
      <div className="border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">Restore from a backup</h2>
      </div>
      <div className="space-y-3 px-5 py-4 text-sm">
        {status.note && <Notice tone="warning">{status.note}</Notice>}
        {status.lastRestore && (
          <Notice title="Last restore">
            {status.lastRestore.file} was restored {formatDateTime(status.lastRestore.appliedAt)}.
            The database it replaced was kept in {status.lastRestore.previousDatabaseKeptAt}.
          </Notice>
        )}
        {pending ? (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-warn-200 bg-warn-50 px-4 py-3"
          >
            <p className="font-semibold text-warn-700">
              Restore of {pending.file} is waiting for a restart
            </p>
            <p className="text-ink-muted">
              Chosen by {pending.stagedBy} at {formatDateTime(pending.stagedAt)}. When PharmaPro
              restarts, the current database is moved aside (kept, not deleted) and the backup takes
              its place. Sales recorded after the backup was made will not be in the restored
              database.
            </p>
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => void call('restartToApplyRestore')}>
                Restart now and restore
              </Button>
              <Button
                onClick={async () => {
                  await call('cancelStagedRestore');
                  onChanged();
                }}
              >
                Cancel the restore
              </Button>
            </div>
          </div>
        ) : status.backups.length === 0 ? (
          <p className="text-ink-subtle">No backups in {status.directory}.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line" aria-label="Backups">
            {status.backups.map((b) => (
              <li key={b.file} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {formatDateTime(b.createdAt)} · {KIND[b.kind]} · {mb(b.sizeBytes)}
                  </p>
                  <p className="truncate text-xs text-ink-subtle">
                    {!b.intact
                      ? 'File missing or changed — cannot be restored'
                      : b.summary
                        ? `${b.summary.sales.toLocaleString('en-US')} sales, last receipt ${b.summary.lastReceiptNo ?? '—'}, schema v${b.summary.schemaVersion}`
                        : 'Older schema copy'}
                    {b.restoreTest
                      ? b.restoreTest.ok
                        ? ' · restore tested'
                        : ' · restore test FAILED'
                      : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  disabled={!b.intact}
                  icon={<RotateCcw aria-hidden className="size-3.5" />}
                  onClick={() => {
                    setChoice(b);
                    setForm({ username: '', password: '', confirm: '' });
                    setError(null);
                  }}
                >
                  Restore…
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="px-5 pb-4 text-sm">
        <ImportEncrypted onImported={onChanged} />
      </div>
      <Dialog
        open={!!choice}
        onClose={() => setChoice(null)}
        title="Restore this backup?"
        description={choice ? `${formatDateTime(choice.createdAt)} · ${choice.file}` : undefined}
        footer={
          <>
            <Button onClick={() => setChoice(null)}>Keep the current database</Button>
            <Button
              variant="primary"
              disabled={working || form.confirm !== 'RESTORE'}
              onClick={async () => {
                if (!choice) return;
                setWorking(true);
                const r = await call('stageRestore', {
                  file: choice.file,
                  username: form.username,
                  password: form.password,
                  confirm: 'RESTORE',
                });
                setWorking(false);
                if (r.ok) {
                  setChoice(null);
                  onChanged();
                } else setError(r.error.message);
              }}
            >
              {working ? 'Checking the backup…' : 'Restore at next start'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <Notice tone="warning">
            Everything recorded after this backup was made is NOT in it. The current database is
            kept aside, never deleted. The backup is first tested in a separate folder. Afterwards
            this computer must be paired with the cloud again; if the cloud already holds newer
            sales, pairing is refused and support must decide (see the disaster recovery guide).
          </Notice>
          <FormField
            label="Administrator user name (as in the backup)"
            value={form.username}
            autoComplete="off"
            onChange={(e) => setForm({ ...form, username: e.target.value })}
          />
          <FormField
            label="Password"
            type="password"
            value={form.password}
            autoComplete="off"
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <FormField
            label="Type RESTORE to confirm"
            value={form.confirm}
            autoComplete="off"
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
          {error && (
            <p role="alert" className="text-[13px] font-medium text-danger-700">
              {error}
            </p>
          )}
        </div>
      </Dialog>
    </section>
  );
}

/** Brings an encrypted (.ppbak) backup from a USB drive or another PC into the backup list. */
function ImportEncrypted({ onImported }: { onImported: () => void }) {
  const [path, setPath] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [working, setWorking] = useState(false);
  return (
    <details className="rounded-lg border border-line px-3 py-2" data-testid="import-encrypted">
      <summary className="cursor-pointer font-medium">
        Import an encrypted backup (USB drive or another computer)
      </summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setWorking(true);
          setMsg(null);
          const r = await call('importEncryptedBackup', { path, passphrase });
          setWorking(false);
          setPassphrase('');
          if (r.ok) {
            setMsg({
              ok: true,
              text: 'Imported. It is now in the list above: choose Restore… to use it.',
            });
            onImported();
          } else setMsg({ ok: false, text: r.error.message });
        }}
      >
        <div className="flex items-end gap-2">
          <FormField
            className="flex-1"
            label="Backup file (.ppbak)"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="E:\PharmaPro backups\pharmapro-backup-….ppbak"
          />
          <Button
            type="button"
            onClick={async () => {
              const r = await call('chooseBackupFile');
              if (r.ok && r.data.path) setPath(r.data.path);
            }}
          >
            Browse…
          </Button>
        </div>
        <FormField
          label="Recovery passphrase"
          type="password"
          autoComplete="off"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={working || !path || !passphrase}>
          {working ? 'Decrypting and checking…' : 'Import backup'}
        </Button>
        {msg && (
          <p
            role={msg.ok ? 'status' : 'alert'}
            className={cx('text-[13px] font-medium', msg.ok ? 'text-ok-700' : 'text-danger-700')}
          >
            {msg.text}
          </p>
        )}
      </form>
    </details>
  );
}

/** Settings › Backup › Recovery passphrase (Q-69). */
function PassphraseForm({ status, onSaved }: { status: BackupStatus; onSaved: () => void }) {
  const [form, setForm] = useState({ currentPassword: '', passphrase: '', confirm: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [working, setWorking] = useState(false);
  return (
    <section className="rounded-xl border border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">Recovery passphrase (encrypted copies)</h2>
        <span
          className={cx(
            'text-xs font-medium',
            status.encryption.enabled ? 'text-ok-700' : 'text-warn-700',
          )}
        >
          {status.encryption.enabled
            ? `Set ${formatDateTime(status.encryption.setAt!)}`
            : 'Not set'}
        </span>
      </div>
      <form
        className="space-y-3 px-5 py-4 text-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          setWorking(true);
          const r = await call('setBackupPassphrase', form);
          setWorking(false);
          setForm({ currentPassword: '', passphrase: '', confirm: '' });
          setMsg(
            r.ok
              ? { ok: true, text: 'Saved. Copies to the extra folder are now encrypted.' }
              : { ok: false, text: r.error.message },
          );
          if (r.ok) onSaved();
        }}
      >
        <Notice tone="warning">
          With a passphrase, copies to the extra folder are encrypted and can be restored on any
          computer with the passphrase. Write it down and keep it away from the PC: without it an
          encrypted copy can NOT be recovered by anyone, including PharmaPro support.
        </Notice>
        <FormField
          label="Your password"
          type="password"
          autoComplete="current-password"
          value={form.currentPassword}
          onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
        />
        <FormField
          label="New recovery passphrase (at least 12 characters)"
          type="password"
          autoComplete="new-password"
          value={form.passphrase}
          onChange={(e) => setForm({ ...form, passphrase: e.target.value })}
        />
        <FormField
          label="Repeat the passphrase"
          type="password"
          autoComplete="new-password"
          value={form.confirm}
          onChange={(e) => setForm({ ...form, confirm: e.target.value })}
        />
        <Button
          type="submit"
          variant="primary"
          disabled={working || !form.currentPassword || form.passphrase.length < 12}
        >
          {working ? 'Saving…' : status.encryption.enabled ? 'Change passphrase' : 'Set passphrase'}
        </Button>
        {msg && (
          <p
            role={msg.ok ? 'status' : 'alert'}
            className={cx('text-[13px] font-medium', msg.ok ? 'text-ok-700' : 'text-danger-700')}
          >
            {msg.text}
          </p>
        )}
      </form>
    </section>
  );
}

/** Shown on the "PharmaPro cannot start" screen: restore without signing in. */
export function StartupRestore() {
  const q = useIpcQuery('getBackupStatus', undefined);
  if (!q.data) return null;
  return <RestorePanel status={q.data} onChanged={q.reload} />;
}

const STATE_UI: Record<ReadinessState, { label: string; icon: typeof CircleCheck; tone: string }> =
  {
    passed: { label: 'Passed', icon: CircleCheck, tone: 'text-ok-700' },
    attention: { label: 'Needs attention', icon: CircleAlert, tone: 'text-danger-700' },
    incomplete: { label: 'Not configured', icon: CircleDashed, tone: 'text-warn-700' },
    windows_pending: {
      label: 'Windows verification pending',
      icon: CircleDashed,
      tone: 'text-warn-700',
    },
    hardware_unverified: {
      label: 'Hardware not verified',
      icon: CircleDashed,
      tone: 'text-warn-700',
    },
    unverified: { label: 'Not verified', icon: CircleDashed, tone: 'text-warn-700' },
    prohibited: { label: 'Prohibited', icon: CircleSlash, tone: 'text-danger-700' },
  };

/** Settings › Diagnostics › Release readiness (administrators). Never shows a false green. */
export function ReadinessChecklist() {
  const { isAdmin } = useAuth();
  const [items, setItems] = useState<ReadinessItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!isAdmin) return null;
  return (
    <section className="rounded-xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">Release readiness</h2>
        <Button
          size="sm"
          onClick={async () => {
            const r = await call('getReadiness');
            if (r.ok) setItems(r.data.items);
            else setError(r.error.message);
          }}
        >
          {items ? 'Check again' : 'Run checks'}
        </Button>
      </div>
      <div className="px-5 py-4 text-sm">
        {error && (
          <p role="alert" className="text-danger-700">
            {error}
          </p>
        )}
        {!items ? (
          <p className="text-ink-subtle">
            Checks this computer, backups and configuration, and lists what still has to be verified
            by a person on the pharmacy’s Windows PC and hardware.
          </p>
        ) : (
          <ul className="divide-y divide-line" data-testid="readiness">
            {items.map((i) => {
              const ui = STATE_UI[i.state];
              return (
                <li
                  key={i.id}
                  className="grid grid-cols-[13rem_1fr] gap-3 py-2"
                  data-state={i.state}
                >
                  <span className={cx('flex items-center gap-1.5 font-medium', ui.tone)}>
                    <ui.icon aria-hidden className="size-4 shrink-0" />
                    {ui.label}
                  </span>
                  <span>
                    <span className="font-medium text-ink">{i.label}.</span>{' '}
                    <span className="text-ink-muted">{i.detail}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
