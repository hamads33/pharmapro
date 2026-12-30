import { DISPLAY_NAME } from '../../brand';
import { NotificationBell } from '../features/settings/Notifications';
import { Cloud, MonitorSmartphone, Printer, ScanBarcode } from 'lucide-react';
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
function DevicesIndicator({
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
    window.dispatchEvent(new Event('pos:printer-status'));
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
          'relative flex size-11 items-center justify-center rounded-full bg-surface text-ink transition-colors duration-150 hover:bg-surface-muted',
        )}
      >
        <MonitorSmartphone aria-hidden className="size-5" strokeWidth={1.6} />
        <span
          aria-hidden
          className={cx(
            'absolute top-1.5 right-1.5 size-2.5 rounded-full ring-2 ring-surface',
            problems.length ? 'bg-danger-600' : allReady ? 'bg-ok-600' : 'bg-accent-500',
          )}
        />
        <span className="sr-only">{summary}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Device status"
          className="absolute top-full right-0 z-50 mt-2 w-80 animate-toast-in rounded-2xl bg-surface p-2 shadow-lg"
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
  onNotifications,
  onOpenDevices,
  onOpenSync,
  onOpenProfile,
  title,
  pharmacyName,
  user,
  appName,
}: {
  devices: Loadable<DeviceStatus>;
  sync: Loadable<SyncStatus>;
  onNotifications?: () => void;
  onOpenDevices: () => void;
  onOpenSync: () => void;
  onShowShortcuts: () => void;
  onLock?: () => void;
  onOpenProfile: () => void;
  /** Page title on the Sale screen; other pages draw their own PageHeader. */
  title: string | null;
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
    <header
      className={`flex shrink-0 items-center gap-4 pt-2 pr-6 pl-5 ${title ? 'h-[72px]' : 'h-16'}`}
    >
      <div className="min-w-0">
        {title ? (
          <h1 className="text-[28px] leading-9 font-normal tracking-tight text-ink">{title}</h1>
        ) : null}
        <p
          className={
            title ? 'truncate text-sm text-ink-subtle' : 'truncate text-base text-ink-muted'
          }
        >
          {pharmacyName || appName || DISPLAY_NAME}
          <span className="tabular">
            {' '}
            · {formatKarachiDate(now)} · {formatKarachiTime(now)}
          </span>
        </p>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-3">
        {user.role === 'admin' && onNotifications && (
          <NotificationBell userId={user.id} open={onNotifications} />
        )}
        <DevicesIndicator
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
        <span
          className="flex size-11 items-center justify-center rounded-full bg-night text-sm font-medium text-on-night"
          title={`${user.displayName} · ${user.role === 'admin' ? 'Administrator' : 'Cashier'}`}
          aria-label={`Signed in as ${user.displayName}, ${user.role === 'admin' ? 'Administrator' : 'Cashier'}`}
        >
          {user.displayName
            .split(/\s+/)
            .map((w) => w[0])
            .slice(0, 2)
            .join('')
            .toUpperCase()}
        </span>
      </div>
    </header>
  );
}
