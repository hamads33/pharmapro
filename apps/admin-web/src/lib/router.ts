import { useCallback, useEffect, useState } from 'react';

/** Minimal hash router: "#/sales?from=…&to=…" → { path: '/sales', params }. Deep links survive reloads. */
export interface Route {
  path: string;
  params: URLSearchParams;
}
function read(): Route {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path: path || '/', params: new URLSearchParams(qs ?? '') };
}
export function href(path: string, params?: Record<string, string | number | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {}))
    if (v !== undefined && v !== '') q.set(k, String(v));
  const qs = q.toString();
  return `#${path}${qs ? `?${qs}` : ''}`;
}
export function navigate(
  path: string,
  params?: Record<string, string | number | undefined>,
  replace = false,
) {
  const next = href(path, params);
  if (replace) window.history.replaceState(null, '', next);
  else window.history.pushState(null, '', next);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
export function useRoute(): Route {
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('popstate', on);
    };
  }, []);
  return route;
}
/** Read/write one page's query parameters (filters live in the URL). */
export function useParams<T extends Record<string, string>>(
  defaults: T,
): [T, (patch: Partial<T>) => void] {
  const route = useRoute();
  const values = { ...defaults } as T;
  for (const k of Object.keys(defaults)) {
    const v = route.params.get(k);
    if (v !== null) (values as Record<string, string>)[k] = v;
  }
  const set = useCallback(
    (patch: Partial<T>) => {
      const cur = read();
      const next: Record<string, string> = {};
      cur.params.forEach((v, k) => (next[k] = v));
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '' || v === defaults[k]) delete next[k];
        else next[k] = v as string;
      }
      navigate(cur.path, next, true);
    },
    // defaults are literal objects per page; their values do not change
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return [values, set];
}
