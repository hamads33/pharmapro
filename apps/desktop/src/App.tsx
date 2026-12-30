import { draftStore } from './features/purchases/purchaseDraft';
import { DISPLAY_NAME } from '../brand';
import { useAppearance } from './lib/appearance';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { SessionUser } from '@pharmapro/contracts';
import { FirstRunSetup, SignInScreen } from './components/AuthScreens';
import { NavigationRail } from './components/NavigationRail';
import type { PageId } from './components/NavigationRail';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { StatusFooter } from './components/StatusFooter';
import { ToastProvider, useToast } from './components/Toast';
import { TopStatusBar } from './components/TopStatusBar';
import { CheckoutPage } from './features/checkout/CheckoutPage';
import type { CheckoutHandle } from './features/checkout/CheckoutPage';
import { useCheckoutSession } from './features/checkout/useCheckoutSession';
import { AuthContext } from './lib/auth';
import { call } from './lib/bridge';
import { useBranding } from './lib/branding';
import { isEditableTarget } from './lib/keyboard';
import { useIpcQuery } from './lib/useIpcQuery';
import { useSystemStatus } from './lib/useSystemStatus';
import type { SettingsSection } from './pages/SettingsPage';
import { StartupRestore } from './features/settings/BackupSections';
import {
  ActivationScreen,
  LicenseBanner,
  useLicenseStatus,
} from './features/licensing/LicensePanels';

