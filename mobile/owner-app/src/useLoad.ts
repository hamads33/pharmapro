import { useCallback, useEffect, useRef, useState } from 'react';

/** Loads data, keeps the last good value while refreshing, and ignores late answers. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const seq = useRef(0);
  const run = useCallback(async () => {
    const id = ++seq.current;
    setBusy(true);
    setError(null);
    try {
      const v = await load();
      if (id === seq.current) setData(v);
    } catch (e) {
      if (id === seq.current) setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      if (id === seq.current) setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void run();
    return () => {
      seq.current++;
    };
  }, [run]);
  return { data, error, busy, reload: run };
}
