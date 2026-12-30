import { useCallback, useEffect, useState } from 'react';
import type { AppInfo, DeviceStatus, LocalDatabaseStatus, SyncStatus } from '@pharmapro/contracts';
import { observeScanner } from './scannerActivity';
import { fetchData } from './bridge';

export type Loadable<T> =
  { state: 'loading' } | { state: 'loaded'; value: T } | { state: 'failed'; message: string };

export interface SystemStatus {
  app: Loadable<AppInfo>;
  database: Loadable<LocalDatabaseStatus>;
  devices: Loadable<DeviceStatus>;
  sync: Loadable<SyncStatus>;
  refresh: () => void;
}

async function load<T>(fn: () => Promise<T>): Promise<Loadable<T>> {
  try {
    return { state: 'loaded', value: await fn() };
  } catch (error) {
    return {
      state: 'failed',
      message: error instanceof Error ? error.message : 'Status could not be read.',
    };
  }
}

const scanKey = 'pos.scanner.detected';
function detected() {
  try {
    return localStorage.getItem(scanKey) === 'yes';
  } catch {
    return false;
  }
}

export function useSystemStatus(): SystemStatus {
  const [app, setApp] = useState<Loadable<AppInfo>>({ state: 'loading' });
  const [database, setDatabase] = useState<Loadable<LocalDatabaseStatus>>({ state: 'loading' });
  const [scanned, setScanned] = useState(detected);
  const [hardware, setDevices] = useState<Loadable<DeviceStatus>>({ state: 'loading' });
  const [sync, setSync] = useState<Loadable<SyncStatus>>({ state: 'loading' });
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (scanned) return;
    return observeScanner(() => {
      setScanned(true);
      try {
        localStorage.setItem(scanKey, 'yes');
      } catch {
        /* Keep the session status if storage is unavailable. */
      }
    });
  }, [scanned]);
  const devices: Loadable<DeviceStatus> =
    scanned && hardware.state === 'loaded' && hardware.value.scanner.state === 'unverified'
      ? {
          state: 'loaded',
          value: {
            ...hardware.value,
            scanner: {
              state: 'ready',
              label: 'Barcode input detected',
              detail: 'A barcode scan was received on this computer.',
            },
          },
        }
      : hardware;

  useEffect(() => {
    let request = 0;
    const update = () => {
      const current = ++request;
      void load(() => fetchData('getDeviceStatus')).then((result) => {
        if (current === request) setDevices(result);
      });
    };
    update();
    window.addEventListener('pos:printer-status', update);
    return () => {
      request++;
      window.removeEventListener('pos:printer-status', update);
    };
  }, [generation]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      load(() => fetchData('getAppInfo')),
      load(() => fetchData('getDatabaseStatus')),
      load(() => fetchData('getSyncStatus')),
    ]).then(([a, d, s]) => {
      if (cancelled) return;
      setApp(a);
      setDatabase(d);
      setSync(s);
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  // The sync chip in the status bar follows the background sync (a local read; no network).
  useEffect(() => {
    const t = window.setInterval(() => {
      void load(() => fetchData('getSyncStatus')).then((s) => {
        if (s.state === 'loaded') setSync(s);
      });
    }, 15_000);
    return () => window.clearInterval(t);
  }, []);

  const refresh = useCallback(() => setGeneration((g) => g + 1), []);
  return { app, database, devices, sync, refresh };
}
