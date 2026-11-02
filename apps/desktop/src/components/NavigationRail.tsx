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

/**
 * Floating dark icon rail (2026 redesign). Labels stay readable: each button carries its name for
 * screen readers and a hover tooltip, and the active page is a white tile.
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
      <li key={item.id}>
        <button
          type="button"
          onClick={() => onNavigate(item.id)}
          aria-current={active ? 'page' : undefined}
          aria-label={item.label}
          title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
          className={cx(
            'group relative mx-auto flex size-11 items-center justify-center rounded-[14px] transition-all',
            active
              ? 'bg-white text-night shadow-md'
              : 'text-white/60 hover:bg-white/10 hover:text-white',
          )}
        >
          <Icon aria-hidden className="size-[1.2rem]" strokeWidth={active ? 2.25 : 1.75} />
          <span
            aria-hidden
            className="pointer-events-none absolute left-full z-20 ml-3 hidden rounded-lg bg-night px-2.5 py-1 text-xs font-medium whitespace-nowrap text-white shadow-lg group-hover:block"
          >
            {item.label}
            {item.shortcut ? <span className="ml-1.5 text-white/50">{item.shortcut}</span> : null}
          </span>
        </button>
      </li>
    );
  };

  return (
    <nav aria-label="Main" className="flex shrink-0 flex-col py-3 pl-3">
      <div className="flex w-[4.25rem] flex-1 flex-col justify-between rounded-[22px] bg-night py-3 shadow-lg">
        <div>
          <div className="mx-auto mb-4 flex size-11 items-center justify-center overflow-hidden rounded-[14px] bg-white/10">
            {logo ? (
              <img src={logo} alt="" className="size-full object-cover" />
            ) : (
              <span aria-hidden className="text-lg font-semibold text-white">
                ✳
              </span>
            )}
          </div>
          <ul className="space-y-1.5">{PRIMARY_NAV.map(renderItem)}</ul>
        </div>
        <ul className="space-y-1.5 pt-3">{SECONDARY_NAV.map(renderItem)}</ul>
      </div>
    </nav>
  );
}
