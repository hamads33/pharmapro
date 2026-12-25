import type { UpdateService } from './update-service';

/** Discover published releases without holding a connection or restarting an active till. */
export function monitorReleases(
  service: Pick<UpdateService, 'mode' | 'check' | 'current'>,
  notify: (version: string) => void,
) {
  if (service.mode !== 'production') return () => {};
  let stopped = false;
  let announced = '';
  const poll = async () => {
    try {
      // A staged installer is confirmed against the live feed at install time.
      if (['downloading', 'ready'].includes(service.current().state)) return;
      const status = await service.check();
      if (stopped || status.state !== 'available') return;
      if (announced !== status.manifest.releaseId) {
        notify(status.manifest.version);
        announced = status.manifest.releaseId;
      }
    } catch {
      // A foreground operation can own the updater. Retry at the next interval.
    } finally {
      if (!stopped) timer = setTimeout(poll, 15 * 60_000);
    }
  };
  let timer = setTimeout(poll, 15_000 + Math.floor(Math.random() * 30_000));
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
