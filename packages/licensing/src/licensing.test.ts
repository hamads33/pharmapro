import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  b64u,
  createActivationRequest,
  decodeRequestText,
  deviceIdFor,
  deviceSign,
  deviceVerify,
  encodeRequestText,
  evaluateLicense,
  fromB64u,
  generateDeviceKeyPair,
  generateLicenseKey,
  hashLicenseKey,
  normalizeLicenseKey,
  publicKeyOf,
  rawPublicKey,
  signLicense,
  trustedNow,
  verifyActivationRequest,
  verifyLicense,
} from './index';
import type { EntitlementPayload, SignedLicense } from './index';

function signingKey(kid: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    kid,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: b64u(rawPublicKey(publicKey)),
  };
}
const K1 = signingKey('k2026a');
const K2 = signingKey('k2027a');
const device = generateDeviceKeyPair();

function payload(over: Partial<EntitlementPayload> = {}): EntitlementPayload {
  return {
    schema: 'pharmapro.license',
    version: 1,
    kid: K1.kid,
    licenseId: 'lic_0001',
    customerId: 'cus_0001',
    customerName: 'Shifa Pharmacy',
    product: 'pharmapro-pos',
    type: 'annual',
    status: 'active',
    maxDevices: 1,
    maxBranches: 1,
    deviceId: device.deviceId,
    devicePublicKey: device.publicKey,
    issuedAt: '2026-10-21T05:00:00.000Z',
    activatedAt: '2026-10-21T05:00:00.000Z',
    validFrom: '2026-10-21T05:00:00.000Z',
    expiresAt: '2027-10-21T05:00:00.000Z',
    policy: { renewalWarningDays: 30, graceDays: 30, emergencyDays: 7 },
    sequence: 1,
    requestId: null,
    ...over,
  };
}
const trusted = { [K1.kid]: K1.publicKey };

