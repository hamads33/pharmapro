import { useCallback, useEffect, useState } from 'react';
import { ApiHealth } from '@pharmapro/contracts';

export const API_BASE_URL =
  (import.meta.env['VITE_API_BASE_URL'] as string | undefined) ?? 'http://localhost:4000';

export type ApiConnection =
  | { state: 'checking' }
  | { state: 'unreachable'; checkedAt: Date }
  | { state: 'invalid'; checkedAt: Date }
  | { state: 'reachable'; health: ApiHealth; checkedAt: Date };

/** Polls the real API health endpoint. 503 bodies are still read: they describe what is down. */
export function useApiHealth(intervalMs = 30_000): {
  connection: ApiConnection;
  refresh: () => void;
} {
  const [connection, setConnection] = useState<ApiConnection>({ state: 'checking' });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    fetch(`${API_BASE_URL}/health`, { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => {
        const parsed = ApiHealth.safeParse(await res.json());
        if (cancelled) return;
        setConnection(
          parsed.success
            ? { state: 'reachable', health: parsed.data, checkedAt: new Date() }
            : { state: 'invalid', checkedAt: new Date() },
        );
      })
      .catch(() => {
        // Network error or 5 s timeout: the API could not be reached.
        if (!cancelled) setConnection({ state: 'unreachable', checkedAt: new Date() });
      })
      .finally(() => window.clearTimeout(timeout));
    const id = window.setTimeout(() => setTick((t) => t + 1), intervalMs);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [tick, intervalMs]);

  const refresh = useCallback(() => {
    setConnection({ state: 'checking' });
    setTick((t) => t + 1);
  }, []);
  return { connection, refresh };
}
