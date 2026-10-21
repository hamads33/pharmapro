import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, apiGet } from './api';

export type Query<T> = {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
};

/** GET with stale-while-loading (previous data stays visible) and stale-answer protection. */
export function useQuery<T>(
  path: string | null,
  params?: Record<string, string | number | undefined>,
): Query<T> {
  const key = path ? `${path}?${JSON.stringify(params ?? {})}` : null;
  const [state, setState] = useState<{
    key: string | null;
    data: T | null;
    error: ApiError | null;
  }>({ key: null, data: null, error: null });
  const [tick, setTick] = useState(0);
  const latest = useRef<string | null>(null);
  useEffect(() => {
    if (!path || !key) return;
    const k = `${key}#${tick}`;
    latest.current = k;
    apiGet<T>(path, params).then(
      (data) => latest.current === k && setState({ key, data, error: null }),
      (error: unknown) =>
        latest.current === k &&
        setState((s) => ({
          key,
          data: s.data,
          error:
            error instanceof ApiError ? error : new ApiError(0, 'error', 'Something went wrong.'),
        })),
    );
    // `key` encodes path and params by value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return {
    data: state.data,
    error: state.key === key ? state.error : null,
    loading: state.key !== key,
    reload,
  };
}
