import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { SessionUser } from '@pharmapro/contracts';
import { call } from '../lib/bridge';
import { useBranding } from '../lib/branding';
import { Button } from './Button';
import { TextField, useFieldErrors } from './form';
import { Notice } from './Notice';
import { StartupRestore } from '../features/settings/BackupSections';
import { JoinBranchForm } from '../features/lan/LanPanels';

export function AuthFrame({
  icon,
  title,
  subtitle,
  wide = false,
  children,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  /** A wider card (two-column form) for longer forms such as first-run setup. */
  wide?: boolean;
  children: ReactNode;
}) {
  const { branding } = useBranding();
  // Split screen: a branded panel beside the form. When the window is short, the page scrolls
  // from the top instead of cutting the top off.
  return (
    <main className="h-full overflow-y-auto bg-canvas">
      <div className="flex min-h-full gap-4 p-4">
        <aside className="relative hidden w-[38%] max-w-xl shrink-0 overflow-hidden rounded-[28px] bg-night p-10 text-white lg:flex lg:flex-col lg:justify-between">
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-24 size-96 rounded-full bg-accent-500 opacity-40 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-32 -left-16 size-80 rounded-full bg-sky-400 opacity-20 blur-3xl"
          />
          <div className="relative flex items-center gap-3">
            <div className="flex size-12 items-center justify-center overflow-hidden rounded-2xl bg-white/10 text-xl">
              {branding.logo ? (
                <img src={branding.logo} alt="" className="size-full object-cover" />
              ) : (
                <span aria-hidden>✳</span>
              )}
            </div>
            <div className="leading-tight">
              <p className="text-lg font-semibold">{branding.appName ?? 'PharmaPro POS'}</p>
              <p className="text-sm text-white/60">
                {branding.tagline ?? 'Pharmacy point of sale'}
              </p>
            </div>
          </div>
          <div className="relative">
            <p className="text-[34px] leading-tight font-light">
              Fast checkout.
              <br />
              Every batch and expiry in check.
            </p>
            <ul className="mt-6 space-y-2 text-sm text-white/70">
              <li>• Works offline: sales never wait for the internet</li>
              <li>• FEFO stock, expiry alerts and returns built in</li>
              <li>• Encrypted backups and cloud sync when you choose</li>
            </ul>
          </div>
          <p className="relative text-xs text-white/40">Your records stay on this computer.</p>
        </aside>
        <div className="flex flex-1 items-center justify-center py-6">
          <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
            <div className="mb-5 flex items-center gap-2.5 lg:hidden">
              <div
                aria-hidden
                className="flex size-10 items-center justify-center overflow-hidden rounded-xl bg-night text-white"
              >
                {branding.logo ? (
                  <img src={branding.logo} alt="" className="size-full object-cover" />
                ) : (
                  '✳'
                )}
              </div>
              <div className="leading-tight">
                <p className="text-[15px] font-semibold text-ink">
                  {branding.appName ?? 'PharmaPro POS'}
                </p>
                <p className="text-xs text-ink-subtle">Works offline · this computer only</p>
              </div>
            </div>
            <section className="rounded-[28px] bg-surface p-8 shadow-lg">
              <div className="mb-6 flex items-start gap-3">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-50 text-accent-700 [&>svg]:size-5">
                  {icon}
                </div>
                <div>
                  <h1 className="text-[22px] leading-tight font-normal tracking-tight text-ink">
                    {title}
                  </h1>
                  <p className="mt-0.5 text-[13px] text-ink-subtle">{subtitle}</p>
                </div>
              </div>
              {children}
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}

/** Shown once, on a fresh installation with no users. Creates the first administrator. */
export function FirstRunSetup({ onDone }: { onDone: (user: SessionUser) => void }) {
  const [form, setForm] = useState({
    displayName: '',
    username: '',
    password: '',
    confirmPassword: '',
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const errors = useFieldErrors();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const set = (key: keyof typeof form) => (v: string) => {
    setForm((f) => ({ ...f, [key]: v }));
    errors.clear(key);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const r = await call('setupFirstAdmin', form);
    setBusy(false);
    if (r.ok) onDone(r.data);
    else {
      errors.set(r.error.fieldErrors ?? {});
      setMessage(r.error.fieldErrors ? null : r.error.message);
    }
  };

  return (
    <AuthFrame
      icon={<ShieldCheck aria-hidden />}
      title="Create the administrator account"
      subtitle="First-time setup. The administrator manages products, stock, purchases and staff accounts."
      wide
    >
      <form className="space-y-3" onSubmit={submit} noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            inputRef={first}
            label="Full name"
            value={form.displayName}
            onChange={set('displayName')}
            error={errors.get('displayName')}
            required
          />
          <TextField
            label="Username"
            value={form.username}
            onChange={set('username')}
            error={errors.get('username')}
            hint="Letters, numbers, dot or dash. Used to sign in."
            required
          />
          <TextField
            label="Password"
            type="password"
            value={form.password}
            onChange={set('password')}
            error={errors.get('password')}
            hint="At least 8 characters."
            required
          />
          <TextField
            label="Confirm password"
            type="password"
            value={form.confirmPassword}
            onChange={set('confirmPassword')}
            error={errors.get('confirmPassword')}
            required
          />
        </div>
        {message && <Notice tone="warning">{message}</Notice>}
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Creating…' : 'Create administrator and sign in'}
        </Button>
      </form>
      {/* M6B: an extra checkout PC joins the branch's main counter instead of starting empty. */}
      <details className="mt-4 text-sm" data-testid="first-run-join">
        <summary className="cursor-pointer font-medium text-accent-700">
          Is this an extra checkout PC? Connect it to the branch’s main counter
        </summary>
        <div className="mt-3">
          <JoinBranchForm />
        </div>
      </details>
      {/* A replacement PC restores the old one's backup instead of starting empty. */}
      <details className="mt-4 text-sm" data-testid="first-run-restore">
        <summary className="cursor-pointer font-medium text-accent-700">
          Moving from another computer? Restore a backup instead
        </summary>
        <div className="mt-3">
          <StartupRestore />
        </div>
      </details>
      <Notice className="mt-4">
        Keep this password safe. Administrators can reset staff passwords, but if the only
        administrator forgets theirs it cannot be recovered in the app. Add a second administrator
        later (see Q-11).
      </Notice>
    </AuthFrame>
  );
}

export function SignInScreen({
  onDone,
  locked,
}: {
  onDone: (user: SessionUser) => void;
  locked: boolean;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const errors = useFieldErrors();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const r = await call('signIn', { username, password });
    setBusy(false);
    if (r.ok) {
      onDone(r.data);
      return;
    }
    errors.set(r.error.fieldErrors ?? {});
    if (!r.error.fieldErrors) setMessage(r.error.message);
    setPassword('');
  };

  return (
    <AuthFrame
      icon={locked ? <Lock aria-hidden /> : <KeyRound aria-hidden />}
      title={locked ? 'Screen locked' : 'Sign in to start a shift'}
      subtitle="Sales, stock changes and purchases are recorded under your name."
    >
      <form className="space-y-3" onSubmit={submit} noValidate>
        <TextField
          inputRef={first}
          label="Username"
          value={username}
          onChange={(v) => {
            setUsername(v);
            errors.clear('username');
          }}
          error={errors.get('username')}
          autoCapitalize="none"
        />
        <TextField
          label="Password"
          type="password"
          value={password}
          onChange={(v) => {
            setPassword(v);
            errors.clear('password');
          }}
          error={errors.get('password')}
        />
        {message && (
          <p
            role="alert"
            className="rounded-md bg-danger-50 px-3 py-2 text-[13px] font-medium text-danger-700"
          >
            {message}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Checking…' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-4 text-xs text-ink-subtle">
        Forgot your password? An administrator can reset it in Settings › Users.
      </p>
    </AuthFrame>
  );
}
