/**
 * Licensing release policy (M5). These are BUILD-TIME constants on purpose: an installed
 * (packaged) app reads nothing from the environment that could switch licensing off.
 *
 * Installed builds require a vendor-signed activation. The server URL and trusted public key are pinned here.
 */
export const LICENSE_ENFORCEMENT: 'enforce' | 'advisory' = 'enforce';

/**
 * Production licence-signing PUBLIC keys trusted by installed builds (kid -> raw Ed25519 key,
 * base64url). Empty until the vendor generates the production key on the licensing server
 * (`pnpm --filter @pharmapro/license-server license:admin keygen`, docs/M5_LICENSE_SECURITY.md).
 * Never put a private key anywhere in this repository.
 */
export const PRODUCTION_TRUSTED_KEYS: Readonly<Record<string, string>> = { pp9_private: 'aRTDSVF8l9YWnkj44GhlpXduntwPqZuXT_sv-yTrwY8' };

/** The vendor's licensing server (HTTPS). Empty until it is deployed: offline activation only. */
export const LICENSE_SERVER_URL = 'https://13.206.45.239';

/**
 * Support contact shown on the activation screen and in Settings › Licence. Configured per build
 * by the vendor (DECISIONS Q-79): fill in the fields below. While any field is empty the app says
 * the contact is not configured and the release readiness check stays incomplete.
 */
export const SUPPORT_CONTACT: Readonly<{ phone: string; email: string; hours: string }> = {
  phone: '+923255871059',
  email: 'ihammad317@gmail.com',
  hours: 'Email us or send a WhatsApp message. We’ll reply as soon as possible.',
};

/** An already-open shift may finish this long after the licence stopped allowing new work. */
export const SHIFT_CONTINUITY_MS = 12 * 3600_000;

/** Background check for signed status/restriction changes. Checkout never waits for the network. */
export const REFRESH_INTERVAL_MS = 5 * 60_000;
