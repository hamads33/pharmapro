import { Cloud, Keyboard, Lock, Printer, ScanBarcode, ShieldCheck, UserRound } from 'lucide-react';
import type { SessionUser } from '@pharmapro/contracts';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { formatKarachiDate, formatKarachiTime } from '@pharmapro/domain';
import type { Loadable } from '../lib/useSystemStatus';
import type { DeviceStatus, SyncStatus } from '@pharmapro/contracts';
import { useNow } from '../lib/useNow';
import { StatusDot, stateLabel } from './StatusIndicator';
import type { IndicatorState } from './StatusIndicator';
import { Kbd } from './Kbd';

type Device = {
  key: string;
  icon: ReactNode;
  name: string;
  state: IndicatorState;
  detail: string;
  onOpen: () => void;
};

/**
 * One compact status indicator for Sync, Printer and Scanner. It only turns amber/red when
 * something actually blocks work (an error); "not set up" is neutral, not a warning.
 */
function DeviceStatus({
  devices,
  needsProfile,
  onOpenProfile,
}: {
  devices: Device[];
  needsProfile: boolean;
  onOpenProfile: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const problems = devices.filter((d) => d.state === 'error');
  const allReady = devices.every((d) => d.state === 'ready');
  const summary = problems.length
    ? `${problems.map((d) => d.name).join(', ')} need attention`
    : allReady
      ? 'All systems ready'
      : 'Devices';
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Device status: ${devices.map((d) => `${d.name} ${stateLabel[d.state]}`).join(', ')}`}
        title={devices.map((d) => `${d.name}: ${stateLabel[d.state]}`).join(' · ')}
        className={cx(
          'inline-flex h-9 items-center gap-2 rounded-md px-3 text-[13px] font-medium transition-colors duration-150',
          problems.length
            ? 'bg-danger-50 text-danger-700 hover:bg-danger-50'
            : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
        )}
      >
        <span
          aria-hidden
          className={cx(
            'size-2 rounded-full',
            problems.length ? 'bg-danger-600' : allReady ? 'bg-ok-600' : 'bg-ink-disabled',
          )}
        />
        {summary}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Device status"
          className="absolute top-full right-0 z-50 mt-2 w-80 animate-toast-in rounded-xl bg-surface p-2 shadow-lg"
        >
          <ul>
            {devices.map((d) => (
              <li key={d.key}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    d.onOpen();
                  }}
                  className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 hover:bg-surface-sunken [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:stroke-[1.5] [&>svg]:text-ink-subtle"
                >
                  {d.icon}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-medium text-ink">
                      {d.name}
                      <StatusDot state={d.state} className="size-2" />
                      <span className="text-xs font-normal text-ink-subtle">
                        {stateLabel[d.state]}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-muted">{d.detail}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {needsProfile && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenProfile();
              }}
              className="mt-1 w-full rounded-lg border-t border-line px-3 py-2.5 text-left text-sm font-medium text-accent-700 hover:bg-surface-sunken"
            >
              Set up pharmacy profile →
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function TopStatusBar({
  devices,
  sync,
  onOpenDevices,
  onOpenSync,
  onShowShortcuts,
  onLock,
  onOpenProfile,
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
  onOpenProfile: () => void;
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
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface pr-4 pl-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <div aria-hidden className="hidden">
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
        {pharmacyName && (
          <>
            <span aria-hidden className="mx-1 h-5 w-px bg-line" />
            <span
              className="truncate text-sm font-medium text-ink-muted"
              title="Pharmacy name printed on receipts (Settings › Pharmacy profile)"
            >
              {pharmacyName}
            </span>
          </>
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <p
          className="mr-1 hidden text-right text-xs leading-4 text-ink-muted tabular lg:block"
          title="Pakistan time (Asia/Karachi)"
        >
          <span className="block font-semibold text-ink">{formatKarachiTime(now)}</span>
          {formatKarachiDate(now)}
        </p>
        <DeviceStatus
          needsProfile={pharmacyName === null}
          onOpenProfile={onOpenProfile}
          devices={[
            {
              key: 'sync',
              icon: <Cloud aria-hidden />,
              name: 'Cloud sync',
              state: stateOf(sync, (x) => x.state),
              detail: detailOf(sync, (x) => x.detail),
              onOpen: onOpenSync,
            },
            {
              key: 'printer',
              icon: <Printer aria-hidden />,
              name: 'Receipt printer',
              state: stateOf(devices, (d) => d.printer.state),
              detail: detailOf(devices, (d) => d.printer.detail),
              onOpen: onOpenDevices,
            },
            {
              key: 'scanner',
              icon: <ScanBarcode aria-hidden />,
              name: 'Barcode scanner',
              state: stateOf(devices, (d) => d.scanner.state),
              detail: detailOf(devices, (d) => d.scanner.detail),
              onOpen: onOpenDevices,
            },
          ]}
        />
        <span aria-hidden className="mx-0.5 h-5 w-px bg-line" />
        <button
          type="button"
          onClick={onShowShortcuts}
          className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-sunken hover:text-ink"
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
            <span className="block text-xs text-ink-subtle">
              {user.role === 'admin' ? 'Administrator' : 'Cashier'}
            </span>
          </span>
        </span>
        <button
          type="button"
          onClick={onLock}
          title="Lock the screen and sign out"
          className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-sunken hover:text-ink"
        >
          <Lock aria-hidden className="size-3.5" />
          Lock
        </button>
      </div>
    </header>
  );
}
