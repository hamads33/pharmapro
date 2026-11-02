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
  icon: LucideIcon;
  shortcut?: string;
}

export const PRIMARY_NAV: NavItem[] = [
  { id: 'checkout', label: 'Checkout', icon: ScanBarcode, shortcut: 'F2' },
  { id: 'sales', label: 'Sales', icon: ReceiptText, shortcut: 'F6' },
  { id: 'products', label: 'Products', icon: Pill },
  { id: 'inventory', label: 'Inventory', icon: Boxes },
  { id: 'purchases', label: 'Purchases', icon: PackagePlus },
  { id: 'suppliers', label: 'Suppliers', icon: Truck },
  { id: 'returns', label: 'Returns', icon: Undo2 },
  { id: 'customers', label: 'Customers', icon: BookUser },
  { id: 'reports', label: 'Reports', icon: ChartColumn },
];

export const SECONDARY_NAV: NavItem[] = [
  { id: 'sync', label: 'Sync', icon: RefreshCw },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const ALL_NAV = [...PRIMARY_NAV, ...SECONDARY_NAV];

/** Sidebar groups (Sales / Inventory / Reports / System), separated by dividers. */
const GROUPS: Array<{ label: string; items: PageId[] }> = [
  { label: 'Sales', items: ['checkout', 'sales', 'returns', 'customers'] },
  { label: 'Inventory', items: ['products', 'inventory', 'purchases', 'suppliers'] },
  { label: 'Reports', items: ['reports'] },
];
const byId = new Map(ALL_NAV.map((n) => [n.id, n]));

/**
 * Light icon rail. Every button has its name for screen readers and a hover/focus tooltip; the
 * active page is an accent pill with an accent icon and a leading indicator bar.
 */
export function NavigationRail({
  current,
  onNavigate,
  logo,
}: {
  current: PageId;
  onNavigate: (id: PageId) => void;
  /** The pharmacy's logo (data URL) from Settings › Branding, or null for the PharmaPro mark. */
  logo?: string | null;
}) {
  const renderItem = (item: NavItem) => {
    const active = item.id === current;
    const Icon = item.icon;
    return (
      <li key={item.id} className="relative">
        {active && (
          <span
            aria-hidden
            className="absolute top-2 bottom-2 -left-2 w-[3px] rounded-r-full bg-accent-600"
          />
        )}
        <button
          type="button"
          onClick={() => onNavigate(item.id)}
          aria-current={active ? 'page' : undefined}
          aria-label={item.label}
          title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
          className={cx(
            'group relative mx-auto flex size-10 items-center justify-center rounded-lg transition-colors duration-150 ease-out',
            active
              ? 'bg-accent-50 text-accent-700'
              : 'text-ink-subtle hover:bg-surface-sunken hover:text-ink',
          )}
        >
          <Icon aria-hidden className="size-5" strokeWidth={1.5} />
          <span
            aria-hidden
            className="pointer-events-none absolute left-full z-30 ml-3 hidden items-center gap-1.5 rounded-md bg-ink px-2.5 py-1 text-xs font-medium whitespace-nowrap text-surface shadow-lg group-hover:flex group-focus-visible:flex"
          >
            {item.label}
            {item.shortcut ? <span className="opacity-60">{item.shortcut}</span> : null}
          </span>
        </button>
      </li>
    );
  };

  return (
    <nav aria-label="Main" className="flex shrink-0 flex-col">
      <div className="flex w-16 flex-1 flex-col justify-between border-r border-line bg-surface py-3">
        <div>
          <div className="mx-auto mb-3 flex size-10 items-center justify-center overflow-hidden rounded-lg bg-accent-600 text-white">
            {logo ? (
              <img src={logo} alt="" className="size-full object-cover" />
            ) : (
              <svg
                aria-hidden
                viewBox="0 0 20 20"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              >
                <path d="M10 4v12M4 10h12" />
              </svg>
            )}
          </div>
          {GROUPS.map((g, i) => (
            <div key={g.label}>
              {i > 0 && <div aria-hidden className="mx-auto my-2.5 h-px w-8 bg-line" />}
              <ul aria-label={g.label} className="space-y-1">
                {g.items.map((id) => renderItem(byId.get(id)!))}
              </ul>
            </div>
          ))}
        </div>
        <ul aria-label="System" className="space-y-1 border-t border-line pt-3">
          {SECONDARY_NAV.map(renderItem)}
        </ul>
      </div>
    </nav>
  );
}
