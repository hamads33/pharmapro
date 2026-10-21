/**
 * Licensing release policy (M5). These are BUILD-TIME constants on purpose: an installed
 * (packaged) app reads nothing from the environment that could switch licensing off.
 *
 * LICENSE_ENFORCEMENT stays 'advisory' until the owner has approved the commercial policy and
 * activation, renewal, recovery and emergency continuity have been verified on Windows
 * (docs/M5_RELEASE_REVIEW.md). In 'advisory' the licence is shown and can be activated, but
 * nothing is blocked. Changing it to 'enforce' is a reviewed code change and a new release.
 */
export const LICENSE_ENFORCEMENT: 'enforce' | 'advisory' = 'advisory';

/**
 * Production licence-signing PUBLIC keys trusted by installed builds (kid -> raw Ed25519 key,
 * base64url). Empty until the vendor generates the production key on the licensing server
 * (`pnpm --filter @pharmapro/license-server license:admin keygen`, docs/M5_LICENSE_SECURITY.md).
 * Never put a private key anywhere in this repository.
 */
export const PRODUCTION_TRUSTED_KEYS: Readonly<Record<string, string>> = {};

/** The vendor's licensing server (HTTPS). Empty until it is deployed: offline activation only. */
export const LICENSE_SERVER_URL = '';

/** Shown on the activation screen; the owner supplies the real contact (DECISIONS Q-79). */
export const SUPPORT_CONTACT = {
  phone: 'Not configured yet',
  email: 'Not configured yet',
  hours: 'Not configured yet',
};

/** An already-open shift may finish this long after the licence stopped allowing new work. */
export const SHIFT_CONTINUITY_MS = 12 * 3600_000;

/** Background status refresh with the licensing server (never blocks anything). */
export const REFRESH_INTERVAL_MS = 24 * 3600_000;
