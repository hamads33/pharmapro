import { afterEach, describe, expect, it } from 'vitest';
import { sha512Base64, verifyReleaseManifest } from '@pharmapro/licensing';
import { runCleanup, setup, vendor } from './test-helpers';
import type { Env } from './test-helpers';

/**
 * Phase 3 release management (real PostgreSQL): signed manifests per channel, staged rollout,
 * pause and withdrawal, separation of duties for Stable, immutable artifacts, audit.
 */
const testDb = process.env['TEST_DATABASE_URL'];
afterEach(runCleanup);

const body = (version: string, channel = 'pilot') => ({
  channel,
  version,
  minFromVersion: '0.1.0',
  schemaVersion: 16,
  protocol: { min: 1, max: 1 },
  artifact: {
    file: `PharmaPro-POS-Setup-${version}-x64.exe`,
    url: `https://updates.dev.example.test/${channel}/${version}/PharmaPro-POS-Setup-${version}-x64.exe`,
    sha512: sha512Base64(Buffer.from(`installer ${version}`)),
    size: 99_000_000,
  },
  notes: 'Development build',
});
const manifestOf = async (env: Env, channel: string) =>
  env.app.inject({ method: 'GET', url: `/updates/v1/manifest/${channel}` });
const trusted = (env: Env) => ({ [env.releaseSigner!.kid]: env.releaseSigner!.publicKey });

