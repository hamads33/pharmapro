import {
  Boxes,
  ChartColumn,
  CloudCog,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageOpen,
  ReceiptText,
  Truck,
  Undo2,
  UserRound,
  WifiOff,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { owner } from '@pharmapro/contracts';
import { Button, Card, DataHealth, PageHeader } from './components/kit';
import { cx } from './components/ui';
import { ApiError, apiGet, apiPost, setCsrfToken, setUnauthenticatedHandler } from './lib/api';
import { href, navigate, useRoute } from './lib/router';
import { LoginPage, SetPasswordPage } from './pages/Auth';
import { InventoryPage } from './pages/Inventory';
import { PurchasesPage, ReturnsPage, SyncPage } from './pages/More';
import { OverviewPage } from './pages/Overview';
import { ReportsPage, SalesPage } from './pages/Sales';
import { SupportConsentSection, SupportConsentBanner } from './pages/SupportConsent';
import { TwoStepSection } from './pages/Security';

const NAV: Array<{ path: string; label: string; icon: LucideIcon }> = [
  { path: '/', label: 'Overview', icon: LayoutDashboard },
  { path: '/sales', label: 'Sales', icon: ReceiptText },
  { path: '/reports', label: 'Reports', icon: ChartColumn },
  { path: '/inventory', label: 'Inventory', icon: Boxes },
  { path: '/purchases', label: 'Purchases', icon: Truck },
  { path: '/returns', label: 'Returns', icon: Undo2 },
  { path: '/sync', label: 'Sync & data health', icon: CloudCog },
];

type Auth =
  | { state: 'checking' }
  | { state: 'signed_out' }
  | { state: 'offline' }
  | { state: 'signed_in'; me: owner.OwnerMe };

/** Owner dashboard (read-only). Every figure comes from records synchronized by the pharmacy computer. */
export function App() {
  const route = useRoute();
  const [auth, setAuth] = useState<Auth>({ state: 'checking' });

  const check = useCallback(() => {
    apiGet<owner.OwnerMe>('/owner/v1/auth/me').then(
      (me) => {
        setCsrfToken(me.csrfToken);
        setAuth({ state: 'signed_in', me });
      },
      (e: unknown) =>
        setAuth(
          e instanceof ApiError && e.status === 0 ? { state: 'offline' } : { state: 'signed_out' },
        ),
    );
  }, []);
  useEffect(() => {
    setUnauthenticatedHandler(() => setAuth({ state: 'signed_out' }));
    check();
  }, [check]);

  if (route.path === '/set-password')
    return <SetPasswordPage token={route.params.get('token') ?? ''} />;
  if (auth.state === 'checking')
    return (
      <div
        className="flex min-h-dvh items-center justify-center text-sm text-ink-subtle"
        role="status"
      >
        Loading…
      </div>
    );
  if (auth.state === 'offline')
    return (
      <main className="flex min-h-dvh items-center justify-center px-4">
        <Card className="max-w-sm" padded>
          <div className="flex flex-col items-center text-center">
            <WifiOff aria-hidden className="mb-2 size-6 text-danger-700" />
            <h1 className="font-semibold text-ink">Cannot reach the PharmaPro cloud</h1>
            <p className="mt-1 text-sm text-ink-subtle">
              Check your internet connection. Billing at the pharmacy is not affected.
            </p>
            <Button className="mt-3" onClick={check}>
              Try again
            </Button>
          </div>
        </Card>
      </main>
    );
  if (auth.state === 'signed_out')
    return (
      <LoginPage
        onSignedIn={(me) => {
          setCsrfToken(me.csrfToken);
          setAuth({ state: 'signed_in', me });
        }}
      />
    );
  if (auth.me.features.mfaRequired && !auth.me.mfa.enabled)
    return (
      <EnrollmentGate
        me={auth.me}
        onDone={check}
        onSignedOut={() => setAuth({ state: 'signed_out' })}
      />
    );
  return (
    <Shell me={auth.me} path={route.path} onSignedOut={() => setAuth({ state: 'signed_out' })} />
  );
}

/** Q-70: on a server that requires it, an owner without two-step verification can only set it up. */
function EnrollmentGate({
  me,
  onDone,
  onSignedOut,
}: {
  me: owner.OwnerMe;
  onDone: () => void;
  onSignedOut: () => void;
}) {
  const [enabled, setEnabled] = useState(false);
  return (
    <main className="mx-auto w-full max-w-lg space-y-4 px-4 py-8">
      <PageHeader
        title="Set up two-step verification"
        description={`${me.account.displayName}, this dashboard requires a code from an authenticator app at every sign-in. Set it up once to continue.`}
      />
      <TwoStepSection onChanged={() => setEnabled(true)} />
      <div className="flex gap-2">
        {enabled && (
          <Button variant="primary" onClick={onDone}>
            I have saved my recovery codes — continue
          </Button>
        )}
        <Button
          onClick={async () => {
            await apiPost('/owner/v1/auth/logout', {}).catch(() => undefined);
            setCsrfToken('');
            onSignedOut();
          }}
        >
          Sign out
        </Button>
      </div>
    </main>
  );
}

function Shell({
  me,
  path,
  onSignedOut,
}: {
  me: owner.OwnerMe;
  path: string;
  onSignedOut: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [status, setStatus] = useState<owner.SyncOverview | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      apiGet<owner.SyncOverview>('/owner/v1/sync').then(
        (s) => alive && setStatus(s),
        () => undefined,
      );
    void load();
    const t = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  const signOut = async () => {
    await apiPost('/owner/v1/auth/logout', {}).catch(() => undefined);
    setCsrfToken('');
    onSignedOut();
    navigate('/');
  };
  const nav = (
    <ul className="space-y-0.5">
      {NAV.map((n) => {
        const active = n.path === path || (n.path === '/' && path === '');
        return (
          <li key={n.path}>
            <a
              href={href(n.path)}
              onClick={() => setMenu(false)}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'flex h-11 items-center gap-3 rounded-[14px] px-3 text-[15px] focus-visible:ring-2 focus-visible:ring-accent-600 focus-visible:outline-none',
                active
                  ? 'bg-accent-50 text-accent-700'
                  : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
              )}
            >
              <n.icon aria-hidden className="size-4" />
              {n.label}
            </a>
          </li>
        );
      })}
    </ul>
  );
  const page =
    path === '/sales' ? (
      <SalesPage />
    ) : path === '/reports' ? (
      <ReportsPage cashierReports={me.features.cashierReports} />
    ) : path === '/inventory' ? (
      <InventoryPage />
    ) : path === '/purchases' ? (
      <PurchasesPage />
    ) : path === '/returns' ? (
      <ReturnsPage />
    ) : path === '/sync' ? (
      <SyncPage />
    ) : path === '/account' ? (
      <AccountPage me={me} />
    ) : (
      <OverviewPage />
    );

  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <aside
        data-theme="dark"
        className="hidden lg:sticky lg:top-4 lg:m-4 lg:mr-0 lg:flex lg:h-[calc(100dvh-2rem)] lg:flex-col lg:overflow-hidden lg:rounded-[24px] lg:bg-night lg:text-ink"
      >
        <Brand />
        <nav aria-label="Dashboard sections" className="flex-1 overflow-y-auto px-3 py-2">
          {nav}
        </nav>
        <Account me={me} onSignOut={signOut} />
      </aside>
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-surface/95 px-4 py-2 backdrop-blur lg:hidden">
        <Brand compact />
        <Button
          variant="ghost"
          className="size-10 px-0"
          aria-label={menu ? 'Close menu' : 'Open menu'}
          aria-expanded={menu}
          onClick={() => setMenu((m) => !m)}
        >
          {menu ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
        </Button>
      </header>
      {menu && (
        <div className="fixed inset-x-0 top-14 z-20 border-b border-line bg-surface px-3 pb-3 shadow-md lg:hidden">
          <nav aria-label="Dashboard sections">{nav}</nav>
          <Account me={me} onSignOut={signOut} />
        </div>
      )}
      <main
        id="main"
        className="mx-auto w-full max-w-[1400px] space-y-4 px-4 py-5 sm:px-6 lg:px-6 lg:py-6"
      >
        <SupportConsentBanner />
        <DataHealth status={status} />
        {page}
      </main>
    </div>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <a href={href('/')} className={cx('flex items-center gap-2.5', !compact && 'px-5 py-4')}>
      <span
        aria-hidden
        className="flex size-9 items-center justify-center rounded-[12px] bg-ink text-surface"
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
      </span>
      <span className="leading-tight">
        <span className="block text-[17px] font-medium text-ink">PharmaPro</span>
        <span className="block text-xs text-ink-subtle">Owner dashboard · read-only</span>
      </span>
    </a>
  );
}

