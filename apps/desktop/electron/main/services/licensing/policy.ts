/**
 * Licensing release policy (M5). These are BUILD-TIME constants on purpose: an installed
 * (packaged) app reads nothing from the environment that could switch licensing off.
 *
 * LICENSE_ENFORCEMENT stays 'advisory' until the owner has approved the commercial policy and
 * activation, renewal, recovery and emergency continuity have been verified on Windows
 * (docs/M5_RELEASE_REVIEW.md). In 'advisory' the licence is shown and can be activated, but
 * ordinary commercial licensing does not block. Explicit signed installation restrictions
 * are enforced separately in desktop 0.1.1+. Changing the general policy to 'enforce' is a new release.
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

/**
 * Support contact shown on the activation screen and in Settings › Licence. Configured per build
 * by the vendor (DECISIONS Q-79): fill in the fields below. While any field is empty the app says
 * the contact is not configured and the release readiness check stays incomplete.
 */
export const SUPPORT_CONTACT: Readonly<{ phone: string; email: string; hours: string }> = {
  phone: '',
  email: '',
  hours: '',
};

/** An already-open shift may finish this long after the licence stopped allowing new work. */
export const SHIFT_CONTINUITY_MS = 12 * 3600_000;

/** Background check for signed status/restriction changes. Checkout never waits for the network. */
export const REFRESH_INTERVAL_MS = 5 * 60_000;
