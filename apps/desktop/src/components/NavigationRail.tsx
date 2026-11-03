import {
  BookUser,
  Boxes,
  ChartColumn,
  PackagePlus,
  Pill,
  ReceiptText,
  RefreshCw,
  ScanBarcode,
  Settings,
  Truck,
  Undo2,
  LogOut,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../lib/cx';

export type PageId =
  | 'checkout'
  | 'sales'
  | 'products'
  | 'inventory'
  | 'purchases'
  | 'suppliers'
  | 'returns'
  | 'customers'
  | 'reports'
  | 'sync'
  | 'settings';

export interface NavItem {
  id: PageId;
  label: string;
  /** Visible label under the icon (fits the 72px rail on one line). */
  short?: string;
  icon: LucideIcon;
  shortcut?: string;
}

export const PRIMARY_NAV: NavItem[] = [
  { id: 'checkout', label: 'Checkout', short: 'Sale', icon: ScanBarcode, shortcut: 'F2' },
  { id: 'sales', label: 'Sales', short: 'Sales', icon: ReceiptText, shortcut: 'F6' },
  { id: 'products', label: 'Products', short: 'Items', icon: Pill },
  { id: 'inventory', label: 'Inventory', short: 'Stock', icon: Boxes },
  { id: 'purchases', label: 'Purchases', short: 'Purchase', icon: PackagePlus },
  { id: 'suppliers', label: 'Suppliers', short: 'Suppliers', icon: Truck },
  { id: 'returns', label: 'Returns', short: 'Returns', icon: Undo2 },
  { id: 'customers', label: 'Customers', short: 'People', icon: BookUser },
  { id: 'reports', label: 'Reports', short: 'Reports', icon: ChartColumn },
];

export const SECONDARY_NAV: NavItem[] = [
  { id: 'sync', label: 'Sync', short: 'Sync', icon: RefreshCw },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: Settings },
];

export const ALL_NAV = [...PRIMARY_NAV, ...SECONDARY_NAV];

const GROUPS: Array<{ label: string; items: PageId[] }> = [
  { label: 'Sales', items: ['checkout', 'sales', 'returns', 'customers'] },
  { label: 'Inventory', items: ['products', 'inventory', 'purchases', 'suppliers'] },
  { label: 'Reports', items: ['reports'] },
];
const byId = new Map(ALL_NAV.map((n) => [n.id, n]));

/**
 * Floating black pill rail (reference design): white icons at 60%, the active page a white 44px
 * rounded square with a black icon, Lock as a separate black square at the bottom. Every button
 * keeps its name for screen readers and a hover tooltip.
 */
export function NavigationRail({
  current,
  onNavigate,
  logo,
  onLock,
}: {
  current: PageId;
  onNavigate: (id: PageId) => void;
  /** The pharmacy's logo (data URL) from Settings › Branding, or null for the PharmaPro mark. */
  logo?: string | null;
  onLock: () => void;
}) {
  const renderItem = (item: NavItem) => {
    const active = item.id === current;
    const Icon = item.icon;
    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => onNavigate(item.id)}
          aria-current={active ? 'page' : undefined}
          aria-label={item.label}
          className={cx(
            'group relative mx-auto flex size-11 items-center justify-center rounded-[14px] transition-colors duration-150 ease-out',
            active
              ? 'bg-on-night text-night'
              : 'text-on-night/60 hover:bg-on-night/10 hover:text-on-night',
          )}
        >
          <Icon aria-hidden className="size-[20px]" strokeWidth={1.6} />
          <span
            aria-hidden
            className="pointer-events-none absolute left-full z-30 ml-3 hidden items-center gap-1.5 rounded-[10px] bg-night px-2.5 py-1.5 text-xs whitespace-nowrap text-on-night shadow-lg group-hover:flex group-focus-visible:flex"
          >
            {item.label}
            {item.shortcut ? <span className="text-on-night/50">{item.shortcut}</span> : null}
          </span>
        </button>
      </li>
    );
  };

  return (
    <nav aria-label="Main" className="flex w-[72px] shrink-0 flex-col gap-3 pt-3 pb-3 pl-3">
      <div className="flex min-h-0 w-[60px] flex-1 flex-col justify-between overflow-y-auto rounded-[16px] bg-night py-2.5 [scrollbar-width:none]">
        <div>
          <div className="mx-auto mb-1.5 flex size-9 items-center justify-center overflow-hidden text-on-night">
            {logo ? (
              <img src={logo} alt="" className="size-full rounded-[14px] object-cover" />
            ) : (
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="size-7"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" />
              </svg>
            )}
          </div>
          {GROUPS.map((g, i) => (
            <div key={g.label}>
              {i > 0 && <div aria-hidden className="mx-auto my-1.5 h-px w-8 bg-on-night/10" />}
              <ul aria-label={g.label} className="space-y-1">
                {g.items.map((id) => renderItem(byId.get(id)!))}
              </ul>
            </div>
          ))}
        </div>
        <ul aria-label="System" className="space-y-1 border-t border-on-night/10 pt-1.5">
          {SECONDARY_NAV.map(renderItem)}
        </ul>
      </div>
      <button
        type="button"
        onClick={onLock}
        aria-label="Lock"
        title="Lock the screen and sign out"
        className="flex h-12 w-[60px] shrink-0 items-center justify-center rounded-[16px] bg-night text-on-night transition-colors duration-150 hover:bg-night-soft"
      >
        <LogOut aria-hidden className="size-5" strokeWidth={1.6} />
      </button>
    </nav>
  );
}
