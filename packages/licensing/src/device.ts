import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';
import { b64u, base32, fromB64u } from './encoding';
import { publicKeyFromRaw, rawPublicKey } from './sign';

/**
 * Installation identity (M5). Each installation has its own Ed25519 key pair; the device id is
 * derived from the public key. The private key is stored protected by the operating system on
 * the desktop (DPAPI on Windows) and never leaves the computer. Entitlements are bound to the
 * public key, and online operations require a signature by the private key (proof of possession).
 */
export interface DeviceKeyPair {
  deviceId: string;
  publicKey: string; // raw 32 bytes, base64url
  privateKeyPem: string;
}

export function deviceIdFor(publicKeyB64: string): string {
  const raw = fromB64u(publicKeyB64);
  if (!raw || raw.length !== 32) throw new Error('invalid device public key');
  return `dev_${base32(createHash('sha256').update(raw).digest()).slice(0, 26)}`;
}

export function generateDeviceKeyPair(): DeviceKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = b64u(rawPublicKey(publicKey));
  return {
    deviceId: deviceIdFor(pub),
    publicKey: pub,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  };
}

/** Public key (raw, base64url) of a stored private key: proves the pair belongs together. */
export function publicKeyOf(privateKeyPem: string): string {
  return b64u(rawPublicKey(createPublicKey(createPrivateKey(privateKeyPem))));
}

/** Domain-separated proof-of-possession signature. */
export function deviceSign(privateKeyPem: string, purpose: string, message: string): string {
  return b64u(
    sign(
      null,
      Buffer.from(`pharmapro:${purpose}:${message}`, 'utf8'),
      createPrivateKey(privateKeyPem),
    ),
  );
}

export function deviceVerify(
  publicKeyB64: string,
  purpose: string,
  message: string,
  sigB64: string,
): boolean {
  const raw = fromB64u(publicKeyB64);
  const sig = fromB64u(sigB64);
  if (!raw || raw.length !== 32 || !sig || sig.length !== 64) return false;
  try {
    return verify(
      null,
      Buffer.from(`pharmapro:${purpose}:${message}`, 'utf8'),
      publicKeyFromRaw(raw),
      sig,
    );
  } catch {
    return false;
  }
}

export const randomId = (prefix: string, bytes = 16) => `${prefix}_${b64u(randomBytes(bytes))}`;
