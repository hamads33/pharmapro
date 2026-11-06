import { createHash, createPrivateKey, sign as edSign, verify as edVerify } from 'node:crypto';
import { z } from 'zod';
import { b64u, fromB64u } from './encoding';
import { publicKeyFromRaw } from './sign';
import type { TrustedKeys } from './sign';

/**
 * Signed release manifest (Phase 3, secure updates). Says WHICH installer version is offered on
 * WHICH channel, to how many installations (rollout), and the SHA-512 of the installer file.
 *
 * Two independent locks protect an update:
 *  1. this manifest, signed with a vendor RELEASE key (Ed25519; never the licence keys), and
 *  2. Windows Authenticode on the installer itself (publisher certificate).
 * Development and production release keys are separate key ids; a build trusts only the set
 * it was built with, so a development key can never authorise a production update.
 */
export const RELEASE_SCHEMA = 'pharmapro.release';
export const RELEASE_FORMAT_VERSION = 1;
/** Fixed product identity: must match the installer identity (electron-builder appId). */
export const RELEASE_APP_ID = 'pk.pharmapro.pos';

export const ReleaseChannel = z.enum(['internal', 'pilot', 'stable']);
export type ReleaseChannel = z.infer<typeof ReleaseChannel>;

const Version = z.string().regex(/^\d+\.\d+\.\d+$/, 'Use x.y.z');

export const ReleaseManifest = z
  .object({
    schema: z.literal(RELEASE_SCHEMA),
    v: z.literal(RELEASE_FORMAT_VERSION),
    appId: z.literal(RELEASE_APP_ID),
    kid: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
    releaseId: z.string().regex(/^rel_[A-Za-z0-9_-]{8,40}$/),
    channel: ReleaseChannel,
    version: Version,
    /** Oldest installed version allowed to upgrade straight to this one. */
    minFromVersion: Version,
    /** Local database schema after upgrade (never offered to a newer database: no downgrades). */
    schemaVersion: z.number().int().min(1),
    /** LAN branch protocol this version speaks (counters must stay within the main's range). */
    protocol: z.object({ min: z.number().int().min(1), max: z.number().int().min(1) }),
    artifact: z.object({
      os: z.literal('win32'),
      arch: z.literal('x64'),
      file: z.string().regex(/^PharmaPro-POS-Setup-\d+\.\d+\.\d+-x64\.exe$/),
      /** Immutable, versioned HTTPS path (never overwritten). */
      url: z.string().url().startsWith('https://'),
      sha512: z.string().regex(/^[A-Za-z0-9+/]{86}==$/, 'base64 SHA-512'),
      size: z.number().int().min(1).max(1_000_000_000),
    }),
    rollout: z.object({
      /** Share of eligible installations offered this release (stable bucket per device). */
      percent: z.number().int().min(0).max(100),
      paused: z.boolean(),
      withdrawn: z.boolean(),
    }),
    /** Manifests are re-signed on every rollout change; the newest sequence wins. */
    sequence: z.number().int().min(1),
    publishedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    notes: z.string().max(4000),
  })
  .strict();
export type ReleaseManifest = z.infer<typeof ReleaseManifest>;

export const SignedReleaseManifest = z
  .object({
    format: z.literal('pharmapro-release-v1'),
    kid: z.string(),
    payload: z.string(),
    signature: z.string(),
  })
  .strict();
export type SignedReleaseManifest = z.infer<typeof SignedReleaseManifest>;

/** Signs a release manifest (vendor licensing server or release CLI only). */
export function signReleaseManifest(
  manifest: ReleaseManifest,
  key: { kid: string; privateKeyPem: string },
): SignedReleaseManifest {
  const checked = ReleaseManifest.parse(manifest);
  if (checked.kid !== key.kid) throw new Error('manifest kid differs from the signing key');
  const bytes = Buffer.from(JSON.stringify(checked), 'utf8');
  return {
    format: 'pharmapro-release-v1',
    kid: key.kid,
    payload: b64u(bytes),
    signature: b64u(edSign(null, bytes, createPrivateKey(key.privateKeyPem))),
  };
}

export type ReleaseVerifyFailure =
  'malformed' | 'untrusted_key' | 'bad_signature' | 'invalid_payload' | 'kid_mismatch';

