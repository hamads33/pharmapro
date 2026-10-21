import { createHash, randomBytes } from 'node:crypto';
import { base32, CROCKFORD_ALPHABET } from './encoding';

/**
 * Licence keys: "PPRO-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" — 24 random Crockford base32 characters
 * (120 bits) plus one check character, so typing mistakes are caught on the desktop before
 * anything is sent. The server stores only a SHA-256 hash of the normalised key.
 */
const PREFIX = 'PPRO';

function checkChar(body: string): string {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += (i + 1) * CROCKFORD_ALPHABET.indexOf(body[i]!);
  return CROCKFORD_ALPHABET[sum % 32]!;
}

export function generateLicenseKey(): string {
  const body = base32(randomBytes(15)).slice(0, 24);
  const full = body + checkChar(body);
  return `${PREFIX}-${full.match(/.{5}/g)!.join('-')}`;
}

/**
 * Normalises what a person typed (case, spaces, dashes, O→0, I/L→1) and checks the check
 * character. Returns null when it cannot be a licence key.
 */
export function normalizeLicenseKey(input: string): string | null {
  let s = input.toUpperCase().replace(/[\s-]/g, '');
  if (s.startsWith(PREFIX)) s = s.slice(PREFIX.length);
  s = s.replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{25}$/.test(s)) return null;
  if (checkChar(s.slice(0, 24)) !== s[24]) return null;
  return `${PREFIX}-${s.match(/.{5}/g)!.join('-')}`;
}

/** What the server stores and looks up (never the key itself). */
export function hashLicenseKey(normalized: string): string {
  return createHash('sha256').update(`pharmapro-license-key:${normalized}`).digest('hex');
}

/** Last 5 characters, for support conversations and the vendor portal ("…-K7Q2M"). */
export const licenseKeyHint = (normalized: string) => normalized.slice(-5);
