import { createHash, randomBytes, webcrypto, X509Certificate } from 'node:crypto';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

/**
 * LAN identity (M6B): a self-signed ECDSA P-256 certificate for TLS 1.3. There is no CA and no
 * trust in the local network: each side PINS the other's certificate by its SHA-256 fingerprint,
 * learned during pairing (lan/pairing.ts). The private key never leaves the PC (it is stored
 * protected by Windows DPAPI, like the cloud credential).
 */
export interface LanIdentity {
  keyPem: string;
  certPem: string;
  fingerprint: string;
}

const pem = (label: string, der: ArrayBuffer) =>
  `-----BEGIN ${label}-----\n${Buffer.from(der)
    .toString('base64')
    .replace(/(.{64})/g, '$1\n')
    .trimEnd()}\n-----END ${label}-----\n`;

/** SHA-256 of the DER certificate, lower-case hex (64 characters). */
export function fingerprintOf(certPemOrDer: string | Buffer): string {
  const der =
    typeof certPemOrDer === 'string' ? new X509Certificate(certPemOrDer).raw : certPemOrDer;
  return createHash('sha256').update(der).digest('hex');
}

export async function generateLanIdentity(commonName: string): Promise<LanIdentity> {
  const crypto = new pkijs.CryptoEngine({
    name: 'node',
    crypto: webcrypto as never,
  });
  const keys = (await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as webcrypto.CryptoKeyPair;
  const cert = new pkijs.Certificate();
  cert.version = 2;
  cert.serialNumber = new asn1js.Integer({ valueHex: randomBytes(16).fill(0x01, 0, 1) });
  const name = [
    new pkijs.AttributeTypeAndValue({
      type: '2.5.4.3',
      value: new asn1js.Utf8String({ value: commonName.slice(0, 64) }),
    }),
  ];
  cert.issuer.typesAndValues = name;
  cert.subject.typesAndValues = name;
  const now = new Date();
  cert.notBefore.value = new Date(now.getTime() - 86_400_000);
  // Long-lived on purpose: it is pinned, not validated against a date; rotation = re-pairing.
  cert.notAfter.value = new Date(now.getTime() + 20 * 365 * 86_400_000);
  await cert.subjectPublicKeyInfo.importKey(keys.publicKey, crypto);
  await cert.sign(keys.privateKey, 'SHA-256', crypto);
  const certDer = cert.toSchema(true).toBER(false);
  const keyDer = await webcrypto.subtle.exportKey('pkcs8', keys.privateKey);
  const certPem = pem('CERTIFICATE', certDer);
  return { keyPem: pem('PRIVATE KEY', keyDer), certPem, fingerprint: fingerprintOf(certPem) };
}