/** Verifies structure, trusted key and signature over the exact bytes, then the schema. */
export function verifyReleaseManifest(
  input: unknown,
  trusted: TrustedKeys,
): { ok: true; manifest: ReleaseManifest } | { ok: false; reason: ReleaseVerifyFailure } {
  const env = SignedReleaseManifest.safeParse(input);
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
  const parsed = ReleaseManifest.safeParse(json);
  if (!parsed.success) return { ok: false, reason: 'invalid_payload' };
  if (parsed.data.kid !== env.data.kid) return { ok: false, reason: 'kid_mismatch' };
  return { ok: true, manifest: parsed.data };
}

/** Compare x.y.z versions numerically. */
export function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/**
 * Stable rollout bucket 0..99 for a device and release: the same device keeps the same answer
 * on every check (no flip-flopping), and different releases spread devices differently.
 */
export function rolloutBucket(deviceId: string, releaseId: string): number {
  const h = createHash('sha256').update(`${releaseId}:${deviceId}`).digest();
  return h.readUInt32BE(0) % 100;
}

/** base64 SHA-512 of file bytes (the same encoding electron-builder writes in latest.yml). */
export const sha512Base64 = (bytes: Uint8Array) =>
  createHash('sha512').update(bytes).digest('base64');

export interface InstalledState {
  version: string;
  /** Local database schema version now. */
  schemaVersion: number;
  deviceId: string;
  /** Channel this computer is enrolled in (vendor deployment registry). */
  channel: ReleaseChannel;
  /** 'main' hosts the branch service; 'client' is a LAN counter. */
  role: 'main' | 'client' | 'standalone';
  /** For a LAN counter: the protocol range its main counter speaks now. */
  mainProtocol?: { min: number; max: number };
  /** For a main counter: protocol ranges of the counters registered to it. */
  counterProtocols?: Array<{ min: number; max: number }>;
  /**
   * An administrator approved a coordinated maintenance window for the whole branch (main and
   * every counter update together, while the pharmacy is closed).
   */
  coordinatedWindowApproved?: boolean;
}

/** Two LAN protocol ranges can talk to each other when they overlap. */
export const protocolsCompatible = (
  a: { min: number; max: number },
  b: { min: number; max: number },
) => a.min <= b.max && b.min <= a.max;

export type OfferDecision =
  | { offer: true; manifest: ReleaseManifest }
  | {
      offer: false;
      reason:
        | 'wrong_channel'
        | 'not_newer'
        | 'withdrawn'
        | 'paused'
        | 'not_in_rollout'
        | 'too_old_to_upgrade'
        | 'database_newer_than_release'
        | 'incompatible_with_main_counter'
        | 'needs_coordinated_window';
    };

/**
 * Whether this computer should be offered a (verified) release. Conservative: any doubt means
 * "not now". Multi-counter sequencing is by protocol COMPATIBILITY, not a fixed order:
 *  - a release whose protocol overlaps what the rest of the branch speaks may be installed on
 *    any computer in any order (counters and main counter stay able to talk);
 *  - a release that would break the protocol with the main counter (on a counter) or with any
 *    registered counter (on the main counter) is only offered inside an approved coordinated
 *    maintenance window, when the whole branch is updated together.
 */
export function decideOffer(m: ReleaseManifest, s: InstalledState): OfferDecision {
  if (m.channel !== s.channel) return { offer: false, reason: 'wrong_channel' };
  if (m.rollout.withdrawn) return { offer: false, reason: 'withdrawn' };
  if (compareVersion(m.version, s.version) <= 0) return { offer: false, reason: 'not_newer' };
  if (m.rollout.paused) return { offer: false, reason: 'paused' };
  if (compareVersion(s.version, m.minFromVersion) < 0)
    return { offer: false, reason: 'too_old_to_upgrade' };
  if (m.schemaVersion < s.schemaVersion)
    return { offer: false, reason: 'database_newer_than_release' };
  if (s.role === 'client') {
    const main = s.mainProtocol;
    // Unknown main protocol = doubt = not now (unless the whole branch is in a window).
    if ((!main || !protocolsCompatible(m.protocol, main)) && !s.coordinatedWindowApproved)
      return { offer: false, reason: 'incompatible_with_main_counter' };
  }
  if (s.role === 'main') {
    const breaks = (s.counterProtocols ?? []).some((c) => !protocolsCompatible(m.protocol, c));
    if (breaks && !s.coordinatedWindowApproved)
      return { offer: false, reason: 'needs_coordinated_window' };
  }
  if (rolloutBucket(s.deviceId, m.releaseId) >= m.rollout.percent)
    return { offer: false, reason: 'not_in_rollout' };
  return { offer: true, manifest: m };
}
