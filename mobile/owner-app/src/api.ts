/**
 * Read-only client for the PharmaPro owner API (`/owner/v1`), the same API the owner web
 * dashboard uses. The app can only sign in, sign out and read reports: there is no endpoint
 * that changes stock, prices or money, and this client calls none.
 *
 * Session: the server sets an HttpOnly cookie. Android's networking keeps it automatically;
 * when a `set-cookie` header is visible (Node, tests) it is kept here and sent back.
 */

export interface Freshness {
  status: 'not_enrolled' | 'receiving' | 'stale' | 'revoked' | 'inconsistent';
  lastBatchAt: string | null;
  acceptedThroughSeq: number;
  initialSyncComplete: boolean;
  lastReconciliation: { checkedAt: string; matched: boolean; throughSeq: number } | null;
  detail: string;
}
export interface DataStatus {
  freshness: Freshness;
  problems: string[];
  today: string;
}
export interface SeriesPoint {
  bucket: string;
  salesCount: number;
  grossPaisa: number;
  refundedPaisa: number;
  netPaisa: number;
}
export interface Overview extends DataStatus {
  range: { from: string; to: string };
  sales: { count: number; grossPaisa: number };
  returns: {
    count: number;
    refundCount: number;
    inventoryOnlyCount: number;
    refundedPaisa: number;
  };
  netSalesPaisa: number;
  cash: { receivedPaisa: number; refundedPaisa: number; netPaisa: number };
  stock: {
    productsWithSellableStock: number;
    sellableBatches: number;
    lowStockProducts: number;
    outOfStockProducts: number;
    expiringBatches: number;
    expiredBatchesWithStock: number;
    quarantineHeldLots: number;
  };
  valuation: { sellablePaisa: number; expiredPaisa: number; disabledPaisa: number };
  daily: SeriesPoint[];
}
export interface Page<T> extends DataStatus {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface SaleRow {
  id: string;
  receiptNo: string;
  businessDate: string;
  completedAt: string;
  lineCount: number;
  totalPaisa: number;
  refundedPaisa: number;
  returnCount: number;
  cashierName: string | null;
}
export interface TopMedicine {
  productId: string;
  productName: string;
  baseUnitPlural: string;
  soldBase: number;
  revenuePaisa: number;
}
export interface ProductStock {
  productId: string;
  productName: string;
  genericName: string | null;
  baseUnitPlural: string;
  onHandBase: number;
  sellableBase: number;
  lowStockThresholdBase: number | null;
  nearestSellableExpiry: string | null;
  status: 'ok' | 'low' | 'out' | 'expired_only' | 'disabled';
}
export interface BatchRow {
  batchId: string;
  productName: string;
  baseUnitPlural: string;
  batchNo: string;
  expiryDate: string;
  daysToExpiry: number;
  onHandBase: number;
  status: 'expired' | 'expiring' | 'ok' | 'empty';
  valuePaisa: number | null;
}
export interface OwnerMe {
  account: { id: string; email: string; displayName: string };
  csrfToken: string;
  features: { cashierReports: boolean; mfaRequired: boolean };
  mfa: { enabled: boolean; recoveryCodesLeft: number };
}
export type LoginResult =
  { kind: 'signed_in'; me: OwnerMe } | { kind: 'mfa'; challenge: string; expiresAt: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Accepts "pharmapro.example.pk", "192.168.1.5:8787" or a full URL; https unless http is typed. */
export function normaliseServer(input: string): string {
  let s = input.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  if (!/^https?:\/\/[^/?#@\\\s]+$/i.test(s)) throw Error('Enter only the server address.');
  const u = new URL(s);
  if (
    u.protocol === 'http:' &&
    !/^(localhost|\[::1\]|(?:127|10)\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(
      u.hostname,
    )
  )
    throw Error('Use HTTPS for a public dashboard.');
  return `${u.protocol}//${u.host}`;
}

type Fetch = typeof fetch;

export class OwnerApi {
  private cookie: string | null = null;
  private csrf: string | null = null;

  constructor(
    readonly baseUrl: string,
    private readonly fetchImpl: Fetch = (input, init) => fetch(input, init),
    private readonly timeoutMs = 15_000,
  ) {}

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.cookie) headers['cookie'] = this.cookie;
    if (method === 'POST') {
      headers['content-type'] = 'application/json';
      headers['x-requested-with'] = 'pharmapro-dashboard';
      if (this.csrf) headers['x-csrf-token'] = this.csrf;
    }
    let res: Response;
    let text: string;
    try {
      const send = () =>
        this.fetchImpl(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
          credentials: 'include',
          redirect: 'error',
        });
      res = await send();
      // Respect owner report backpressure once within the original timeout. Never replay POSTs.
      if (
        method === 'GET' &&
        res.status === 503 &&
        res.headers.get('Retry-After') === '2' &&
        this.timeoutMs > 2000
      ) {
        await res.text();
        await new Promise<void>((resolve, reject) => {
          const signal = controller.signal;
          if (signal.aborted) {
            reject(Error('timeout'));
            return;
          }
          const delay = setTimeout(resolve, 2000);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(delay);
              reject(Error('timeout'));
            },
            { once: true },
          );
        });
        if (controller.signal.aborted) throw Error('timeout');
        res = await send();
      }
      if (res.status === 401 && method === 'GET') this.onExpired?.();
      text = await res.text();
    } catch {
      throw new ApiError(0, 'network', 'Cannot reach the server. Check the internet connection.');
    } finally {
      clearTimeout(timer);
    }
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0] ?? '';
      this.cookie = pair.endsWith('=') ? null : pair;
    }
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new ApiError(res.status, 'bad_response', 'The server sent an unexpected answer.');
    }
    if (!res.ok) {
      const e = (data ?? {}) as { error?: string; message?: string };
      throw new ApiError(
        res.status,
        e.error ?? 'error',
        e.message ?? `Request failed (${res.status}).`,
      );
    }
    return data as T;
  }

  private remember(me: OwnerMe): OwnerMe {
    this.csrf = me.csrfToken;
    return me;
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const r = await this.request<
      OwnerMe | { mfaRequired: true; challenge: string; expiresAt: string }
    >('POST', '/owner/v1/auth/login', { email, password });
    if ('mfaRequired' in r) return { kind: 'mfa', challenge: r.challenge, expiresAt: r.expiresAt };
    return { kind: 'signed_in', me: this.remember(r) };
  }

  async verifyMfa(challenge: string, code: string): Promise<OwnerMe> {
    return this.remember(
      await this.request<OwnerMe>('POST', '/owner/v1/auth/mfa/verify', {
        challenge,
        code: code.replace(/\s+/g, ''),
      }),
    );
  }

  /** The signed-in owner, or null when the session has ended. */
  async me(): Promise<OwnerMe | null> {
    try {
      return this.remember(await this.request<OwnerMe>('GET', '/owner/v1/auth/me'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  }

  async logout(): Promise<void> {
    try {
      await this.request('POST', '/owner/v1/auth/logout', {});
    } finally {
      this.cookie = null;
      this.csrf = null;
    }
  }

  onExpired?: () => void;

  read<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    if (!path || path.startsWith('/') || path.includes('..') || /[?#]/.test(path))
      throw new Error('Invalid report path');
    const query = Object.entries(params)
      .map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(String(value)))
      .join('&');
    return this.request<T>('GET', '/owner/v1/' + path + (query ? '?' + query : ''));
  }

  overview(from: string, to: string) {
    return this.request<Overview>('GET', `/owner/v1/overview?${qs({ from, to })}`);
  }
  sales(from: string, to: string, page = 1, q = '') {
    return this.request<Page<SaleRow>>(
      'GET',
      `/owner/v1/sales?${qs({ from, to, page: String(page), pageSize: '25', ...(q ? { q } : {}) })}`,
    );
  }
  topMedicines(from: string, to: string) {
    return this.request<DataStatus & { items: TopMedicine[] }>(
      'GET',
      `/owner/v1/reports/top-medicines?${qs({ from, to, limit: '8' })}`,
    );
  }
  products(filter: 'low' | 'out' | 'all' = 'low') {
    return this.request<DataStatus & { items: ProductStock[]; total?: number }>(
      'GET',
      `/owner/v1/inventory/products?${qs({ filter, pageSize: '100' })}`,
    );
  }
  batches(filter: 'expired' | 'expiring' = 'expiring') {
    return this.request<DataStatus & { items: BatchRow[] }>(
      'GET',
      `/owner/v1/inventory/batches?${qs({ filter, pageSize: '100' })}`,
    );
  }
  sync() {
    return this.request<DataStatus & { lastBatchAt: string | null; acceptedThroughSeq: number }>(
      'GET',
      '/owner/v1/sync',
    );
  }
}

const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();
