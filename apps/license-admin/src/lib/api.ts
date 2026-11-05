/**
 * Client for the vendor licensing API (`/vendor/v1`). Separate server, cookie and CSRF token
 * from the pharmacy owner dashboard. Build with VITE_LICENSE_API_URL=https://licensing.example.
 */
export const LICENSE_API_URL =
  (import.meta.env['VITE_LICENSE_API_URL'] as string | undefined) ?? 'http://localhost:4100';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let csrf = '';
export const setCsrf = (t: string) => {
  csrf = t;
};
let onSignedOut: () => void = () => undefined;
export const onUnauthenticated = (fn: () => void) => {
  onSignedOut = fn;
};

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${LICENSE_API_URL}${path}`, {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers:
        method === 'POST'
          ? {
              'content-type': 'application/json',
              'x-requested-with': 'pharmapro-license-admin',
              ...(csrf ? { 'x-csrf-token': csrf } : {}),
            }
          : {},
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'offline', 'The licensing server cannot be reached.');
  }
  const data = (await res.json().catch(() => null)) as
    (T & { error?: string; message?: string }) | null;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/vendor/v1/auth/')) onSignedOut();
    throw new ApiError(
      res.status,
      data?.error ?? 'error',
      data?.message ?? `Request failed (${res.status}).`,
    );
  }
  return data as T;
}

export const get = <T>(path: string, params: Record<string, string | number | undefined> = {}) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  return request<T>('GET', `${path}${q.size ? `?${q}` : ''}`);
};
export const post = <T>(path: string, body: unknown = {}) => request<T>('POST', path, body);

// --- shapes returned by the server ------------------------------------------------------------
export type Role =
  'super_admin' | 'operations_admin' | 'support_engineer' | 'license_manager' | 'auditor';
export type Permission =
  | 'platform.read'
  | 'audit.read'
  | 'notes.write'
  | 'customers.manage'
  | 'customers.lifecycle'
  | 'licenses.manage'
  | 'devices.manage'
  | 'deployments.manage'
  | 'releases.manage'
  | 'releases.publish_stable'
  | 'staff.manage';
export interface Me {
  support?: SupportContext | null;
  admin: Admin;
  scope: 'full' | 'mfa_setup';
  csrfToken: string;
  roleLabel: string;
  permissions: Permission[];
}
export interface Admin {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}
export interface Customer {
  id: string;
  businessName: string;
  contactName: string;
  phone: string;
  email: string;
  city: string;
  address: string;
  status: 'active' | 'suspended' | 'archived';
  statusReason: string | null;
  supportRepId: string | null;
  onboardingStatus: 'not_started' | 'installing' | 'training' | 'live';
  renewalStatus: 'none' | 'due_soon' | 'contacted' | 'renewed' | 'lapsed';
  createdAt: string;
  updatedAt: string;
  licenseCount?: number;
  nextExpiry?: string | null;
  activeDevices?: number;
}
export interface Installation {
  restricted: boolean;
  restrictionReason: string | null;
  restrictionChangedAt: string | null;
  id: string;
  deviceId: string;
  label: string;
  appVersion: string;
  status: 'active' | 'released';
  activatedAt: string;
  releasedAt: string | null;
  releaseReason: string | null;
  lastSeenAt: string;
}
export interface SupportContext {
  kind: 'staff' | 'owner';
  targetId: string;
  targetName: string;
  operatorName: string;
  until: string;
  reason: string;
  customerId?: string;
}
export interface Transfer {
  id: string;
  licenseId: string;
  toDeviceId: string | null;
  fromInstallationId: string | null;
  requestedVia: string;
  status: 'requested' | 'approved' | 'rejected';
  reason: string;
  identityCheck: string | null;
  requestedAt: string;
  decidedAt: string | null;
  customerId?: string;
  customerName?: string;
}
export interface License {
  id: string;
  customerId: string;
  keyHint: string;
  type: 'trial' | 'monthly' | 'annual' | 'lifetime';
  status: 'active' | 'suspended' | 'revoked';
  maxDevices: number;
  maxBranches: number;
  validFrom: string;
  expiresAt: string | null;
  policy: { renewalWarningDays: number; graceDays: number; emergencyDays: number };
  activeDevices: number;
  createdAt: string;
  installations: Installation[];
  changes: Array<{
    change: string;
    fromStatus: string | null;
    toStatus: string;
    fromExpiry: string | null;
    toExpiry: string | null;
    reason: string;
    by: string;
    at: string;
  }>;
  transfers: Transfer[];
}
export interface AuditEvent {
  id: number;
  at: string;
  actor: string;
  by: string;
  action: string;
  customerId: string | null;
  licenseId: string | null;
  deviceId: string | null;
  details: Record<string, unknown>;
}

export const fmt = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Karachi',
      })
    : '—';
export const fmtDate = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Karachi' })
    : '—';

/** Saves a signed licence as a .pplic file for the customer. */
export function downloadLicense(license: unknown, name: string) {
  const blob = new Blob([JSON.stringify(license, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.pplic`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
