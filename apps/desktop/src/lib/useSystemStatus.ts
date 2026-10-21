import { useCallback, useEffect, useState } from 'react';
import type { AppInfo, DeviceStatus, LocalDatabaseStatus, SyncStatus } from '@pharmapro/contracts';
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

/** Reads real status from the main process. Nothing here is invented in the renderer. */
export function useSystemStatus(): SystemStatus {
  const [app, setApp] = useState<Loadable<AppInfo>>({ state: 'loading' });
  const [database, setDatabase] = useState<Loadable<LocalDatabaseStatus>>({ state: 'loading' });
  const [devices, setDevices] = useState<Loadable<DeviceStatus>>({ state: 'loading' });
  const [sync, setSync] = useState<Loadable<SyncStatus>>({ state: 'loading' });
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      load(() => fetchData('getAppInfo')),
      load(() => fetchData('getDatabaseStatus')),
      load(() => fetchData('getDeviceStatus')),
      load(() => fetchData('getSyncStatus')),
    ]).then(([a, d, dv, s]) => {
      if (cancelled) return;
      setApp(a);
      setDatabase(d);
      setDevices(dv);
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
