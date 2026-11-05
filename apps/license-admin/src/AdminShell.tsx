import {
  Building2,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorSmartphone,
  Repeat,
  Rocket,
  ScrollText,
  Settings,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Brand, useCompany } from './Branding';
import { ApiError, post, setCsrf } from './lib/api';
import type { Admin, Permission, SupportContext } from './lib/api';
import { CustomerPage } from './pages/Customer';
import { CustomersPage } from './pages/Customers';
import { DeploymentsPage } from './pages/Deployments';
import { ReleasesPage } from './pages/Releases';
import { StaffPage } from './pages/Staff';
import { AuditPage } from './pages/Audit';
import { OfflinePage } from './pages/Offline';
import { TransfersPage } from './pages/Transfers';
import { CompanyPage } from './pages/Company';
import { OwnerSupportPage } from './pages/OwnerSupport';
import { OverviewPage } from './pages/Overview';
import { Button, Message, cx } from './ui';

const NAV = [
  { path: '/overview', label: 'Overview', icon: LayoutDashboard, need: 'platform.read' },
  { path: '/customers', label: 'Customers', icon: Users, need: 'platform.read' },
  {
    path: '/deployments',
    label: 'Computers & deployments',
    icon: MonitorSmartphone,
    need: 'platform.read',
  },
  { path: '/transfers', label: 'Transfer requests', icon: Repeat, need: 'platform.read' },
  { path: '/offline', label: 'Offline activation', icon: KeyRound, need: 'licenses.manage' },
  { path: '/releases', label: 'Software releases', icon: Rocket, need: 'platform.read' },
  { path: '/staff', label: 'Team & access', icon: UserCog, need: 'platform.read' },
  { path: '/audit', label: 'Audit log', icon: ScrollText, need: 'audit.read' },
  { path: '/company', label: 'Company branding', icon: Building2, need: 'staff.manage' },
];
export function AdminShell({
  admin,
  roleLabel,
  permissions,
  route,
  onSignedOut,
  support,
  onSessionChanged,
}: {
  admin: Admin;
  roleLabel: string;
  permissions: Permission[];
  route: string;
  onSignedOut: () => void;
  support?: SupportContext | null;
  onSessionChanged: () => void;
}) {
  const has = (p: Permission) => permissions.includes(p);
  const canWrite = (p: Permission) => !support && has(p);
  const [ending, setEnding] = useState(false);
  useEffect(() => {
    if (!support) return;
    const remaining = Date.parse(support.until) - Date.now();
    const timer = setTimeout(onSessionChanged, Math.max(0, remaining) + 50);
    return () => clearTimeout(timer);
  }, [support, onSessionChanged]);
  const { company } = useCompany();
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    if (!mobile) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobile(false);
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [mobile]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = NAV.find(
    (n) => route.startsWith(n.path) || (n.path === '/customers' && route.startsWith('/customer/')),
  );
  const logout = async () => {
    setBusy(true);
    setError(null);
    try {
      await post('/vendor/v1/auth/logout');
      setCsrf('');
      onSignedOut();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not sign out. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  const initials = admin.displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase();
  return (
    <div className="min-h-dvh bg-canvas">
      <a
        href="#admin-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('admin-content')?.focus();
        }}
        className="sr-only z-50 bg-white p-3 focus:not-sr-only focus:fixed"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-20 max-w-[1500px] items-center justify-between gap-3 px-4 sm:px-8">
          <a href="#/overview" aria-label="PharmaPro administration home" className="min-w-0">
            <Brand />
          </a>
          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden items-center gap-3 border-r border-line pr-4 md:flex">
              <span className="flex size-9 items-center justify-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-700">
                {initials}
              </span>
              <div>
                <p className="text-sm font-semibold">{admin.displayName}</p>
                <p className="text-xs text-ink-subtle">{roleLabel.replace(/^Vendor /, '')}</p>
              </div>
            </div>
            <Button onClick={() => void logout()} disabled={busy}>
              <LogOut className="size-4" aria-hidden />
              <span>{busy ? 'Signing out...' : 'Log out'}</span>
            </Button>
            <button
              aria-label={mobile ? 'Close navigation' : 'Open navigation'}
              aria-expanded={mobile}
              aria-controls="admin-navigation"
              className="rounded-lg border border-line p-2 lg:hidden"
              onClick={() => setMobile((v) => !v)}
            >
              {mobile ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        <nav
          id="admin-navigation"
          aria-label="Main"
          className={cx(
            'mx-auto max-w-[1500px] px-4 sm:px-8 lg:block',
            mobile ? 'block' : 'hidden',
          )}
        >
          <ul className="grid max-h-[65dvh] grid-cols-2 gap-1 overflow-y-auto pb-3 lg:flex lg:max-h-none lg:flex-wrap lg:gap-1 lg:overflow-visible lg:pb-0">
            {NAV.filter(
              (n) =>
                support?.kind !== 'owner' &&
                has(n.need as Permission) &&
                (n.path !== '/company' || !support),
            ).map((n) => {
              const active = selected?.path === n.path;
              const labels: Record<string, string> = {
                '/deployments': 'Computers',
                '/transfers': 'Transfers',
                '/releases': 'Releases',
                '/staff': 'Team & access',
                '/company': 'Branding',
              };
              return (
                <li key={n.path}>
                  <a
                    href={`#${n.path}`}
                    aria-label={n.label}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setMobile(false)}
                    className={cx(
                      'flex min-h-12 items-center gap-2 rounded-lg px-3 text-[13px] transition lg:rounded-none lg:border-b-2',
                      active
                        ? 'bg-emerald-50 font-semibold text-emerald-800 lg:border-emerald-600 lg:bg-transparent'
                        : 'text-ink-subtle hover:bg-surface-muted hover:text-ink lg:border-transparent',
                    )}
                  >
                    <n.icon className="size-4 shrink-0" aria-hidden />
                    {labels[n.path] ?? n.label}
                  </a>
                </li>
              );
            })}
          </ul>
          <p className="pb-3 text-xs text-ink-subtle lg:hidden">
            {admin.displayName} &middot; {roleLabel.replace(/^Vendor /, '')}
          </p>
        </nav>
      </header>
      <div className="min-w-0">
        <main
          id="admin-content"
          tabIndex={-1}
          className="mx-auto min-w-0 max-w-[1500px] px-4 py-6 outline-none sm:px-8 sm:py-8"
        >
          {error && (
            <div className="mb-4">
              <Message m={{ ok: false, text: error }} />
            </div>
          )}
          {support && (
            <div
              role="status"
              className="sticky top-[92px] z-10 lg:top-[144px] mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
            >
              <div>
                <p className="font-semibold">Impersonating {support.targetName} · Read-only</p>
                <p className="text-xs">
                  Operator: {support.operatorName} · Ends{' '}
                  {new Date(support.until).toLocaleTimeString()} · {support.reason}
                </p>
              </div>
              <Button
                disabled={ending}
                onClick={async () => {
                  setEnding(true);
                  try {
                    await post('/vendor/v1/support/stop');
                    onSessionChanged();
                  } catch (e) {
                    setError(e instanceof ApiError ? e.message : 'Could not end support session.');
                  } finally {
                    setEnding(false);
                  }
                }}
              >
                Return to Super Admin
              </Button>
            </div>
          )}
          {support?.kind === 'owner' ? (
            <OwnerSupportPage
              customerId={support.customerId!}
              support={support}
              onChanged={onSessionChanged}
            />
          ) : route.startsWith('/owner-support/') ? (
            canWrite('staff.manage') ? (
              <OwnerSupportPage
                customerId={route.slice('/owner-support/'.length)}
                onChanged={onSessionChanged}
              />
            ) : (
              <Message
                m={{ ok: false, text: 'Only a Super Admin can start owner impersonation.' }}
              />
            )
          ) : route.startsWith('/company') ? (
            canWrite('staff.manage') ? (
              <CompanyPage />
            ) : (
              <Message m={{ ok: false, text: 'Only a Super Admin can edit company branding.' }} />
            )
          ) : route.startsWith('/customer/') ? (
            <CustomerPage
              id={route.slice(10)}
              has={(p) =>
                support ? !p.endsWith('.manage') && !p.endsWith('.lifecycle') && has(p) : has(p)
              }
            />
          ) : route.startsWith('/customers') ? (
            <CustomersPage canWrite={canWrite('customers.manage')} />
          ) : route.startsWith('/deployments') ? (
            <DeploymentsPage canManage={canWrite('deployments.manage')} />
          ) : route.startsWith('/releases') ? (
            <ReleasesPage
              canManage={canWrite('releases.manage')}
              canPublishStable={canWrite('releases.publish_stable')}
            />
          ) : route.startsWith('/staff') ? (
            <StaffPage
              canManage={canWrite('staff.manage')}
              selfId={admin.id}
              onImpersonated={onSessionChanged}
            />
          ) : route.startsWith('/transfers') ? (
            <TransfersPage canWrite={canWrite('devices.manage')} />
          ) : route.startsWith('/offline') ? (
            <OfflinePage canWrite={canWrite('licenses.manage')} />
          ) : route.startsWith('/audit') ? (
            <AuditPage />
          ) : (
            <OverviewPage />
          )}
        </main>
        <footer className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-5 text-xs text-ink-subtle sm:px-8">
          <span>
            © {new Date().getFullYear()} {company.name} · {company.tagline}
          </span>
          <span className="flex items-center gap-4">
            {company.supportEmail && (
              <a href={`mailto:${company.supportEmail}`} className="hover:text-accent-700">
                Contact support
              </a>
            )}
            {company.website && (
              <a
                href={company.website}
                target="_blank"
                rel="noreferrer"
                className="hover:text-accent-700"
              >
                Company website
              </a>
            )}
            <Settings className="size-3.5" aria-hidden />
            Admin console
          </span>
        </footer>
      </div>
    </div>
  );
}
