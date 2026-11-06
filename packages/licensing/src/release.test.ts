import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { b64u } from './encoding';
import {
  compareVersion,
  decideOffer,
  rolloutBucket,
  sha512Base64,
  signReleaseManifest,
  verifyReleaseManifest,
} from './release';
import type { InstalledState, ReleaseManifest } from './release';
import { rawPublicKey } from './sign';

const key = (kid: string) => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    kid,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: b64u(rawPublicKey(publicKey)),
  };
};
const dev = key('rel_dev_2026a');
const prod = key('rel_prod_2026a');
const manifest = (o: Partial<ReleaseManifest> = {}): ReleaseManifest => ({
  schema: 'pharmapro.release',
  v: 1,
  appId: 'pk.pharmapro.pos',
  kid: dev.kid,
  releaseId: 'rel_abcdefgh12',
  channel: 'pilot',
  version: '0.1.40',
  minFromVersion: '0.1.0',
  schemaVersion: 16,
  protocol: { min: 1, max: 1 },
  artifact: {
    os: 'win32',
    arch: 'x64',
    file: 'PharmaPro-POS-Setup-0.1.40-x64.exe',
    url: 'https://updates.example.test/pilot/0.1.40/PharmaPro-POS-Setup-0.1.40-x64.exe',
    sha512: sha512Base64(Buffer.from('installer bytes')),
    size: 15,
  },
  rollout: { percent: 100, paused: false, withdrawn: false },
  sequence: 1,
  publishedAt: '2026-11-02T10:00:00.000Z',
  expiresAt: '2026-11-03T10:00:00.000Z',
  notes: 'Pilot build',
  ...o,
});
const state = (o: Partial<InstalledState> = {}): InstalledState => ({
  version: '0.1.30',
  schemaVersion: 15,
  deviceId: 'dev_TESTDEVICE0000000000000001',
  channel: 'pilot',
  role: 'standalone',
  ...o,
});

describe('signed release manifests', () => {
  it('verifies only with a trusted key; a development key is not trusted by a production build', () => {
    const signed = signReleaseManifest(manifest(), dev);
    expect(verifyReleaseManifest(signed, { [dev.kid]: dev.publicKey }).ok).toBe(true);
    expect(verifyReleaseManifest(signed, { [prod.kid]: prod.publicKey })).toEqual({
      ok: false,
      reason: 'untrusted_key',
    });
  });

  it('rejects any change to the signed bytes (version, file hash, rollout)', () => {
    const signed = signReleaseManifest(manifest(), dev);
    const json = JSON.parse(Buffer.from(signed.payload, 'base64url').toString('utf8'));
    json.artifact.sha512 = sha512Base64(Buffer.from('evil'));
    const tampered = { ...signed, payload: b64u(Buffer.from(JSON.stringify(json))) };
    expect(verifyReleaseManifest(tampered, { [dev.kid]: dev.publicKey })).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(verifyReleaseManifest({ ...signed, kid: 'other' }, { other: dev.publicKey }).ok).toBe(
      false,
    );
    expect(verifyReleaseManifest('{}', {})).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses http URLs and foreign app ids at signing time', () => {
    expect(() =>
      signReleaseManifest(
        manifest({ artifact: { ...manifest().artifact, url: 'http://x.test/a.exe' } }),
        dev,
      ),
    ).toThrow();
    expect(() =>
      signReleaseManifest({ ...manifest(), appId: 'pk.other' } as unknown as ReleaseManifest, dev),
    ).toThrow();
  });
});

describe('offer decision', () => {
  it('offers a newer release on the same channel', () => {
    expect(decideOffer(manifest(), state()).offer).toBe(true);
  });
  it('never offers withdrawn, paused, older/same, wrong-channel or too-old upgrades', () => {
    expect(
      decideOffer(manifest({ rollout: { percent: 100, paused: false, withdrawn: true } }), state()),
    ).toMatchObject({ reason: 'withdrawn' });
    expect(
      decideOffer(manifest({ rollout: { percent: 100, paused: true, withdrawn: false } }), state()),
    ).toMatchObject({ reason: 'paused' });
    expect(decideOffer(manifest({ version: '0.1.30' }), state())).toMatchObject({
      reason: 'not_newer',
    });
    expect(decideOffer(manifest({ channel: 'stable' }), state())).toMatchObject({
      reason: 'wrong_channel',
    });
    expect(decideOffer(manifest({ minFromVersion: '0.1.35' }), state())).toMatchObject({
      reason: 'too_old_to_upgrade',
    });
  });
  it('never offers a release older than the local database (no schema downgrade)', () => {
    expect(decideOffer(manifest({ schemaVersion: 14 }), state())).toMatchObject({
      reason: 'database_newer_than_release',
    });
  });
  it('multi-counter sequencing follows protocol compatibility, not a fixed order', () => {
    // Compatible (protocol 1–2 overlaps a main speaking 1): a counter may update BEFORE the main.
    const compatible = manifest({ protocol: { min: 1, max: 2 } });
    expect(
      decideOffer(compatible, state({ role: 'client', mainProtocol: { min: 1, max: 1 } })).offer,
    ).toBe(true);
    expect(
      decideOffer(compatible, state({ role: 'main', counterProtocols: [{ min: 1, max: 1 }] }))
        .offer,
    ).toBe(true);
    // Breaking (protocol 2 only): neither side alone; only in a coordinated window.
    const breaking = manifest({ protocol: { min: 2, max: 2 } });
    expect(
      decideOffer(breaking, state({ role: 'client', mainProtocol: { min: 1, max: 1 } })),
    ).toMatchObject({ reason: 'incompatible_with_main_counter' });
    expect(decideOffer(breaking, state({ role: 'client' }))).toMatchObject({
      reason: 'incompatible_with_main_counter',
    });
    expect(
      decideOffer(breaking, state({ role: 'main', counterProtocols: [{ min: 1, max: 1 }] })),
    ).toMatchObject({ reason: 'needs_coordinated_window' });
    expect(
      decideOffer(
        breaking,
        state({
          role: 'main',
          counterProtocols: [{ min: 1, max: 1 }],
          coordinatedWindowApproved: true,
        }),
      ).offer,
    ).toBe(true);
    expect(
      decideOffer(
        breaking,
        state({
          role: 'client',
          mainProtocol: { min: 1, max: 1 },
          coordinatedWindowApproved: true,
        }),
      ).offer,
    ).toBe(true);
    // A main counter with no counters is not held back.
    expect(decideOffer(breaking, state({ role: 'main', counterProtocols: [] })).offer).toBe(true);
  });
  it('staged rollout: stable per device, roughly the configured share', () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `dev_${String(i).padStart(26, '0')}`);
    const offered = ids.filter(
      (d) =>
        decideOffer(
          manifest({ rollout: { percent: 20, paused: false, withdrawn: false } }),
          state({ deviceId: d }),
        ).offer,
    );
    expect(offered.length).toBeGreaterThan(300);
    expect(offered.length).toBeLessThan(500);
    expect(rolloutBucket('dev_x', 'rel_a')).toBe(rolloutBucket('dev_x', 'rel_a'));
    // Raising the percentage only ever adds devices (nobody loses an offer).
    const at50 = ids.filter(
      (d) =>
        decideOffer(
          manifest({ rollout: { percent: 50, paused: false, withdrawn: false } }),
          state({ deviceId: d }),
        ).offer,
    );
    expect(offered.every((d) => at50.includes(d))).toBe(true);
  });
  it('compares versions numerically', () => {
    expect(compareVersion('0.1.10', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersion('1.0.0', '0.99.99')).toBeGreaterThan(0);
  });
});
