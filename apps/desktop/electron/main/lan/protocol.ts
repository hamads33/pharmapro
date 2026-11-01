import { createHmac, randomInt, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Wire protocol between LAN counters and the branch engine (M6B, Option A).
 *
 *   TLS 1.3, both sides present a self-signed certificate; each PINS the other's SHA-256
 *   fingerprint (stored at pairing). Nothing trusts the local network.
 *
 *   POST /v1/pair  { proof }                        unpaired client certificate allowed
 *   POST /v1/call  { method, requestId, session, input }   paired, active counters only
 *
 * Pairing: the main counter shows a one-time code (10 Crockford base32 characters ≈ 50 bits,
 * valid 10 minutes, at most 5 wrong attempts). Both sides derive K = scrypt(code, salt bound to
 * the main PC's certificate). The client proves knowledge of the code with
 * HMAC(K, "client|<client fp>|<server fp>") and the server answers with
 * HMAC(K, "server|<client fp>|<server fp>"). A machine in the middle sees different certificates
 * on each side, so neither proof verifies, and the code itself never crosses the network.
 */
export const PROTOCOL_VERSION = 1;
export const DEFAULT_LAN_PORT = 47820;
export const PAIRING_TTL_MS = 10 * 60_000;
export const PAIRING_MAX_ATTEMPTS = 5;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newPairingCode(): string {
  let s = '';
  for (let i = 0; i < 10; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

/** Crockford-normalised (I→1, L→1, O→0, U→V), no separators. */
export function normalizePairingCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/U/g, 'V');
}

export function pairingKey(code: string, serverFingerprint: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(
      normalizePairingCode(code),
      `pharmapro-lan-pair-v1|${serverFingerprint}`,
      32,
      { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}

export function pairingProof(
  key: Buffer,
  who: 'client' | 'server',
  clientFp: string,
  serverFp: string,
): string {
  return createHmac('sha256', key).update(`${who}|${clientFp}|${serverFp}`).digest('hex');
}

export function sameProof(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === 32 && y.length === 32 && timingSafeEqual(x, y);
}

export interface CallRequest {
  method: string;
  requestId: string;
  session: string | null;
  input: unknown;
}
export type CallResponse =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string; fieldErrors?: Record<string, string> } };
