import { useCallback, useEffect, useRef, useState } from 'react';
import { LockScreen } from './components/LockScreen';
import { NavigationRail } from './components/NavigationRail';
import type { PageId } from './components/NavigationRail';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { StatusFooter } from './components/StatusFooter';
import { TopStatusBar } from './components/TopStatusBar';
import { applyCartAction, EMPTY_CART } from './features/checkout/cart';
import type { CartAction, CartState } from './features/checkout/cart';
import { CheckoutPage } from './features/checkout/CheckoutPage';
import type { CheckoutHandle } from './features/checkout/CheckoutPage';
import { isEditableTarget } from './lib/keyboard';
import { useSystemStatus } from './lib/useSystemStatus';
import {
  InventoryPage,
  ProductsPage,
  PurchasesPage,
  ReturnsPage,
  SalesPage,
  SuppliersPage,
} from './pages/OperationsPages';
import { ReportsPage } from './pages/ReportsPage';
import type { SettingsSection } from './pages/SettingsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SyncCenterPage } from './pages/SyncCenterPage';

/** AppShell: top status bar, labelled navigation rail, page area and status footer. */
export function App() {
  const status = useSystemStatus();
  const [page, setPage] = useState<PageId>('checkout');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('profile');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [locked, setLocked] = useState(false);
  const checkout = useRef<CheckoutHandle>(null);

  // The preview cart lives here so it survives navigating away and back. Memory only.
  const [cart, setCart] = useState<CartState>(EMPTY_CART);
  // Source of truth for dispatch; every cart change goes through dispatch, which keeps it current.
  const cartRef = useRef(cart);
  const dispatch = useCallback((action: CartAction) => {
    const result = applyCartAction(cartRef.current, action);
    cartRef.current = result.state;
    setCart(result.state);
    return result;
  }, []);

  const goToCheckout = useCallback(() => {
    setPage('checkout');
    requestAnimationFrame(() => checkout.current?.focusSearch());
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (locked || document.querySelector('dialog[open]')) return;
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
          // Never navigate away underneath a cashier typing into a quantity/cash field (UX-04).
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
  }, [page, locked, goToCheckout]);

  const navigate = (id: PageId) => (id === 'checkout' ? goToCheckout() : setPage(id));

  return (
    <div className="flex h-full flex-col">
      <TopStatusBar
        devices={status.devices}
        sync={status.sync}
        onOpenDevices={() => {
          setSettingsSection('printer');
          setPage('settings');
        }}
        onOpenSync={() => setPage('sync')}
        onShowShortcuts={() => setShortcutsOpen(true)}
        onLock={() => setLocked(true)}
      />
      <div className="flex min-h-0 flex-1">
        <NavigationRail current={page} onNavigate={navigate} />
        <main className="min-w-0 flex-1" aria-label={page}>
          {page === 'checkout' && (
            <CheckoutPage cart={cart} dispatch={dispatch} handleRef={checkout} />
          )}
          {page === 'sales' && <SalesPage />}
          {page === 'products' && <ProductsPage />}
          {page === 'inventory' && <InventoryPage />}
          {page === 'purchases' && <PurchasesPage />}
          {page === 'suppliers' && <SuppliersPage />}
          {page === 'returns' && <ReturnsPage />}
          {page === 'reports' && <ReportsPage />}
          {page === 'sync' && <SyncCenterPage sync={status.sync} onRefresh={status.refresh} />}
          {page === 'settings' && (
            <SettingsPage
              section={settingsSection}
              onSection={setSettingsSection}
              app={status.app}
              database={status.database}
              devices={status.devices}
            />
          )}
        </main>
      </div>
      <StatusFooter
        app={status.app}
        database={status.database}
        sync={status.sync}
        onShowShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {locked && (
        <LockScreen
          onClose={() => {
            setLocked(false);
            goToCheckout();
          }}
        />
      )}
    </div>
  );
}
