import {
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
  { id: 'reports', label: 'Reports', icon: ChartColumn },
];

export const SECONDARY_NAV: NavItem[] = [
  { id: 'sync', label: 'Sync', icon: RefreshCw },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const ALL_NAV = [...PRIMARY_NAV, ...SECONDARY_NAV];

/** Narrow labelled rail: keeps checkout space while every section stays one click away. */
export function NavigationRail({
  current,
  onNavigate,
}: {
  current: PageId;
  onNavigate: (id: PageId) => void;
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
          title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
          className={cx(
            'relative flex h-[3.25rem] w-full flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors [@media(max-height:720px)]:h-12',
            active
              ? 'bg-accent-50 text-accent-700'
              : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
          )}
        >
          {active && (
            <span
              aria-hidden
              className="absolute top-2.5 bottom-2.5 -left-2 w-[3px] rounded-r bg-accent-600"
            />
          )}
          <Icon aria-hidden className="size-5" strokeWidth={active ? 2.25 : 1.75} />
          <span className="leading-none">{item.label}</span>
        </button>
      </li>
    );
  };

  return (
    <nav
      aria-label="Main"
      className="flex w-[5.25rem] shrink-0 flex-col justify-between overflow-y-auto border-r border-line bg-surface px-2 py-2"
    >
      <ul className="space-y-0.5">{PRIMARY_NAV.map(renderItem)}</ul>
      <ul className="mt-2 space-y-0.5 border-t border-line pt-2">
        {SECONDARY_NAV.map(renderItem)}
      </ul>
    </nav>
  );
}
