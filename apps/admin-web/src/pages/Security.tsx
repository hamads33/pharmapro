import { ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { owner } from '@pharmapro/contracts';
import { Button, Card } from '../components/kit';
import { cx } from '../components/ui';
import { ApiError, apiGet, apiPost } from '../lib/api';

const input =
  'mt-1 h-10 w-full rounded-lg border border-line-strong px-3 text-sm focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none';

function Text({
  label,
  value,
  onChange,
  type = 'text',
  autoComplete = 'off',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  autoComplete?: string;
}) {
  return (
    <label className="block text-[13px] font-medium text-ink-muted">
      {label}
      <input
        type={type}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={input}
      />
    </label>
  );
}

function Message({ m }: { m: { ok: boolean; text: string } | null }) {
  if (!m) return null;
  return (
    <p
      role={m.ok ? 'status' : 'alert'}
      className={cx('text-[13px] font-medium', m.ok ? 'text-ok-700' : 'text-danger-700')}
    >
      {m.text}
    </p>
  );
}

/** Shown once: the owner must save them now. */
function RecoveryCodesList({ codes }: { codes: string[] }) {
  return (
    <div className="rounded-lg border border-warn-200 bg-warn-50 p-3" data-testid="recovery-codes">
      <p className="text-[13px] font-semibold text-warn-700">Save these recovery codes now</p>
      <p className="mt-0.5 text-xs text-ink-muted">
        Each works once if your phone is lost. They are not shown again. Keep them on paper in a
        safe place.
      </p>
      <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </div>
  );
}

const errorText = (e: unknown) =>
  e instanceof ApiError ? e.message : 'Something went wrong. Try again.';

/** Account › Two-step verification (TOTP). Every change needs the password again. */
export function TwoStepSection({ onChanged }: { onChanged?: () => void } = {}) {
  const [status, setStatus] = useState<owner.OwnerMe['mfa'] | null>(null);
  const [setup, setSetup] = useState<(owner.MfaSetup & { qr: string }) | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () =>
    void apiGet<owner.OwnerMe>('/owner/v1/auth/me').then(
      (m) => setStatus(m.mfa),
      () => undefined,
    );
  const changed = () => {
    refresh();
    onChanged?.();
  };
  useEffect(refresh, []);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
      setCode('');
    }
  };
  if (!status) return null;
  return (
    <Card
      title="Two-step verification"
      subtitle={
        status.enabled
          ? `On · ${status.recoveryCodesLeft} recovery codes left`
          : 'Off — recommended before the dashboard is used over the internet'
      }
      padded
      className="max-w-lg"
    >
      <div className="space-y-3">
        {codes && <RecoveryCodesList codes={codes} />}
        {!status.enabled && !setup && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const s = await apiPost<owner.MfaSetup>('/owner/v1/auth/mfa/setup', { password });
                setSetup({
                  ...s,
                  qr: await QRCode.toDataURL(s.otpauthUri, { margin: 1, width: 200 }),
                });
                setPassword('');
              });
            }}
          >
            <p className="text-sm text-ink-muted">
              After your password, sign-in will also ask for a code from an authenticator app on
              your phone (Google Authenticator, Microsoft Authenticator or similar).
            </p>
            <Text
              label="Your password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
            />
            <Button type="submit" variant="primary" disabled={busy || !password}>
              <ShieldCheck aria-hidden className="size-4" /> Set up two-step verification
            </Button>
          </form>
        )}
        {setup && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const r = await apiPost<owner.RecoveryCodes>('/owner/v1/auth/mfa/enable', { code });
                setCodes(r.recoveryCodes);
                setSetup(null);
                setMsg({
                  ok: true,
                  text: 'Two-step verification is on. Other browsers were signed out.',
                });
                changed();
              });
            }}
          >
            <p className="text-sm text-ink-muted">
              Scan this code with the authenticator app, then type the 6-digit code it shows.
            </p>
            <img
              src={setup.qr}
              alt="QR code for your authenticator app"
              width={200}
              height={200}
              className="rounded border border-line"
            />
            <p className="text-xs text-ink-subtle">
              Cannot scan? Enter this key in the app:{' '}
              <span className="font-mono break-all text-ink" data-testid="mfa-secret">
                {setup.secret}
              </span>
            </p>
            <Text
              label="6-digit code"
              autoComplete="one-time-code"
              value={code}
              onChange={setCode}
            />
            <Button type="submit" variant="primary" disabled={busy || code.trim().length !== 6}>
              Turn on
            </Button>
          </form>
        )}
        {status.enabled && (
          <form className="space-y-3" onSubmit={(e) => e.preventDefault()}>
            <p className="text-sm text-ink-muted">
              To change two-step verification, confirm your password and a current code.
            </p>
            <Text
              label="Your password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
            />
            <Text
              label="Code from the app (or a recovery code)"
              autoComplete="one-time-code"
              value={code}
              onChange={setCode}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy || !password || code.trim().length < 6}
                onClick={() =>
                  void act(async () => {
                    const r = await apiPost<owner.RecoveryCodes>(
                      '/owner/v1/auth/mfa/recovery-codes',
                      { password, code },
                    );
                    setCodes(r.recoveryCodes);
                    setPassword('');
                    refresh();
                  })
                }
              >
                New recovery codes
              </Button>
              <Button
                variant="ghost"
                className="text-danger-700"
                disabled={busy || !password || code.trim().length < 6}
                onClick={() =>
                  void act(async () => {
                    await apiPost('/owner/v1/auth/mfa/disable', { password, code });
                    setCodes(null);
                    setPassword('');
                    setMsg({
                      ok: true,
                      text: 'Two-step verification is off. Other browsers were signed out.',
                    });
                    refresh();
                  })
                }
              >
                Turn off
              </Button>
            </div>
          </form>
        )}
        <Message m={msg} />
      </div>
    </Card>
  );
}
