import {
  KeyRound,
  LogOut,
  MonitorSmartphone,
  Repeat,
  Rocket,
  ScrollText,
  ShieldCheck,
  UserCog,
  Users,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ApiError, get, onUnauthenticated, post, setCsrf } from './lib/api';
import type { Admin, Me, Permission } from './lib/api';
import { DeploymentsPage } from './pages/Deployments';
import { ReleasesPage } from './pages/Releases';
import { StaffPage } from './pages/Staff';
import { AuditPage } from './pages/Audit';
import { CustomerPage } from './pages/Customer';
import { CustomersPage } from './pages/Customers';
import { OfflinePage } from './pages/Offline';
import { TransfersPage } from './pages/Transfers';
import { Button, Field, Message, cx } from './ui';

type Session =
  | { state: 'loading' }
  | { state: 'signed_out' }
  | { state: 'mfa_setup' }
  | { state: 'ready'; admin: Admin; roleLabel: string; permissions: Permission[] };

export function useHashRoute() {
  const [hash, setHash] = useState(() => window.location.hash.replace(/^#/, '') || '/customers');
  useEffect(() => {
    const on = () => setHash(window.location.hash.replace(/^#/, '') || '/customers');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}
export const go = (path: string) => {
  window.location.hash = path;
};

/** Vendor licensing portal. Only vendor staff have accounts here; two-step verification is mandatory. */
export function App() {
  const [session, setSession] = useState<Session>({ state: 'loading' });
  const route = useHashRoute();
  const refresh = useCallback(async () => {
    try {
      const me = await get<Me>('/vendor/v1/auth/me');
      setCsrf(me.csrfToken);
      setSession(
        me.scope === 'full'
          ? {
              state: 'ready',
              admin: me.admin,
              roleLabel: me.roleLabel,
              permissions: me.permissions,
            }
          : { state: 'mfa_setup' },
      );
    } catch {
      setSession({ state: 'signed_out' });
    }
  }, []);
  useEffect(() => {
    onUnauthenticated(() => setSession({ state: 'signed_out' }));
    let alive = true;
    void get<Me>('/vendor/v1/auth/me').then(
      (me) => {
        if (!alive) return;
        setCsrf(me.csrfToken);
        setSession(
          me.scope === 'full'
            ? {
                state: 'ready',
                admin: me.admin,
                roleLabel: me.roleLabel,
                permissions: me.permissions,
              }
            : { state: 'mfa_setup' },
        );
      },
      () => alive && setSession({ state: 'signed_out' }),
    );
    return () => {
      alive = false;
    };
  }, []);

  if (route.startsWith('/setup/')) return <SetupPassword token={route.slice(7)} />;
  if (session.state === 'loading')
    return <div className="min-h-screen bg-canvas" aria-busy="true" />;
  if (session.state === 'signed_out')
    return <SignIn onSetup={() => setSession({ state: 'mfa_setup' })} onDone={refresh} />;
  if (session.state === 'mfa_setup') return <MfaSetup onDone={refresh} />;
  return (
    <Shell
      admin={session.admin}
      roleLabel={session.roleLabel}
      permissions={session.permissions}
      route={route}
      onSignedOut={() => setSession({ state: 'signed_out' })}
    />
  );
}

function Frame({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-md">
        <p className="mb-4 flex items-center gap-2 text-[15px] font-semibold">
          <ShieldCheck aria-hidden className="size-5 text-accent-600" /> PharmaPro Licensing{' '}
          <span className="text-xs font-normal text-ink-subtle">vendor staff only</span>
        </p>
        <section className="space-y-4 rounded-xl border border-line bg-surface p-6 shadow-md">
          <div>
            <h1 className="text-base font-semibold">{title}</h1>
            <p className="text-[13px] text-ink-subtle">{subtitle}</p>
          </div>
          {children}
        </section>
      </div>
    </main>
  );
}

function SignIn({ onSetup, onDone }: { onSetup: () => void; onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setM(null);
    try {
      if (!challenge) {
        const r = await post<{
          mfaRequired?: boolean;
          challenge?: string;
          mfaSetupRequired?: boolean;
          csrfToken?: string;
        }>('/vendor/v1/auth/login', { email, password });
        if (r.mfaSetupRequired) {
          setCsrf(r.csrfToken ?? '');
          onSetup();
        } else setChallenge(r.challenge ?? null);
      } else {
        const r = await post<{ csrfToken: string }>('/vendor/v1/auth/mfa/verify', {
          challenge,
          code,
        });
        setCsrf(r.csrfToken);
        onDone();
      }
    } catch (err) {
      setM({ ok: false, text: err instanceof ApiError ? err.message : 'Sign-in failed.' });
      if (err instanceof ApiError && err.code === 'invalid_challenge') setChallenge(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame
      title={challenge ? 'Two-step verification' : 'Sign in'}
      subtitle={
        challenge
          ? 'Enter the 6-digit code from your authenticator app.'
          : 'Licensing administration for PharmaPro vendor staff. Pharmacies do not sign in here.'
      }
    >
      <form className="space-y-3" onSubmit={submit} noValidate>
        {!challenge ? (
          <>
            <Field
              label="E-mail"
              value={email}
              onChange={setEmail}
              autoComplete="username"
              required
            />
            <Field
              label="Password"
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              required
            />
          </>
        ) : (
          <Field
            label="Code"
            value={code}
            onChange={setCode}
            autoComplete="one-time-code"
            mono
            required
          />
        )}
        <Message m={m} />
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>
          {challenge ? 'Verify' : 'Sign in'}
        </Button>
      </form>
    </Frame>
  );
}

function MfaSetup({ onDone }: { onDone: () => void }) {
  const [secret, setSecret] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void post<{ secret: string; otpauthUri: string }>('/vendor/v1/auth/mfa/setup').then(
      async (s) => {
        if (!alive) return;
        setSecret(s);
        setQr(await QRCode.toDataURL(s.otpauthUri, { margin: 1, width: 180 }));
      },
      (e: unknown) =>
        alive &&
        setM({
          ok: false,
          text: e instanceof ApiError ? e.message : 'Could not start the set-up.',
        }),
    );
    return () => {
      alive = false;
    };
  }, []);
  return (
    <Frame
      title="Set up two-step verification"
      subtitle="Required for every vendor account before any licence data is shown."
    >
      {secret && (
        <div className="space-y-2 text-sm">
          {qr && (
            <img src={qr} alt="QR code for your authenticator app" className="mx-auto size-44" />
          )}
          <p className="text-ink-subtle">Or type this key into the app:</p>
          <p
            className="rounded-md bg-surface-muted p-2 font-mono text-xs break-all"
            data-testid="mfa-secret"
          >
            {secret.secret}
          </p>
        </div>
      )}
      <form
        className="space-y-3"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await post<{ csrfToken: string }>('/vendor/v1/auth/mfa/setup/confirm', {
              code,
            });
            setCsrf(r.csrfToken);
            onDone();
          } catch (err) {
            setM({
              ok: false,
              text: err instanceof ApiError ? err.message : 'That code did not work.',
            });
          }
        }}
      >
        <Field
          label="Code from the app"
          value={code}
          onChange={setCode}
          autoComplete="one-time-code"
          mono
          required
        />
        <Message m={m} />
        <Button type="submit" variant="primary" className="w-full">
          Confirm and continue
        </Button>
      </form>
    </Frame>
  );
}

function SetupPassword({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Frame
      title="Choose your password"
      subtitle="This one-time link was created by the licensing server operator. At least 14 characters."
    >
      <form
        className="space-y-3"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (password !== confirm) return setM({ ok: false, text: 'The passwords do not match.' });
          try {
            await post('/vendor/v1/auth/password-token', { token, password });
            setM({ ok: true, text: 'Password saved. Sign in to set up two-step verification.' });
            setTimeout(() => go('/customers'), 1500);
          } catch (err) {
            setM({
              ok: false,
              text: err instanceof ApiError ? err.message : 'Could not save the password.',
            });
          }
        }}
      >
        <Field
          label="New password"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          required
        />
        <Field
          label="Confirm password"
          type="password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          required
        />
        <Message m={m} />
        <Button type="submit" variant="primary" className="w-full">
          Save password
        </Button>
      </form>
    </Frame>
  );
}

const NAV = [
  { path: '/customers', label: 'Customers', icon: Users, need: 'platform.read' },
  { path: '/deployments', label: 'Deployments', icon: MonitorSmartphone, need: 'platform.read' },
  { path: '/releases', label: 'Releases', icon: Rocket, need: 'platform.read' },
  { path: '/transfers', label: 'Transfer requests', icon: Repeat, need: 'platform.read' },
  { path: '/offline', label: 'Offline activation', icon: KeyRound, need: 'licenses.manage' },
  { path: '/audit', label: 'Audit log', icon: ScrollText, need: 'audit.read' },
  { path: '/staff', label: 'Vendor staff', icon: UserCog, need: 'platform.read' },
];

function Shell({
  admin,
  roleLabel,
  permissions,
  route,
  onSignedOut,
}: {
  admin: Admin;
  roleLabel: string;
  permissions: Permission[];
  route: string;
  onSignedOut: () => void;
}) {
  // What this person may do comes from the server (which also enforces it on every request).
  const has = (p: Permission) => permissions.includes(p);
  const canWrite = has('licenses.manage');
  return (
    <div className="flex min-h-screen bg-canvas">
      <nav
        aria-label="Main"
        className="flex w-60 shrink-0 flex-col border-r border-line bg-surface p-3"
      >
        <p className="mb-4 flex items-center gap-2 px-2 text-[15px] font-semibold">
          <ShieldCheck aria-hidden className="size-5 text-accent-600" /> Licensing
        </p>
        <ul className="space-y-0.5">
          {NAV.filter((n) => has(n.need as Permission)).map((n) => (
            <li key={n.path}>
              <a
                href={`#${n.path}`}
                aria-current={
                  route.startsWith(n.path) ||
                  (n.path === '/customers' && route.startsWith('/customer/'))
                    ? 'page'
                    : undefined
                }
                className={cx(
                  'flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm',
                  route.startsWith(n.path) ||
                    (n.path === '/customers' && route.startsWith('/customer/'))
                    ? 'bg-accent-50 font-medium text-accent-700'
                    : 'text-ink-muted hover:bg-surface-sunken',
                )}
              >
                <n.icon aria-hidden className="size-4" />
                {n.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="mt-auto space-y-2 border-t border-line pt-3 text-[13px]">
          <p className="px-2">
            <span className="font-medium">{admin.displayName}</span>
            <span className="block text-xs text-ink-subtle">
              {roleLabel}
              {permissions.length <= 2 && ' · read-only'}
            </span>
          </p>
          <Button
            variant="ghost"
            className="w-full justify-start"
            onClick={async () => {
              await post('/vendor/v1/auth/logout').catch(() => undefined);
              onSignedOut();
            }}
          >
            <LogOut aria-hidden className="size-4" /> Sign out
          </Button>
        </div>
      </nav>
      <main className="min-w-0 flex-1 px-8 py-6">
        {route.startsWith('/customer/') ? (
          <CustomerPage id={route.slice('/customer/'.length)} has={has} />
        ) : route.startsWith('/deployments') ? (
          <DeploymentsPage canManage={has('deployments.manage')} />
        ) : route.startsWith('/releases') ? (
          <ReleasesPage
            canManage={has('releases.manage')}
            canPublishStable={has('releases.publish_stable')}
          />
        ) : route.startsWith('/staff') ? (
          <StaffPage canManage={has('staff.manage')} selfId={admin.id} />
        ) : route.startsWith('/transfers') ? (
          <TransfersPage canWrite={has('devices.manage')} />
        ) : route.startsWith('/offline') ? (
          <OfflinePage canWrite={canWrite} />
        ) : route.startsWith('/audit') ? (
          <AuditPage />
        ) : (
          <CustomersPage canWrite={has('customers.manage')} />
        )}
      </main>
    </div>
  );
}
