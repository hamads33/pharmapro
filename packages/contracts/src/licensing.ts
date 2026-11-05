import { z } from 'zod';

/**
 * Commercial licence as seen by the desktop (M5). The authoritative data is a signed
 * entitlement verified in the main process; this is only its presentation.
 */
export const LicenseStateName = z.enum([
  'activation_required',
  'activated',
  'renewal_due',
  'grace',
  'emergency_continuity',
  'expired',
  'suspended',
  'revoked',
]);
export type LicenseStateName = z.infer<typeof LicenseStateName>;

export const LicenseStatus = z.object({
  /**
   * enforce: new sales/purchases and first-time setup need a usable licence. advisory: the
   * licence is shown and can be activated, but nothing is blocked (builds before the owner
   * approves enforcement; documented in docs/M5_LICENSING_ARCHITECTURE.md).
   */
  mode: z.enum(['enforce', 'advisory']),
  state: LicenseStateName,
  reason: z
    .enum([
      'no_license',
      'device_mismatch',
      'transferred',
      'not_yet_valid',
      'untrusted_or_damaged',
      'installation_restricted',
    ])
    .nullable(),
  commercialUse: z.boolean(),
  /** True while an already-open shift may finish although the licence stopped allowing new work. */
  shiftContinuity: z.boolean(),
  customerName: z.string().nullable(),
  licenseId: z.string().nullable(),
  type: z.enum(['trial', 'monthly', 'annual', 'lifetime']).nullable(),
  maxDevices: z.number().int().nullable(),
  expiresAt: z.string().nullable(),
  graceEndsAt: z.string().nullable(),
  emergencyEndsAt: z.string().nullable(),
  daysLeft: z.number().int().nullable(),
  /** This computer's installation id (quote it to support). */
  deviceId: z.string(),
  /** How the device key is protected: Windows (DPAPI) or the development-only store. */
  keyProtection: z.enum(['os', 'insecure_dev', 'unavailable']),
  /** The device key could not be read (database/app data copied from another computer). */
  deviceKeyReplaced: z.boolean(),
  clockRollbackDetected: z.boolean(),
  lastRefreshAt: z.string().nullable(),
  lastRefreshError: z.string().nullable(),
  onlineActivationAvailable: z.boolean(),
  trustedKeysConfigured: z.boolean(),
  support: z.object({
    phone: z.string(),
    email: z.string(),
    hours: z.string(),
    /** All three fields were filled in for this build (DECISIONS Q-79). */
    configured: z.boolean(),
  }),
});
export type LicenseStatus = z.infer<typeof LicenseStatus>;

const Label = z.string().trim().max(60, 'At most 60 characters').default('');

export const ActivateLicenseInput = z.object({
  licenseKey: z.string().trim().min(1, 'Enter the licence key').max(60),
  label: Label,
});
export const CreateActivationRequestInput = z.object({
  /** Optional: the key the customer has; the vendor can also choose the licence. */
  licenseKey: z.string().trim().max(60).default(''),
  label: Label,
  /** Also offer to save the request as a file (main-process save dialog). */
  save: z.boolean().default(false),
});
export const ActivationRequestResult = z.object({
  text: z.string(),
  savedTo: z.string().nullable(),
});
export const ImportLicenseInput = z.object({
  /** Pasted file contents; empty: choose a .pplic file with the open dialog. */
  content: z.string().max(32_768).default(''),
});
export const RequestTransferInput = z.object({
  licenseKey: z.string().trim().min(1, 'Enter the licence key').max(60),
  reason: z.string().trim().min(3, 'Say briefly why (e.g. old computer broken)').max(500),
  label: Label,
});
export const TransferRequestResult = z.object({ transferId: z.string(), status: z.string() });