/** Screens other than Sale load on first visit (smaller start-up on old PCs). */
const SalesPage = lazy(() =>
  import('./features/sales/SalesPage').then((m) => ({ default: m.SalesPage })),
);
const InventoryPage = lazy(() =>
  import('./features/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })),
);
const ProductsPage = lazy(() =>
  import('./features/products/ProductsPage').then((m) => ({ default: m.ProductsPage })),
);
const PurchasesPage = lazy(() =>
  import('./features/purchases/PurchasesPage').then((m) => ({ default: m.PurchasesPage })),
);
const SuppliersPage = lazy(() =>
  import('./features/suppliers/SuppliersPage').then((m) => ({ default: m.SuppliersPage })),
);
const ReturnsPage = lazy(() =>
  import('./features/returns/ReturnsPage').then((m) => ({ default: m.ReturnsPage })),
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const CustomersPage = lazy(() =>
  import('./pages/CustomersPage').then((m) => ({ default: m.CustomersPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const SyncCenterPage = lazy(() =>
  import('./pages/SyncCenterPage').then((m) => ({ default: m.SyncCenterPage })),
);

type AuthView =
  | { state: 'loading' }
  | { state: 'setup' }
  | { state: 'signin'; locked: boolean }
  | { state: 'ready'; user: SessionUser }
  | { state: 'error'; message: string };

/** Offline sign-in gate (AUTH-01): nothing behind it renders until the main process has a session. */
export function App() {
  const [auth, setAuth] = useState<AuthView>({ state: 'loading' });
  const license = useLicenseStatus();
  // The activation screen comes before first-time setup (M5). It is passed once the licence is
  // usable, or skipped by choice only in a build that does not enforce licensing.
  const [activationPassed, setActivationPassed] = useState(false);

  useEffect(() => {
    void call('getAuthState').then((r) => {
      if (!r.ok)
        // Show the database's own diagnosis (e.g. damaged file, blocked restore) when there is one.
        void call('getDatabaseStatus').then((d) =>
          setAuth({
            state: 'error',
            message: d.ok && d.data.state === 'error' ? d.data.message : r.error.message,
          }),
        );
      else if (r.data.session) setAuth({ state: 'ready', user: r.data.session });
      else setAuth(r.data.needsSetup ? { state: 'setup' } : { state: 'signin', locked: false });
    });
  }, []);

  const signOut = useCallback(() => {
    void call('signOut').then(() => setAuth({ state: 'signin', locked: true }));
  }, []);

  if (auth.state === 'loading') return <div className="h-full bg-canvas" aria-busy="true" />;
  if (auth.state === 'error') {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-4 overflow-y-auto bg-canvas p-6">
        <div
          role="alert"
          className="w-full max-w-2xl rounded-xl border border-transparent bg-surface p-6 text-sm"
        >
          <p className="font-semibold text-danger-700">{DISPLAY_NAME} cannot start</p>
          <p className="mt-1 text-ink-muted">{auth.message}</p>
        </div>
        {/* Restoring needs no sign-in here: an administrator from the backup authorises it. */}
        <div className="w-full max-w-2xl">
          <StartupRestore />
        </div>
      </main>
    );
  }
  if (auth.state === 'setup') {
    if (!license.status && !license.error)
      return <div className="h-full bg-canvas" aria-busy="true" />;
    if (license.status && !activationPassed)
      return (
        <ActivationScreen
          status={license.status}
          onChanged={license.setStatus}
          onContinue={() => setActivationPassed(true)}
        />
      );
    return <FirstRunSetup onDone={(user) => setAuth({ state: 'ready', user })} />;
  }
  if (auth.state === 'signin')
    return (
      <SignInScreen locked={auth.locked} onDone={(user) => setAuth({ state: 'ready', user })} />
    );

  return (
    <AuthContext.Provider value={{ user: auth.user, isAdmin: auth.user.role === 'admin', signOut }}>
      <ToastProvider>
        {/* Keyed by user so a different person never inherits the previous bill or screens. */}
        <Workspace key={auth.user.id} user={auth.user} onLock={signOut} />
      </ToastProvider>
    </AuthContext.Provider>
  );
}

/** AppShell: top status bar, labelled navigation rail, page area and status footer. */
function Workspace({ user, onLock }: { user: SessionUser; onLock: () => void }) {
  useEffect(() => () => draftStore.save(null), [user.id]);
  const { setUserId } = useAppearance();
  useEffect(() => {
    setUserId(user.id);
    return () => setUserId(null);
  }, [user.id, setUserId]);
  const status = useSystemStatus();
  const license = useLicenseStatus();
  const [page, setPage] = useState<PageId>('checkout');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('account');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const checkout = useRef<CheckoutHandle>(null);
  const toast = useToast();

  // The checkout bill lives here so it survives navigating away and back, and is saved as this
  // user's draft so locking the screen or a restart never loses it.
  const session = useCheckoutSession(status.refresh);
  const profile = useIpcQuery('getPharmacyProfile', undefined);
  const { branding } = useBranding();

  // Window title: "Behtreen POS — Misbah Pharmacy" (Windows taskbar and Alt+Tab).
  const pharmacyName = profile.data?.name?.trim();
  useEffect(() => {
    const app = branding.appName || DISPLAY_NAME;
    document.title = pharmacyName ? `${app} — ${pharmacyName}` : app;
  }, [branding.appName, pharmacyName]);

  const lock = useCallback(async () => {
    if (await session.flush()) onLock();
    else
      toast(
        'warn',
        'The unfinished bill could not be saved, so the screen was not locked. Try again, or finish or clear the bill first.',
      );
  }, [session, onLock, toast]);

  const goToCheckout = useCallback(() => {
    setPage('checkout');
    requestAnimationFrame(() => checkout.current?.focusSearch());
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const editingOtherField =
        isEditableTarget(e.target) && (e.target as HTMLElement).id !== 'medicine-search';
      switch (e.key) {
        case 'F1':
          e.preventDefault();
          setShortcutsOpen(true);
          return;
        case 'F2':
          e.preventDefault();
          goToCheckout();
          return;
        case 'F4':
          e.preventDefault();
          if (page === 'checkout') checkout.current?.openPayment();
          return;
        case 'F6':
          e.preventDefault();
          // Never navigate away underneath someone typing into another field (UX-04).
          if (!editingOtherField) setPage('sales');
          return;
      }
      // Scanner/typing safety (BAR-02, UX-05): stray printable keys on Checkout go to the search
      // box instead of being lost, but never when another input has focus.
      if (
        page === 'checkout' &&
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !isEditableTarget(e.target)
      ) {
        checkout.current?.focusSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [page, goToCheckout]);

  const navigate = (id: PageId) => (id === 'checkout' ? goToCheckout() : setPage(id));

  // Licence state changes with the date and with renewals: look again every five minutes and
  // whenever Settings is opened.
  const reloadLicense = license.reload;
  useEffect(() => {
    const t = setInterval(() => void reloadLicense(), 5 * 60_000);
    return () => clearInterval(t);
  }, [reloadLicense]);
  useEffect(() => {
    if (page === 'settings') void reloadLicense();
  }, [page, reloadLicense]);

  return (
    <div className="flex h-full flex-col bg-canvas">
      <div className="flex min-h-0 flex-1">
        <NavigationRail
          current={page}
          onNavigate={navigate}
          logo={branding.logo}
          onLock={() => void lock()}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopStatusBar
            onNotifications={() => {
              setSettingsSection('notifications');
              setPage('settings');
            }}
            title={page === 'checkout' ? 'Sale' : null}
            user={user}
            pharmacyName={profile.data ? profile.data.name || null : undefined}
            appName={branding.appName}
            devices={status.devices}
            sync={status.sync}
            onOpenDevices={() => {
              setSettingsSection('printer');
              setPage('settings');
            }}
            onOpenSync={() => setPage('sync')}
            onShowShortcuts={() => setShortcutsOpen(true)}
            onOpenProfile={() => {
              setSettingsSection('profile');
              setPage('settings');
            }}
          />
          {license.status && (
            <LicenseBanner
              status={license.status}
              onOpen={() => {
                setSettingsSection('license');
                setPage('settings');
              }}
            />
          )}
          <main key={page} className="animate-page min-h-0 min-w-0 flex-1" aria-label={page}>
            <Suspense fallback={null}>
              {page === 'checkout' && (
                <CheckoutPage
                  session={session}
                  handleRef={checkout}
                  onManageProducts={() => setPage('products')}
                />
              )}
              {page === 'sales' && <SalesPage />}
              {page === 'products' && <ProductsPage />}
              {page === 'inventory' && <InventoryPage />}
              {page === 'purchases' && <PurchasesPage />}
              {page === 'suppliers' && <SuppliersPage />}
              {page === 'returns' && <ReturnsPage />}
              {page === 'customers' && <CustomersPage />}
              {page === 'reports' && <ReportsPage />}
              {page === 'sync' && <SyncCenterPage sync={status.sync} onRefresh={status.refresh} />}
              {page === 'settings' && (
                <SettingsPage
                  section={settingsSection}
                  onSection={setSettingsSection}
                  app={status.app}
                  database={status.database}
                  devices={status.devices}
                  onDevicesChanged={status.refresh}
                  onProfileChanged={profile.reload}
                  onLicenseChanged={() => void license.reload()}
                />
              )}
            </Suspense>
          </main>
        </div>
      </div>
      <StatusFooter
        app={status.app}
        database={status.database}
        sync={status.sync}
        license={license.status}
        onOpenLicense={() => {
          setSettingsSection('license');
          setPage('settings');
        }}
        onShowShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
