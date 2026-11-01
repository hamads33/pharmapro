import { Cloud, Keyboard, Lock, Printer, ScanBarcode, ShieldCheck, UserRound } from 'lucide-react';
import type { SessionUser } from '@pharmapro/contracts';
import type { ReactNode } from 'react';
import { formatKarachiDate, formatKarachiTime } from '@pharmapro/domain';
import type { Loadable } from '../lib/useSystemStatus';
import type { DeviceStatus, SyncStatus } from '@pharmapro/contracts';
import { useNow } from '../lib/useNow';
import { StatusDot, stateLabel } from './StatusIndicator';
import type { IndicatorState } from './StatusIndicator';
import { Kbd } from './Kbd';

function Chip({
  icon,
  name,
  state,
  detail,
  onClick,
}: {
  icon: ReactNode;
  name: string;
  state: IndicatorState;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={detail}
      aria-label={`${name}: ${stateLabel[state]}. ${detail}`}
      className="inline-flex h-10 items-center gap-1.5 rounded-full bg-surface px-3.5 text-xs text-ink-muted shadow-sm hover:shadow-md [&>svg]:size-3.5 [&>svg]:text-ink-subtle"
    >
      {icon}
      <span className="font-medium text-ink">{name}</span>
      <StatusDot state={state} />
      <span className="hidden xl:inline">{stateLabel[state]}</span>
    </button>
  );
}

export function TopStatusBar({
  devices,
  sync,
  onOpenDevices,
  onOpenSync,
  onShowShortcuts,
  onLock,
  pharmacyName,
  user,
  appName,
}: {
  devices: Loadable<DeviceStatus>;
  sync: Loadable<SyncStatus>;
  onOpenDevices: () => void;
  onOpenSync: () => void;
  onShowShortcuts: () => void;
  onLock: () => void;
  /** undefined while loading; null when no profile is set up. */
  pharmacyName: string | null | undefined;
  user: SessionUser;
  /** Custom application name (Settings › Branding). */
  appName?: string | null;
}) {
  const now = useNow();
  const stateOf = <T,>(l: Loadable<T>, pick: (v: T) => IndicatorState): IndicatorState =>
    l.state === 'loaded' ? pick(l.value) : l.state === 'failed' ? 'error' : 'checking';
  const detailOf = <T,>(l: Loadable<T>, pick: (v: T) => string): string =>
    l.state === 'loaded' ? pick(l.value) : l.state === 'failed' ? l.message : 'Checking…';

  return (
    <header className="flex h-16 shrink-0 items-center gap-3 pr-5 pl-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <div
          aria-hidden
          className="flex size-9 items-center justify-center rounded-xl bg-night text-white"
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
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[17px] font-semibold tracking-tight text-ink">
            {appName ?? 'PharmaPro'}
          </span>
          <span className="text-xs font-medium text-ink-subtle">POS</span>
        </div>
        <span aria-hidden className="mx-1 h-5 w-px bg-line" />
        <span
          className={`truncate text-[13px] ${pharmacyName ? 'font-medium text-ink-muted' : 'text-ink-subtle'}`}
          title={
            pharmacyName
              ? 'Pharmacy name printed on receipts (Settings › Pharmacy profile)'
              : 'Pharmacy name, address and receipt footer are set up in Settings › Pharmacy profile'
          }
        >
          {pharmacyName === undefined ? '' : pharmacyName || 'Pharmacy profile not set up'}
        </span>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <p
          className="mr-1 hidden text-right text-xs leading-4 text-ink-muted tabular lg:block"
          title="Pakistan time (Asia/Karachi)"
        >
          <span className="block font-semibold text-ink">{formatKarachiTime(now)}</span>
          {formatKarachiDate(now)}
        </p>
        <Chip
          icon={<Cloud aria-hidden />}
          name="Sync"
          state={stateOf(sync, (s) => s.state)}
          detail={detailOf(sync, (s) => s.detail)}
          onClick={onOpenSync}
        />
        <Chip
          icon={<Printer aria-hidden />}
          name="Printer"
          state={stateOf(devices, (d) => d.printer.state)}
          detail={detailOf(devices, (d) => d.printer.detail)}
          onClick={onOpenDevices}
        />
        <Chip
          icon={<ScanBarcode aria-hidden />}
          name="Scanner"
          state={stateOf(devices, (d) => d.scanner.state)}
          detail={detailOf(devices, (d) => d.scanner.detail)}
          onClick={onOpenDevices}
        />
        <span aria-hidden className="mx-0.5 h-5 w-px bg-line" />
        <button
          type="button"
          onClick={onShowShortcuts}
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-surface px-3 text-xs font-medium text-ink-muted shadow-sm hover:shadow-md"
        >
          <Keyboard aria-hidden className="size-4" />
          <span className="hidden min-[1500px]:inline">Shortcuts</span>
          <Kbd>F1</Kbd>
        </button>
        <span
          className="inline-flex h-8 max-w-48 items-center gap-2 pl-1 text-xs"
          title={`Signed in as ${user.username}`}
        >
          <span
            className={`flex size-6 shrink-0 items-center justify-center rounded-full ${user.role === 'admin' ? 'bg-accent-50 text-accent-700' : 'bg-surface-sunken text-ink-subtle'}`}
          >
            {user.role === 'admin' ? (
              <ShieldCheck aria-hidden className="size-3.5" />
            ) : (
              <UserRound aria-hidden className="size-3.5" />
            )}
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate font-semibold text-ink">{user.displayName}</span>
            <span className="block text-[11px] text-ink-subtle">
              {user.role === 'admin' ? 'Administrator' : 'Cashier'}
            </span>
          </span>
        </span>
        <button
          type="button"
          onClick={onLock}
          title="Lock the screen and sign out"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2 text-xs font-medium text-ink-muted hover:bg-surface-muted"
        >
          <Lock aria-hidden className="size-3.5" />
          Lock
        </button>
      </div>
    </header>
  );
}
