import { z } from 'zod';

/**
 * Signed licence entitlement, format version 1.
 *
 * The vendor's licensing server signs the exact UTF-8 bytes of the JSON payload (no
 * re-serialisation on either side, so there is no canonicalisation ambiguity): the envelope
 * carries those bytes base64url-encoded. Verification checks the signature FIRST and only then
 * parses the payload. Every field the desktop relies on is inside the signed bytes.
 */
export const LICENSE_SCHEMA = 'pharmapro.license';
export const LICENSE_FORMAT_VERSION = 1;
export const PRODUCT_ID = 'pharmapro-pos';

export const LicenseType = z.enum(['trial', 'monthly', 'annual', 'lifetime']);
export type LicenseType = z.infer<typeof LicenseType>;

/**
 * Status of the licence AS SIGNED for this device. "released" means the vendor moved the
 * licence to another computer (transfer): this device must activate again.
 */
export const EntitlementStatus = z.enum(['active', 'suspended', 'revoked', 'released']);
export type EntitlementStatus = z.infer<typeof EntitlementStatus>;

const isoInstant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/);
const id = z.string().regex(/^[A-Za-z0-9_-]{4,64}$/);

export const GracePolicy = z.object({
  /** Days before expiry when "renewal due" warnings start. */
  renewalWarningDays: z.number().int().min(0).max(90),
  /** Days after expiry during which the pharmacy keeps working normally (with warnings). */
  graceDays: z.number().int().min(0).max(90),
  /** Further bounded days of "emergency continuity" after grace (0 = none). */
  emergencyDays: z.number().int().min(0).max(30),
});
export type GracePolicy = z.infer<typeof GracePolicy>;

export const EntitlementPayload = z
  .object({
    schema: z.literal(LICENSE_SCHEMA),
    version: z.literal(LICENSE_FORMAT_VERSION),
    /** Signing key id; must equal the envelope's kid. */
    kid: id,
    licenseId: id,
    customerId: id,
    /** Display only (shown in Settings › Licence); never used for decisions. */
    customerName: z.string().min(1).max(200),
    product: z.literal(PRODUCT_ID),
    type: LicenseType,
    status: EntitlementStatus,
    /** Explicit installation restriction, supported by desktop 0.1.1 and later. */
    installationRestriction: z
      .object({ reason: z.string().min(1).max(500) })
      .strict()
      .optional(),
    /** Explicit entitlement terms; enforced by the server at activation time. */
    maxDevices: z.number().int().min(1).max(1000),
    maxBranches: z.number().int().min(1).max(1000),
    /** The one installation this entitlement is bound to. */
    deviceId: z.string().regex(/^dev_[0-9A-Z]{26}$/),
    devicePublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    issuedAt: isoInstant,
    activatedAt: isoInstant,
    validFrom: isoInstant,
    /** End of the paid/trial term; null only for lifetime licences. */
    expiresAt: isoInstant.nullable(),
    policy: GracePolicy,
    /**
     * Strictly increasing per licence and device. The desktop never replaces a stored
     * entitlement with a lower sequence (restoring an old "active" file after a revocation or
     * suspension does nothing).
     */
    sequence: z.number().int().min(1),
    /** The offline activation request that produced this file, if any (anti-replay audit). */
    requestId: id.nullable(),
  })
  .strict()
  .refine((p) => (p.type === 'lifetime') === (p.expiresAt === null), {
    message: 'only lifetime licences have no expiry',
  });
export type EntitlementPayload = z.infer<typeof EntitlementPayload>;

/** What is stored on disk and sent over the wire (.pplic file). */
export const SignedLicense = z
  .object({
    format: z.literal('pharmapro-license-v1'),
    kid: id,
    payload: z.string().min(1).max(16_384),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();
export type SignedLicense = z.infer<typeof SignedLicense>;
