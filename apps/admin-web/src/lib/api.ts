export const API_BASE_URL =
  (import.meta.env['VITE_API_BASE_URL'] as string | undefined) ?? 'http://localhost:4000';

/** Error from the owner API (plain-language message from the server). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
  }
}

let csrfToken = '';
export const setCsrfToken = (t: string) => {
  csrfToken = t;
};

/** Called when any request finds the session gone (shows the sign-in page). */
let onUnauthenticated: () => void = () => undefined;
export const setUnauthenticatedHandler = (fn: () => void) => {
  onUnauthenticated = fn;
};

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers:
        method === 'POST'
          ? {
              'content-type': 'application/json',
              'x-requested-with': 'pharmapro-dashboard',
              ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}),
            }
          : {},
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(
      0,
      'offline',
      'The PharmaPro cloud cannot be reached. Check your internet connection.',
    );
  }
  const data = (await res.json().catch(() => null)) as
    (T & { error?: string; message?: string; fieldErrors?: Record<string, string> }) | null;
  if (!res.ok) {
    if (res.status === 401 && path !== '/owner/v1/auth/login') onUnauthenticated();
    throw new ApiError(
      res.status,
      data?.error ?? 'error',
      data?.message ?? `Request failed (${res.status}).`,
      data?.fieldErrors ?? {},
    );
  }
  return data as T;
}

export const apiGet = <T>(path: string, params?: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {}))
    if (v !== undefined && v !== '') q.set(k, String(v));
  const qs = q.toString();
  return request<T>('GET', `${path}${qs ? `?${qs}` : ''}`);
};
export const apiPost = <T>(path: string, body: unknown) => request<T>('POST', path, body);
