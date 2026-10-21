import { createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { b64u, fromB64u } from './encoding';
import { EntitlementPayload, SignedLicense } from './format';

/**
 * Trusted verification keys: kid -> raw 32-byte Ed25519 public key (base64url). A licence signed
 * by any other key is rejected; adding a key is a deliberate code change (key rotation keeps the
 * old kid trusted until its licences have been re-issued, then removes it).
 */
export type TrustedKeys = Readonly<Record<string, string>>;

export type VerifyFailure =
  'malformed' | 'untrusted_key' | 'bad_signature' | 'invalid_payload' | 'kid_mismatch';

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function publicKeyFromRaw(raw: Buffer): KeyObject {
  return createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
}

export function rawPublicKey(key: KeyObject): Buffer {
  const der = key.export({ format: 'der', type: 'spki' });
  return Buffer.from(der.subarray(der.length - 32));
}

/** Signs a payload. Used only by the vendor's licensing server (never shipped in the desktop). */
export function signLicense(
  payload: EntitlementPayload,
  key: { kid: string; privateKeyPem: string },
): SignedLicense {
  const checked = EntitlementPayload.parse(payload);
  if (checked.kid !== key.kid) throw new Error('payload kid differs from the signing key');
  const bytes = Buffer.from(JSON.stringify(checked), 'utf8');
  const signature = edSign(null, bytes, createPrivateKey(key.privateKeyPem));
  return {
    format: 'pharmapro-license-v1',
    kid: key.kid,
    payload: b64u(bytes),
    signature: b64u(signature),
  };
}

/**
 * Verifies a licence file: structure, trusted key, Ed25519 signature over the exact payload
 * bytes, then the payload schema. Never throws; never trusts anything before the signature.
 */
export function verifyLicense(
  input: unknown,
  trusted: TrustedKeys,
):
  | { ok: true; payload: EntitlementPayload; license: SignedLicense }
  | { ok: false; reason: VerifyFailure } {
  const env = SignedLicense.safeParse(input);
  if (!env.success) return { ok: false, reason: 'malformed' };
  const keyB64 = Object.prototype.hasOwnProperty.call(trusted, env.data.kid)
    ? trusted[env.data.kid]
    : undefined;
  if (!keyB64) return { ok: false, reason: 'untrusted_key' };
  const raw = fromB64u(keyB64);
  const bytes = fromB64u(env.data.payload);
  const sig = fromB64u(env.data.signature);
  if (!raw || raw.length !== 32 || !bytes || !sig || sig.length !== 64)
    return { ok: false, reason: 'malformed' };
  let valid = false;
  try {
    valid = edVerify(null, bytes, publicKeyFromRaw(raw), sig);
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'bad_signature' };
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid_payload' };
  }
  const payload = EntitlementPayload.safeParse(json);
  if (!payload.success) return { ok: false, reason: 'invalid_payload' };
  if (payload.data.kid !== env.data.kid) return { ok: false, reason: 'kid_mismatch' };
  return { ok: true, payload: payload.data, license: env.data };
}