describe('signed licence verification', () => {
  it('accepts a licence signed by a trusted key', () => {
    const lic = signLicense(payload(), K1);
    const r = verifyLicense(JSON.parse(JSON.stringify(lic)), trusted);
    expect(r.ok && r.payload.licenseId).toBe('lic_0001');
  });

  it('rejects a licence signed by a key that is not trusted, even with a known kid', () => {
    const forged = signLicense(payload(), { kid: K1.kid, privateKeyPem: K2.privateKeyPem });
    expect(verifyLicense(forged, trusted)).toEqual({ ok: false, reason: 'bad_signature' });
    const otherKid = signLicense(payload({ kid: K2.kid }), K2);
    expect(verifyLicense(otherKid, trusted)).toEqual({ ok: false, reason: 'untrusted_key' });
  });

  it('rejects edits to the payload: expiry, licence id, device, status, type', () => {
    const lic = signLicense(payload(), K1);
    const edit = (f: (p: Record<string, unknown>) => void): SignedLicense => {
      const p = JSON.parse(fromB64u(lic.payload)!.toString('utf8'));
      f(p);
      return { ...lic, payload: b64u(Buffer.from(JSON.stringify(p))) };
    };
    for (const tampered of [
      edit((p) => (p.expiresAt = '2099-01-01T00:00:00.000Z')),
      edit((p) => (p.licenseId = 'lic_9999')),
      edit((p) => (p.deviceId = generateDeviceKeyPair().deviceId)),
      edit((p) => (p.type = 'lifetime')),
      edit((p) => (p.maxDevices = 50)),
    ])
      expect(verifyLicense(tampered, trusted)).toEqual({ ok: false, reason: 'bad_signature' });
    // Turning a signed suspension back into "active" is detected too.
    const suspended = signLicense(payload({ status: 'suspended', sequence: 2 }), K1);
    const p = JSON.parse(fromB64u(suspended.payload)!.toString('utf8'));
    p.status = 'active';
    expect(
      verifyLicense({ ...suspended, payload: b64u(Buffer.from(JSON.stringify(p))) }, trusted),
    ).toEqual({ ok: false, reason: 'bad_signature' });
    // Whitespace-only change is also a different message.
    const spaced = { ...lic, payload: b64u(Buffer.from(fromB64u(lic.payload)!.toString() + ' ')) };
    expect(verifyLicense(spaced, trusted)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('rejects malformed files and incompatible formats without throwing', () => {
    const lic = signLicense(payload(), K1);
    for (const bad of [
      null,
      'text',
      {},
      { ...lic, format: 'pharmapro-license-v2' },
      { ...lic, signature: 'x' },
      { ...lic, payload: '!!!' },
      { ...lic, extra: 1 },
    ])
      expect(verifyLicense(bad, trusted).ok).toBe(false);
  });

  it('a signed payload with an unknown schema version or invalid fields is refused after the signature check', () => {
    const p = { ...payload(), version: 2 };
    const bytes = Buffer.from(JSON.stringify(p));
    const sig = sign(null, bytes, createPrivateKey(K1.privateKeyPem));
    const lic = {
      format: 'pharmapro-license-v1',
      kid: K1.kid,
      payload: b64u(bytes),
      signature: b64u(sig),
    };
    expect(verifyLicense(lic, trusted)).toEqual({ ok: false, reason: 'invalid_payload' });
  });

  it('signing-key rotation: both keys trusted during the overlap, the old one can then be retired', () => {
    const both = { [K1.kid]: K1.publicKey, [K2.kid]: K2.publicKey };
    const oldLic = signLicense(payload(), K1);
    const newLic = signLicense(payload({ kid: K2.kid, sequence: 2 }), K2);
    expect(verifyLicense(oldLic, both).ok).toBe(true);
    expect(verifyLicense(newLic, both).ok).toBe(true);
    const retired = { [K2.kid]: K2.publicKey };
    expect(verifyLicense(oldLic, retired)).toEqual({ ok: false, reason: 'untrusted_key' });
    expect(verifyLicense(newLic, retired).ok).toBe(true);
    // Lifetime licences carry no expiry; other types must.
    expect(() => signLicense(payload({ type: 'lifetime' }), K1)).toThrow();
    expect(() => signLicense(payload({ kid: K2.kid }), K1)).toThrow(/kid/);
  });
});

describe('device identity', () => {
  it('derives a stable id from the public key and proves possession with domain separation', () => {
    expect(deviceIdFor(device.publicKey)).toBe(device.deviceId);
    expect(publicKeyOf(device.privateKeyPem)).toBe(device.publicKey);
    const sig = deviceSign(device.privateKeyPem, 'online-activation', 'nonce-1');
    expect(deviceVerify(device.publicKey, 'online-activation', 'nonce-1', sig)).toBe(true);
    expect(deviceVerify(device.publicKey, 'online-activation', 'nonce-2', sig)).toBe(false);
    expect(deviceVerify(device.publicKey, 'refresh', 'nonce-1', sig)).toBe(false); // other purpose
    expect(
      deviceVerify(generateDeviceKeyPair().publicKey, 'online-activation', 'nonce-1', sig),
    ).toBe(false);
  });
});

describe('offline activation requests', () => {
  const now = new Date('2026-10-21T05:00:00Z');
  const make = () =>
    createActivationRequest(device, {
      licenseKey: null,
      appVersion: '0.1.0',
      label: 'Counter 1',
      now,
    });

  it('round-trips through the copy/paste text form and verifies the device signature', () => {
    const f = make();
    const back = decodeRequestText(encodeRequestText(f))!;
    const r = verifyActivationRequest(back, now);
    expect(r.ok && r.body.deviceId).toBe(device.deviceId);
    const body = r.ok ? JSON.stringify(r.body) : '';
    expect(body).not.toMatch(/sales|stock|password|hostname/i);
  });

  it('rejects tampering, a swapped device key, and requests that are too old or from the future', () => {
    const f = make();
    const body = JSON.parse(fromB64u(f.body)!.toString());
    const swap = { ...body, devicePublicKey: generateDeviceKeyPair().publicKey };
    expect(
      verifyActivationRequest({ ...f, body: b64u(Buffer.from(JSON.stringify(swap))) }, now),
    ).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(verifyActivationRequest(f, new Date('2026-11-10T05:00:00Z'))).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(verifyActivationRequest(f, new Date('2026-10-19T05:00:00Z'))).toEqual({
      ok: false,
      reason: 'future',
    });
    expect(verifyActivationRequest({ body: f.body }, now)).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(decodeRequestText('nonsense')).toBeNull();
  });
});

describe('licence states (signed policy, trusted clock)', () => {
  const ev = (at: string, over: Partial<EntitlementPayload> = {}) =>
    evaluateLicense(payload(over), { deviceId: device.deviceId, now: new Date(at) });

  it('walks activated → renewal due → grace → emergency → expired', () => {
    expect(ev('2027-01-01T00:00:00Z')).toMatchObject({ state: 'activated', commercialUse: true });
    expect(ev('2027-10-01T00:00:00Z')).toMatchObject({
      state: 'renewal_due',
      commercialUse: true,
      daysLeft: 21,
    });
    expect(ev('2027-11-01T00:00:00Z')).toMatchObject({ state: 'grace', commercialUse: true });
    expect(ev('2027-11-22T00:00:00Z')).toMatchObject({
      state: 'emergency_continuity',
      commercialUse: true,
    });
    expect(ev('2027-12-01T00:00:00Z')).toMatchObject({ state: 'expired', commercialUse: false });
  });

  it('trials (no grace, no emergency) stop at their end; lifetime never expires', () => {
    const trial = {
      type: 'trial' as const,
      expiresAt: '2026-11-04T05:00:00.000Z',
      policy: { renewalWarningDays: 3, graceDays: 0, emergencyDays: 0 },
    };
    expect(ev('2026-11-02T00:00:00Z', trial)).toMatchObject({ state: 'renewal_due' });
    expect(ev('2026-11-04T06:00:00Z', trial)).toMatchObject({ state: 'expired' });
    expect(ev('2040-01-01T00:00:00Z', { type: 'lifetime', expiresAt: null })).toMatchObject({
      state: 'activated',
      daysLeft: null,
    });
  });

  it('suspended, revoked, transferred and another device are never commercial use', () => {
    expect(ev('2027-01-01T00:00:00Z', { status: 'suspended' })).toMatchObject({
      state: 'suspended',
      commercialUse: false,
    });
    expect(ev('2027-01-01T00:00:00Z', { status: 'revoked' })).toMatchObject({
      state: 'revoked',
      commercialUse: false,
    });
    expect(ev('2027-01-01T00:00:00Z', { status: 'released' })).toMatchObject({
      state: 'activation_required',
      reason: 'transferred',
    });
    const other = evaluateLicense(payload(), {
      deviceId: generateDeviceKeyPair().deviceId,
      now: new Date('2027-01-01T00:00:00Z'),
    });
    expect(other).toMatchObject({ state: 'activation_required', reason: 'device_mismatch' });
    expect(evaluateLicense(null, { deviceId: device.deviceId, now: new Date() })).toMatchObject({
      state: 'activation_required',
      reason: 'no_license',
    });
  });

  it('clock rollback never extends a licence: evaluation uses the high-water mark', () => {
    const hw = new Date('2027-12-01T00:00:00Z'); // seen after expiry + grace + emergency
    const rolledBack = new Date('2027-01-01T00:00:00Z');
    const t = trustedNow(rolledBack, hw);
    expect(t.rollbackDetected).toBe(true);
    expect(evaluateLicense(payload(), { deviceId: device.deviceId, now: t.now }).state).toBe(
      'expired',
    );
    expect(trustedNow(new Date('2027-12-01T00:30:00Z'), hw)).toEqual({
      now: new Date('2027-12-01T00:30:00Z'),
      rollbackDetected: false,
    });
    expect(trustedNow(new Date('2027-11-30T23:30:00Z'), hw).rollbackDetected).toBe(false); // small drift tolerated
  });
});

describe('licence keys', () => {
  it('have 120 random bits, a check character, and tolerate typing variations', () => {
    const keys = new Set(Array.from({ length: 2000 }, generateLicenseKey));
    expect(keys.size).toBe(2000);
    const k = [...keys][0]!;
    expect(k).toMatch(/^PPRO(-[0-9A-HJKMNP-TV-Z]{5}){5}$/);
    expect(normalizeLicenseKey(k.toLowerCase().replace(/-/g, ' '))).toBe(k);
    expect(normalizeLicenseKey(k.slice(5))).toBe(k);
    const typo = k.slice(0, 6) + (k[6] === '2' ? '3' : '2') + k.slice(7);
    expect(normalizeLicenseKey(typo)).toBeNull();
    expect(hashLicenseKey(k)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLicenseKey(k)).not.toContain(k.slice(5, 10).toLowerCase());
  });
});