describe.skipIf(!testDb)('releases (Phase 3, real PostgreSQL)', () => {
  it('uses a channel-wide monotonic signed sequence across concurrent releases and a bounded signed expiry', async () => {
    const env = await setup(),
      ops = await vendor(env, 'operations_admin');
    const first = (await ops.post('/vendor/v1/releases', body('0.1.40'))).json().id;
    const second = (await ops.post('/vendor/v1/releases', body('0.1.41'))).json().id;
    const results = await Promise.all(
      [first, second].map((id) =>
        ops.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 100 }),
      ),
    );
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(results.map((r) => r.json().sequence).sort()).toEqual([1, 2]);
    const latest = verifyReleaseManifest((await manifestOf(env, 'pilot')).json(), trusted(env));
    expect(latest.ok).toBe(true);
    if (!latest.ok) throw new Error('Signature refused');
    expect(latest.manifest.sequence).toBe(2);
    expect(Date.parse(latest.manifest.expiresAt) - Date.parse(latest.manifest.publishedAt)).toBe(
      24 * 3600_000,
    );
    await ops.post(`/vendor/v1/releases/${first}/pause`);
    const paused = verifyReleaseManifest((await manifestOf(env, 'pilot')).json(), trusted(env));
    expect(paused.ok && paused.manifest.sequence).toBe(3);
    expect(paused.ok && paused.manifest.rollout.paused).toBe(true);
  });
  it('publishes a signed pilot manifest; rollout, pause and withdraw each re-sign it', async () => {
    const env = await setup();
    const ops = await vendor(env, 'operations_admin');
    const created = await ops.post('/vendor/v1/releases', body('0.1.40'));
    expect(created.statusCode).toBe(200);
    const id = created.json().id as string;
    expect((await manifestOf(env, 'pilot')).statusCode).toBe(404); // drafts are never served
    expect(
      (await ops.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 10 })).statusCode,
    ).toBe(200);
    const v1 = verifyReleaseManifest((await manifestOf(env, 'pilot')).json(), trusted(env));
    expect(v1.ok && v1.manifest).toMatchObject({
      version: '0.1.40',
      sequence: 1,
      rollout: { percent: 10, paused: false, withdrawn: false },
    });
    await ops.post(`/vendor/v1/releases/${id}/rollout`, { percent: 50 });
    await ops.post(`/vendor/v1/releases/${id}/pause`);
    const v3 = verifyReleaseManifest((await manifestOf(env, 'pilot')).json(), trusted(env));
    expect(v3.ok && v3.manifest).toMatchObject({
      sequence: 3,
      rollout: { percent: 50, paused: true },
    });
    await ops.post(`/vendor/v1/releases/${id}/withdraw`, { reason: 'Printer regression found' });
    const v4 = verifyReleaseManifest((await manifestOf(env, 'pilot')).json(), trusted(env));
    expect(v4.ok && v4.manifest).toMatchObject({
      sequence: 4,
      rollout: { percent: 0, withdrawn: true },
    });
    // Withdrawn is final; the artifact can never be swapped.
    expect((await ops.post(`/vendor/v1/releases/${id}/resume`)).statusCode).toBe(409);
    await expect(
      env.db.pool.query(
        "UPDATE releases SET artifact_url = 'https://evil.test/x.exe' WHERE id = $1",
        [id],
      ),
    ).rejects.toThrow(/immutable/);
    await expect(env.db.pool.query('DELETE FROM releases')).rejects.toThrow(/never deleted/);
    const actions = (
      await env.db.pool.query<{ action: string }>(
        "SELECT action FROM license_audit WHERE action LIKE 'release.%' ORDER BY id",
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual([
      'release.created',
      'release.published',
      'release.rollout_changed',
      'release.paused',
      'release.withdrawn',
    ]);
  });

  it('Stable: only a Super Admin publishes, and never the release author (two people)', async () => {
    const env = await setup();
    const ops = await vendor(env, 'operations_admin');
    const boss = await vendor(env, 'super_admin', 'boss@vendor.example');
    const boss2 = await vendor(env, 'super_admin', 'boss2@vendor.example');
    const support = await vendor(env, 'support_engineer');
    expect((await support.post('/vendor/v1/releases', body('0.2.0', 'stable'))).statusCode).toBe(
      403,
    );
    const id = (await boss.post('/vendor/v1/releases', body('0.2.0', 'stable'))).json()
      .id as string;
    expect(
      (await ops.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 5 })).statusCode,
    ).toBe(403);
    const self = await boss.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 5 });
    expect(self.statusCode).toBe(403);
    expect(self.json().error).toBe('separation_of_duties');
    expect(
      (await boss2.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 5 })).statusCode,
    ).toBe(200);
    // Widening Stable is Super Admin only; pausing it (a safety action) is allowed to operations.
    expect((await ops.post(`/vendor/v1/releases/${id}/rollout`, { percent: 100 })).statusCode).toBe(
      403,
    );
    expect((await ops.post(`/vendor/v1/releases/${id}/pause`)).statusCode).toBe(200);
  });

  it('serves the newest version of a channel; channels are isolated', async () => {
    const env = await setup();
    const ops = await vendor(env, 'operations_admin');
    for (const v of ['0.1.40', '0.1.9', '0.1.41']) {
      const id = (await ops.post('/vendor/v1/releases', body(v))).json().id as string;
      await ops.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 100 });
    }
    const m = verifyReleaseManifest((await manifestOf(env, 'pilot')).json(), trusted(env));
    expect(m.ok && m.manifest.version).toBe('0.1.41'); // numeric, not text, ordering
    expect((await manifestOf(env, 'stable')).statusCode).toBe(404);
    expect((await ops.post('/vendor/v1/releases', body('0.1.41'))).statusCode).toBe(409);
  });

  it('refuses to publish without a release key, and never accepts the licence key as one', async () => {
    const env = await setup({ releaseSigner: null });
    const ops = await vendor(env, 'operations_admin');
    const id = (await ops.post('/vendor/v1/releases', body('0.1.40'))).json().id as string;
    expect(
      (await ops.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 10 })).statusCode,
    ).toBe(503);
    await expect(setup({ signer: env.signer, releaseSigner: env.signer })).rejects.toThrow(
      /must differ/,
    );
  });

  it('only https artifact URLs and installer names that carry the version', async () => {
    const env = await setup();
    const ops = await vendor(env, 'operations_admin');
    const bad = body('0.1.40');
    expect(
      (
        await ops.post('/vendor/v1/releases', {
          ...bad,
          artifact: { ...bad.artifact, url: 'http://x.test/a.exe' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await ops.post('/vendor/v1/releases', {
          ...bad,
          artifact: { ...bad.artifact, file: 'PharmaPro-POS-Setup-0.1.39-x64.exe' },
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe.skipIf(!testDb)('release artifacts are verified at the storage layer', () => {
  it('refuses to publish a stored object that differs; a later swap pauses the live release', async () => {
    const stored = new Map<string, Buffer>();
    const env = await setup({
      artifactProbe: async (url) => {
        const b = stored.get(url);
        return b ? { size: b.length, sha512: sha512Base64(b) } : null;
      },
    });
    const ops = await vendor(env, 'operations_admin');
    const bytes = Buffer.from('installer 0.1.40 real bytes');
    const b = body('0.1.40');
    const rel = {
      ...b,
      artifact: { ...b.artifact, sha512: sha512Base64(bytes), size: bytes.length },
    };
    const id = (await ops.post('/vendor/v1/releases', rel)).json().id as string;
    // Not uploaded yet → unreachable → refused.
    const missing = await ops.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 10 });
    expect(missing.statusCode).toBe(409);
    expect(missing.json().error).toBe('artifact_mismatch');
    // Wrong object at the key → refused.
    stored.set(rel.artifact.url, Buffer.from('installer 0.1.40 EVIL bytes'));
    expect(
      (await ops.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 10 })).statusCode,
    ).toBe(409);
    stored.set(rel.artifact.url, bytes);
    expect(
      (await ops.post(`/vendor/v1/releases/${id}/publish`, { rolloutPercent: 10 })).statusCode,
    ).toBe(200);
    expect((await ops.post(`/vendor/v1/releases/${id}/verify`)).json()).toMatchObject({ ok: true });
    // Someone overwrites the object in storage → re-verification pauses the release.
    stored.set(rel.artifact.url, Buffer.from('installer 0.1.40 swapped!!!'));
    expect((await ops.post(`/vendor/v1/releases/${id}/verify`)).json()).toMatchObject({
      ok: false,
    });
    const m = verifyReleaseManifest((await manifestOf(env, 'pilot')).json(), trusted(env));
    expect(m.ok && m.manifest.rollout.paused).toBe(true);
    const actions = (
      await env.db.pool.query<{ action: string }>(
        "SELECT action FROM license_audit WHERE action LIKE 'release.%' ORDER BY id",
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual([
      'release.created',
      'release.publish_refused',
      'release.publish_refused',
      'release.published',
      'release.artifact_verified',
      'release.artifact_mismatch_paused',
    ]);
  });
});
