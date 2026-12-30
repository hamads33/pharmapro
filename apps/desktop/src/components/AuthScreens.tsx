import { DISPLAY_NAME } from '../../brand';
import mark from '../../assets/icon.svg';
import wordmark from '../../assets/Wordmark.svg';
import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { SessionUser, SignInBanner } from '@pharmapro/contracts';
import { useIpcQuery } from '../lib/useIpcQuery';
import { call } from '../lib/bridge';
import { useBranding } from '../lib/branding';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { TextField, useFieldErrors } from './form';
import { Notice } from './Notice';
import { StartupRestore } from '../features/settings/BackupSections';
import { JoinBranchForm } from '../features/lan/LanPanels';

export function AuthFrame({
  icon,
  title,
  subtitle,
  wide = false,
  placement,
  children,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  /** A wider card (two-column form) for longer forms such as first-run setup. */
  wide?: boolean;
  placement?: 'signin' | 'signup';
  children: ReactNode;
}) {
  const { branding } = useBranding();
  const [ad, setAd] = useState<SignInBanner | null>(null);
  useEffect(() => {
    if (!placement) return;
    let active = true;
    async function refresh() {
      const result = await call('getSignInBanner').catch(() => null);
      if (active) setAd(result?.ok ? result.data : null);
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 300000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [placement]);
  const banner =
    placement && ad && (ad.placement === placement || ad.placement === 'both') ? ad : null;
  // Split screen: a branded panel beside the form. When the window is short, the page scrolls
  // from the top instead of cutting the top off.
  return (
    <main className="h-full overflow-y-auto bg-canvas">
      <div className="flex min-h-full gap-4 p-4">
        <aside className="relative hidden w-[38%] max-w-xl shrink-0 overflow-hidden rounded-[16px] bg-night p-10 text-on-night lg:flex lg:flex-col lg:justify-between">
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-24 size-96 rounded-full bg-accent-500 opacity-40 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-32 -left-16 size-80 rounded-full bg-accent-500 opacity-10 blur-3xl"
          />
          <div className="relative flex items-center gap-3">
            {!branding.logo && !branding.appName ? (
              <div>
                <img
                  src={wordmark}
                  alt={DISPLAY_NAME}
                  className="h-10 max-w-full object-contain object-left invert"
                />
                <p className="mt-1 text-sm text-on-night/60">
                  {branding.tagline ?? 'Pharmacy point of sale'}
                </p>
              </div>
            ) : (
              <>
                <div className="flex size-12 items-center justify-center overflow-hidden rounded-2xl bg-on-night/10 text-xl">
                  {branding.logo ? (
                    <img src={branding.logo} alt="" className="size-full object-cover" />
                  ) : (
                    <img src={mark} alt="" className="size-full object-contain" />
                  )}
                </div>
                <div className="leading-tight">
                  <p className="text-lg font-semibold">{branding.appName ?? DISPLAY_NAME}</p>
                  <p className="text-sm text-on-night/60">
                    {branding.tagline ?? 'Pharmacy point of sale'}
                  </p>
                </div>
              </>
            )}
          </div>
          {banner ? (
            <section
              aria-label="Advertisement"
              className="relative my-6 min-w-0 [overflow-wrap:anywhere]"
            >
              <p className="mb-4 text-xs tracking-widest text-on-night/70 uppercase">
                Advertisement · Behtreen Softwares
              </p>
              {banner.artwork && (
                <img
                  src={banner.artwork}
                  alt=""
                  className="mb-5 max-h-[28vh] w-full rounded-2xl object-contain"
                />
              )}
              <h2 className="text-[30px] leading-tight font-semibold">{banner.headline}</h2>
              <p className="mt-3 text-base leading-relaxed whitespace-pre-line text-on-night/80">
                {banner.message}
              </p>
            </section>
          ) : (
            <div className="relative">
              <p className="text-[34px] leading-tight font-light">
                Fast checkout.
                <br />
                Every batch and expiry in check.
              </p>
              <ul className="mt-6 space-y-2 text-sm text-on-night/70">
                <li>• Works offline: sales never wait for the internet</li>
                <li>• FEFO stock, expiry alerts and returns built in</li>
                <li>• Encrypted backups and cloud sync when you choose</li>
              </ul>
            </div>
          )}
          <p className="relative text-xs text-on-night/40">Your records stay on this computer.</p>
        </aside>
        <div className="flex flex-1 items-center justify-center py-6">
          <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
            <div className="mb-5 flex items-center gap-2.5 lg:hidden">
              <div
                aria-hidden
                className="flex size-10 items-center justify-center overflow-hidden rounded-xl bg-night text-on-night"
              >
                {branding.logo ? (
                  <img src={branding.logo} alt="" className="size-full object-cover" />
                ) : (
                  <img src={mark} alt="" className="size-full object-contain" />
                )}
              </div>
              <div className="leading-tight">
                <p className="text-[15px] font-semibold text-ink">
                  {branding.appName ?? DISPLAY_NAME}
                </p>
                <p className="text-xs text-ink-subtle">Works offline · this computer only</p>
              </div>
            </div>
            <section className="rounded-[16px] bg-surface p-8 shadow-lg">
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
      placement="signup"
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
        Keep this password safe. Administrators can reset staff passwords. After signing in, create
        a recovery phrase in Settings › My account so a forgotten administrator password can be
        reset on this PC.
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
  const [remembered] = useState(readRemembered);
  const [username, setUsername] = useState(remembered ?? '');
  const [remember, setRemember] = useState(remembered !== null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const errors = useFieldErrors();
  const first = useRef<HTMLInputElement>(null);
  const pass = useRef<HTMLInputElement>(null);
  useEffect(() => (remembered ? pass.current : first.current)?.focus(), [remembered]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const r = await call('signIn', { username, password });
    setBusy(false);
    if (r.ok) {
      writeRemembered(remember ? r.data.username : null);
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
      {...(!locked ? { placement: 'signin' as const } : {})}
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
          inputRef={pass}
          label="Password"
          type="password"
          value={password}
          onChange={(v) => {
            setPassword(v);
            errors.clear('password');
          }}
          error={errors.get('password')}
        />
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <label className="flex cursor-pointer items-center gap-2 font-medium text-ink-muted">
            <input
              type="checkbox"
              className="size-4 accent-[var(--color-night)]"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Remember me on this PC
          </label>
          <button
            type="button"
            className="font-semibold text-accent-700 hover:underline"
            onClick={() => setRecovering(true)}
          >
            Forgot password?
          </button>
        </div>
        {notice && (
          <p
            role="status"
            className="rounded-md bg-surface-sunken px-3 py-2 text-[13px] font-medium text-ok-700"
          >
            {notice}
          </p>
        )}
        {message && (
          <p
            role="alert"
            className="rounded-md bg-surface-sunken px-3 py-2 text-[13px] font-medium text-danger-700"
          >
            {message}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Checking…' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-4 text-xs text-ink-subtle">
        Remember me keeps only your username on this PC, never your password.
      </p>
      <RecoverDialog
        open={recovering}
        initialUsername={username}
        onClose={() => setRecovering(false)}
        onDone={(u) => {
          setRecovering(false);
          setUsername(u);
          setNotice(
            'Password changed. Sign in with your new password. Then create a new recovery phrase in Settings › My account.',
          );
          pass.current?.focus();
        }}
      />
    </AuthFrame>
  );
}

const REMEMBER_KEY = 'pharmapro.rememberedUsername';
function readRemembered(): string | null {
  try {
    return window.localStorage.getItem(REMEMBER_KEY);
  } catch {
    return null;
  }
}
function writeRemembered(username: string | null) {
  try {
    if (username) window.localStorage.setItem(REMEMBER_KEY, username);
    else window.localStorage.removeItem(REMEMBER_KEY);
  } catch {
    /* storage unavailable: nothing to remember */
  }
}

function OwnerRecoveryRequest() {
  const status = useIpcQuery('getLicenseStatus', undefined);
  const licence = status.data;
  return (
    <div className="space-y-3 text-sm">
      <p>
        Contact your licence provider and ask for an administrator recovery review. Support must
        verify your identity through the pharmacy contact already on file.
      </p>
      {status.status === 'loading' ? (
        <p role="status">Checking installation details…</p>
      ) : licence?.licenseId &&
        !licence.deviceKeyReplaced &&
        licence.trustedKeysConfigured &&
        !['device_mismatch', 'untrusted_or_damaged'].includes(licence.reason ?? '') ? (
        <>
          <div className="rounded-xl bg-surface-muted p-3">
            <p className="font-semibold">Installation reference</p>
            <p data-selectable className="break-all font-mono">
              {licence.deviceId}
            </p>
          </div>
          {licence.support.configured && (
            <p data-selectable>
              {licence.support.phone} · {licence.support.email}
            </p>
          )}
        </>
      ) : (
        <p>
          Installation details could not be confirmed. Use the support contact on your original
          purchase documents.
        </p>
      )}
      <p className="text-ink-subtle">
        This reference identifies the computer only. Never share your password, recovery phrase or
        licence key. No request has been sent.
      </p>
    </div>
  );
}

/** Forgotten password. Staff ask an administrator; administrators use their recovery phrase. */
function RecoverDialog({
  open,
  initialUsername,
  onClose,
  onDone,
}: {
  open: boolean;
  initialUsername: string;
  onClose: () => void;
  onDone: (username: string) => void;
}) {
  const [ownerHelp, setOwnerHelp] = useState(false);
  const [form, setForm] = useState({
    username: '',
    newUsername: '',
    phrase: '',
    password: '',
    confirmPassword: '',
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const errors = useFieldErrors();
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setOwnerHelp(false);
    if (open)
      setForm({
        username: initialUsername,
        newUsername: '',
        phrase: '',
        password: '',
        confirmPassword: '',
      });
  }
  const set = (k: keyof typeof form) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    errors.clear(k);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const r = await call('recoverWithPhrase', {
      ...form,
      newUsername: form.newUsername.trim() || undefined,
    });
    setBusy(false);
    if (r.ok) return onDone(form.newUsername.trim() || form.username.trim());
    errors.set(r.error.fieldErrors ?? {});
    if (!r.error.fieldErrors) setMessage(r.error.message);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={ownerHelp ? 'Owner verification' : 'Forgot your password?'}
    >
      {ownerHelp ? (
        <div className="space-y-4">
          <OwnerRecoveryRequest />
          <Button onClick={() => setOwnerHelp(false)}>Back to recovery phrase</Button>
        </div>
      ) : (
        <>
          <p className="mb-4 text-[13px] text-ink-subtle">
            <strong className="font-semibold text-ink-muted">Cashiers and managers:</strong> ask an
            administrator to reset it in Settings › Users.{' '}
            <strong className="font-semibold text-ink-muted">Administrators:</strong> enter the
            one-time phrase from Settings › My account. If you are the only administrator and forgot
            your username, leave it blank and enter a new username.
          </p>
          <form className="grid grid-cols-2 gap-3" onSubmit={submit} noValidate>
            <TextField
              label="Administrator username"
              value={form.username}
              onChange={set('username')}
              error={errors.get('username')}
              autoCapitalize="none"
            />
            <TextField
              label="New username (optional)"
              value={form.newUsername}
              onChange={set('newUsername')}
              error={errors.get('newUsername')}
              autoCapitalize="none"
              maxLength={32}
            />
            <TextField
              label="Recovery phrase"
              value={form.phrase}
              onChange={set('phrase')}
              error={errors.get('phrase')}
              placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
              autoCapitalize="characters"
              spellCheck={false}
              fieldClassName="col-span-2"
              className="font-mono tracking-wider"
            />
            <TextField
              label="New password"
              type="password"
              value={form.password}
              onChange={set('password')}
              error={errors.get('password')}
            />
            <TextField
              label="Confirm new password"
              type="password"
              value={form.confirmPassword}
              onChange={set('confirmPassword')}
              error={errors.get('confirmPassword')}
            />
            {message && (
              <p
                role="alert"
                className="col-span-2 rounded-md bg-surface-sunken px-3 py-2 text-[13px] font-medium text-danger-700"
              >
                {message}
              </p>
            )}
            <div className="col-span-2 flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Checking…' : 'Set new password'}
              </Button>
            </div>
            <Button
              className="col-span-2"
              variant="ghost"
              disabled={busy}
              onClick={() => setOwnerHelp(true)}
            >
              Owner without a recovery phrase?
            </Button>
          </form>
        </>
      )}
    </Dialog>
  );
}