function Account({ me, onSignOut }: { me: owner.OwnerMe; onSignOut: () => void }) {
  return (
    <div className="mt-2 flex items-center gap-2 border-t border-line px-3 pt-3 lg:px-4 lg:py-4">
      <a
        href={href('/account')}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1 hover:bg-surface-sunken"
      >
        <UserRound aria-hidden className="size-4 shrink-0 text-ink-subtle" />
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[13px] font-medium text-ink">
            {me.account.displayName}
          </span>
          <span className="block truncate text-xs text-ink-subtle">{me.account.email}</span>
        </span>
      </a>
      <Button
        variant="ghost"
        className="size-9 px-0"
        aria-label="Sign out"
        title="Sign out"
        onClick={onSignOut}
      >
        <LogOut aria-hidden className="size-4" />
      </Button>
    </div>
  );
}

function AccountPage({ me }: { me: owner.OwnerMe }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="space-y-4">
      <PageHeader title="Account" description={`${me.account.displayName} · ${me.account.email}`} />
      <Card
        title="Change password"
        subtitle="Signs out every other browser where you are signed in"
        padded
        className="max-w-lg"
      >
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiPost('/owner/v1/auth/change-password', {
                currentPassword: current,
                newPassword: next,
                ...(me.mfa.enabled ? { code } : {}),
              });
              setMsg({ ok: true, text: 'Password changed.' });
              setCurrent('');
              setNext('');
              setCode('');
            } catch (err) {
              setMsg({
                ok: false,
                text: err instanceof ApiError ? err.message : 'Could not change the password.',
              });
            }
          }}
        >
          <label className="block text-[13px] font-medium text-ink-muted">
            Current password
            <input
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-line-strong px-3 text-sm focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none"
            />
          </label>
          <label className="block text-[13px] font-medium text-ink-muted">
            New password (at least 12 characters)
            <input
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-line-strong px-3 text-sm focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none"
            />
          </label>
          {me.mfa.enabled && (
            <label className="block text-[13px] font-medium text-ink-muted">
              Code from your authenticator app
              <input
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-line-strong px-3 text-sm focus:border-accent-600 focus:ring-2 focus:ring-accent-100 focus:outline-none"
              />
            </label>
          )}
          {msg && (
            <p
              role={msg.ok ? 'status' : 'alert'}
              className={cx('text-[13px] font-medium', msg.ok ? 'text-ok-700' : 'text-danger-700')}
            >
              {msg.text}
            </p>
          )}
          <Button type="submit" variant="primary" disabled={!current || next.length < 12}>
            Change password
          </Button>
        </form>
        <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-subtle">
          <PackageOpen aria-hidden className="size-3.5" />
          Lost access? Ask your PharmaPro administrator for a one-time reset link.
        </p>
      </Card>
      <TwoStepSection />
      <SupportConsentSection />
    </div>
  );
}
