import type { EntitlementPayload } from './format';

/**
 * Licence states shown to the pharmacy and used for the (configurable) checkout gate.
 * Licensing never touches business data: in EVERY state the records, backups, exports,
 * recovery and cloud sync of existing data keep working. Only starting new commercial work
 * (new sales, new purchases) is affected, and only in the blocking states.
 */
export type LicenseState =
  | 'activation_required'
  | 'activated'
  | 'renewal_due'
  | 'grace'
  | 'emergency_continuity'
  | 'expired'
  | 'suspended'
  | 'revoked';

export const BLOCKING_STATES: readonly LicenseState[] = [
  'activation_required',
  'expired',
  'suspended',
  'revoked',
];

export type ActivationRequiredReason =
  'no_license' | 'device_mismatch' | 'transferred' | 'not_yet_valid' | 'untrusted_or_damaged';

export interface LicenseEvaluation {
  state: LicenseState;
  reason: ActivationRequiredReason | null;
  /** New sales/purchases allowed in this state. */
  commercialUse: boolean;
  /** Whole days until the next boundary (expiry, end of grace, end of emergency), if any. */
  daysLeft: number | null;
  expiresAt: string | null;
  graceEndsAt: string | null;
  emergencyEndsAt: string | null;
}

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

export function evaluateLicense(
  payload: EntitlementPayload | null,
  ctx: { deviceId: string; now: Date; damaged?: boolean },
): LicenseEvaluation {
  const base = { daysLeft: null, expiresAt: null, graceEndsAt: null, emergencyEndsAt: null };
  const required = (reason: ActivationRequiredReason): LicenseEvaluation => ({
    state: 'activation_required',
    reason,
    commercialUse: false,
    ...base,
  });
  if (!payload) return required(ctx.damaged ? 'untrusted_or_damaged' : 'no_license');
  if (payload.deviceId !== ctx.deviceId) return required('device_mismatch');
  if (payload.status === 'released') return required('transferred');
  const now = ctx.now.getTime();
  const expiry = payload.expiresAt ? Date.parse(payload.expiresAt) : null;
  const graceEnd = expiry === null ? null : expiry + payload.policy.graceDays * DAY;
  const emergencyEnd = graceEnd === null ? null : graceEnd + payload.policy.emergencyDays * DAY;
  const dates = {
    expiresAt: payload.expiresAt,
    graceEndsAt: graceEnd === null ? null : iso(graceEnd),
    emergencyEndsAt:
      emergencyEnd === null || payload.policy.emergencyDays === 0 ? null : iso(emergencyEnd),
  };
  const until = (t: number) => Math.max(0, Math.ceil((t - now) / DAY));
  const make = (state: LicenseState, boundary: number | null): LicenseEvaluation => ({
    state,
    reason: null,
    commercialUse: !BLOCKING_STATES.includes(state),
    daysLeft: boundary === null ? null : until(boundary),
    ...dates,
  });
  if (payload.status === 'revoked') return make('revoked', null);
  if (payload.status === 'suspended') return make('suspended', null);
  if (now < Date.parse(payload.validFrom) - DAY) return required('not_yet_valid');
  if (expiry === null) return make('activated', null);
  if (now < expiry - payload.policy.renewalWarningDays * DAY) return make('activated', expiry);
  if (now < expiry) return make('renewal_due', expiry);
  if (now < graceEnd!) return make('grace', graceEnd);
  if (now < emergencyEnd!) return make('emergency_continuity', emergencyEnd);
  return make('expired', null);
}
