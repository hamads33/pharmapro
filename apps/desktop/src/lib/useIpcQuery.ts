import { useCallback, useEffect, useRef, useState } from 'react';
import type { IpcError, IpcInput, IpcMethod, IpcResponse, IpcResult } from '@pharmapro/contracts';
import { call } from './bridge';

export type QueryState<T> =
  | { status: 'loading'; data: T | null }
  | { status: 'ready'; data: T }
  | { status: 'error'; data: T | null; error: IpcError };

/**
 * Loads a read method and reloads when `input` changes (compared by JSON). Keeps the previous
 * data while reloading so tables do not flash empty (UX-14). Loading is derived from whether the
 * latest request has answered, so no state is set synchronously in the effect.
 */
export function useIpcQuery<M extends IpcMethod>(
  method: M,
  input: IpcInput<M>,
  options: { debounceMs?: number } = {},
) {
  const [tick, setTick] = useState(0);
  const requestKey = `${method}|${JSON.stringify(input ?? null)}|${tick}`;
  const [answer, setAnswer] = useState<{
    key: string | null;
    data: IpcResult<M> | null;
    error: IpcError | null;
  }>({ key: null, data: null, error: null });
  const latest = useRef<string | null>(null);

  useEffect(() => {
    const key = requestKey;
    latest.current = key;
    const timer = window.setTimeout(() => {
      const invoke = call as (m: IpcMethod, ...a: unknown[]) => Promise<IpcResponse<IpcResult<M>>>;
      void invoke(method, ...(input === undefined ? [] : [input])).then((r) => {
        if (key !== latest.current) return; // a newer request superseded this one
        setAnswer((prev) =>
          r.ok ? { key, data: r.data, error: null } : { key, data: prev.data, error: r.error },
        );
      });
    }, options.debounceMs ?? 0);
    return () => window.clearTimeout(timer);
    // `requestKey` already encodes `input` by value; listing the object would refetch every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, requestKey, options.debounceMs]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const state: QueryState<IpcResult<M>> =
    answer.key !== requestKey
      ? { status: 'loading', data: answer.data }
      : answer.error
        ? { status: 'error', data: answer.data, error: answer.error }
        : { status: 'ready', data: answer.data as IpcResult<M> };
  return { ...state, reload };
}
