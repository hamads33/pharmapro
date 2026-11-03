import { KeyRound, LockKeyhole } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { owner } from '@pharmapro/contracts';
import { Button } from '../components/kit';
import { ApiError, apiPost } from '../lib/api';
import { navigate } from '../lib/router';

function Shell({
  title,
  subtitle,
  icon,
  children,
}: {
  title: string;
  subtitle: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <div
            aria-hidden
            className="flex size-9 items-center justify-center rounded-[12px] bg-night text-on-night"
          >
            <svg
              viewBox="0 0 20 20"
              className="size-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
            >
              <path d="M10 4v12M4 10h12" />
            </svg>
          </div>
          <div className="leading-tight">
            <p className="text-[15px] font-semibold text-ink">PharmaPro</p>
            <p className="text-xs text-ink-subtle">Owner dashboard · read-only</p>
          </div>
        </div>
        <section className="rounded-xl border border-line bg-surface p-6 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-accent-50 text-accent-700 [&>svg]:size-4">
              {icon}
            </span>
            <div>
              <h1 className="text-lg font-semibold text-ink">{title}</h1>
              <p className="text-[13px] text-ink-subtle">{subtitle}</p>
            </div>
          </div>
          {children}
        </section>
        <p className="mt-4 text-center text-xs text-ink-subtle">
          This dashboard only shows records sent by the pharmacy computer. It cannot change sales or
          stock.
        </p>
      </div>
    </main>
  );
}

function Field({
  label,
  type,
  value,
  onChange,
  autoComplete,
  error,
}: {
  label: string;
  type: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  error?: string | undefined;
}) {
  return (
    <label className="block">
      <span className="text-[13px] font-medium text-ink-muted">{label}</span>
      <input
        type={type}
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error || undefined}
        className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none aria-invalid:border-danger-600"
      />
      {error && <span className="mt-1 block text-xs font-medium text-danger-700">{error}</span>}
    </label>
  );
}

export function LoginPage({ onSignedIn }: { onSignedIn: (me: owner.OwnerMe) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed.');
      if (err instanceof ApiError && err.code === 'invalid_token') {
        // The second step expired: start again from the password.
        setChallenge(null);
        setPassword('');
      }
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  if (challenge)
    return (
      <Shell
        title="Two-step verification"
        subtitle="Enter the 6-digit code from your authenticator app, or one of your recovery codes"
        icon={<LockKeyhole aria-hidden />}
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(async () =>
              onSignedIn(
                await apiPost<owner.OwnerMe>('/owner/v1/auth/mfa/verify', { challenge, code }),
              ),
            );
          }}
        >
          <Field
            label="Verification code"
            value={code}
            onChange={setCode}
            type="text"
            autoComplete="one-time-code"
          />
          {error && (
            <p role="alert" className="text-[13px] font-medium text-danger-700">
              {error}
            </p>
          )}
          <Button
            type="submit"
            variant="primary"
            className="h-10 w-full"
            disabled={busy || code.trim().length < 6}
          >
            {busy ? 'Checking…' : 'Verify'}
          </Button>
          <p className="text-xs text-ink-subtle">
            Lost your phone and your recovery codes? Your PharmaPro administrator can reset two-step
            verification after confirming who you are.
          </p>
        </form>
      </Shell>
    );
  return (
    <Shell
      title="Sign in"
      subtitle="Owner access to pharmacy reports"
      icon={<LockKeyhole aria-hidden />}
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(async () => {
            const r = await apiPost<owner.LoginResponse>('/owner/v1/auth/login', {
              email,
              password,
            });
            if ('mfaRequired' in r) {
              setChallenge(r.challenge);
              setPassword('');
            } else onSignedIn(r);
          });
        }}
      >
        <Field
          label="E-mail"
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="username"
        />
        <Field
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />
        {error && (
          <p role="alert" className="text-[13px] font-medium text-danger-700">
            {error}
          </p>
        )}
        <Button
          type="submit"
          variant="primary"
          className="h-10 w-full"
          disabled={busy || !email || !password}
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <p className="text-xs text-ink-subtle">
          Forgot your password? Ask your PharmaPro administrator for a one-time reset link.
        </p>
      </form>
    </Shell>
  );
}

export function SetPasswordPage({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const mismatch = confirm && password !== confirm ? 'The passwords do not match' : undefined;
  if (done)
    return (
      <Shell title="Password saved" subtitle="You can sign in now" icon={<KeyRound aria-hidden />}>
        <Button variant="primary" className="h-10 w-full" onClick={() => navigate('/')}>
          Go to sign in
        </Button>
      </Shell>
    );
  return (
    <Shell
      title="Set your password"
      subtitle="This link works once and expires after 30 minutes"
      icon={<KeyRound aria-hidden />}
    >
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await apiPost('/owner/v1/auth/password-token', { token, password });
            window.history.replaceState(null, '', '#/');
            setDone(true);
          } catch (err) {
            setError(err instanceof ApiError ? err.message : 'The password could not be saved.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field
          label="New password (at least 12 characters)"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
        />
        <Field
          label="Confirm password"
          type="password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          error={mismatch}
        />
        {error && (
          <p role="alert" className="text-[13px] font-medium text-danger-700">
            {error}
          </p>
        )}
        <Button
          type="submit"
          variant="primary"
          className="h-10 w-full"
          disabled={busy || password.length < 12 || password !== confirm}
        >
          {busy ? 'Saving…' : 'Save password'}
        </Button>
      </form>
    </Shell>
  );
}
