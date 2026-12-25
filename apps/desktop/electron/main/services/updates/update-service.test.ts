import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { monitorReleases } from './release-monitor';
import { b64u, rawPublicKey, sha512Base64, signReleaseManifest } from '@pharmapro/licensing';
import type { InstalledState, ReleaseManifest } from '@pharmapro/licensing';
import { makeBackend } from '../../test/fixtures';
import { openUpdateDatabase } from './update-state';
import { mapStatus } from './authenticode';
import { UpdateService } from './update-service';
import type { MaintenanceState, PublisherCheck, UpdateConfig, UpdateDeps } from './update-service';
import type { UpdateCoordination } from './branch-maintenance';

const cleanup: Array<() => void> = [];
afterEach(() =>
  cleanup
    .splice(0)
    .reverse()
    .forEach((c) => c()),
);

const keyPair = (kid: string) => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    kid,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: b64u(rawPublicKey(publicKey)),
  };
};
const DEV = keyPair('rel_dev_test');
const DEV_THUMB = 'A'.repeat(40);
const INSTALLER = Buffer.from('MZ fake PharmaPro installer 0.1.40');
const URL_ = 'https://updates.dev.example.test/pilot/0.1.40/PharmaPro-POS-Setup-0.1.40-x64.exe';
const manifest = (o: Partial<ReleaseManifest> = {}): ReleaseManifest => ({
  schema: 'pharmapro.release',
  v: 1,
  appId: 'pk.pharmapro.pos',
  kid: DEV.kid,
  releaseId: 'rel_abcdefgh12',
  channel: 'pilot',
  version: '0.1.40',
  minFromVersion: '0.1.0',
  schemaVersion: 17,
  protocol: { min: 1, max: 1 },
  artifact: {
    os: 'win32',
    arch: 'x64',
    file: 'PharmaPro-POS-Setup-0.1.40-x64.exe',
    url: URL_,
    sha512: sha512Base64(INSTALLER),
    size: INSTALLER.length,
  },
  rollout: { percent: 100, paused: false, withdrawn: false },
  sequence: 1,
  publishedAt: '2026-11-02T10:00:00.000Z',
  expiresAt: '2026-11-03T10:00:00.000Z',
  notes: '',
  ...o,
});

function harness(
  o: {
    window?: boolean;
    coordination?: Partial<UpdateCoordination>;
    signed?: unknown;
    file?: Uint8Array;
    publisher?: PublisherCheck;
    maintenance?: Partial<MaintenanceState>;
    config?: Partial<UpdateConfig>;
    failTimes?: number;
    installed?: Partial<InstalledState>;
    backup?: UpdateDeps['backup'];
    now?: UpdateDeps['now'];
  } = {},
) {
  const t = makeBackend();
  const dir = mkdtempSync(join(tmpdir(), 'pp-upd-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  let fails = o.failTimes ?? 0;
  const launched: string[] = [];
  const stateDb = openUpdateDatabase(join(dir, 'security.sqlite'));
  cleanup.push(() => stateDb.close());
  // A preapproved fixture lease, not an implicit runtime permission.
  if (o.window !== false)
    stateDb
      .prepare('INSERT INTO update_window VALUES(1,?,?)')
      .run('2026-11-02T13:00:00.000Z', 'test-lease');
  const svc = new UpdateService({
    db: stateDb,
    coordination: {
      open: async (minutes) => ({
        token: 'test-lease',
        until: new Date(
          (o.now?.() ?? new Date('2026-11-02T12:00:00Z')).getTime() + minutes * 60_000,
        ).toISOString(),
      }),
      verify: async () => true,
      start: async () => {},
      recovered: async () => {},
      cancel: async () => {},
      close: async () => {},
      ...o.coordination,
    },
    config: {
      mode: 'development',
      packaged: false,
      feedUrl: 'https://license.dev.example.test',
      trustedReleaseKeys: { [DEV.kid]: DEV.publicKey },
      publisher: { thumbprints: [DEV_THUMB], requireTrustedRoot: false },
      updatesDir: dir,
      ...o.config,
    },
    installed: () => ({
      version: '0.1.30',
      schemaVersion: 17,
      deviceId: 'dev_TESTDEVICE00000000000001',
      channel: 'pilot',
      role: 'standalone',
      ...o.installed,
    }),
    fetch: async (url) => {
      if (url.endsWith('/updates/v1/manifest/pilot'))
        return {
          ok: true,
          status: 200,
          json: async () => o.signed ?? signReleaseManifest(manifest(), DEV),
          bytes: async () => new Uint8Array(),
        };
      if (url === URL_) {
        if (fails-- > 0) throw new Error('connection reset');
        return {
          ok: true,
          status: 200,
          json: async () => null,
          bytes: async () => o.file ?? INSTALLER,
        };
      }
      return {
        ok: false,
        status: 404,
        json: async () => null,
        bytes: async () => new Uint8Array(),
      };
    },
    checkPublisher: async () =>
      o.publisher ?? {
        status: 'untrusted_root',
        thumbprint: DEV_THUMB,
        subject: 'CN=PharmaPro DEVELOPMENT ONLY',
        productName: 'PharmaPro POS',
        productVersion: '0.1.40',
      },
    maintenance: () => ({
      paymentInProgress: false,
      printsInProgress: 0,
      isMainCounter: false,
      connectedCounters: 0,
      maintenanceApproved: false,
      ...o.maintenance,
    }),
    backup: o.backup ?? (async () => ({ ok: true, detail: 'backup 2026-11-02 verified' })),
    launchInstaller: (f) => {
      launched.push(f);
    },
    now: o.now ?? (() => new Date('2026-11-02T12:00:00Z')),
    sleep: async () => undefined,
  });
  const events = () =>
    (
      stateDb.prepare('SELECT event FROM update_history ORDER BY id').all() as Array<{
        event: string;
      }>
    ).map((r) => r.event);
  return { t, svc, stateDb, dir, launched, events };
}

describe('secure desktop updates (development trust; production disabled)', () => {
  it('does not accept development trust on a packaged PC', async () => {
    const h = harness({ config: { packaged: true } });
    expect((await h.svc.check()).state).toBe('disabled');
    expect(h.events()).toEqual([]);
  });

  it('rechecks preserve an unchanged staged file, but do not automatically launch it', async () => {
    const h = harness();
    await h.svc.check();
    const downloaded = await h.svc.download();
    expect(downloaded.state).toBe('ready');
    expect(await h.svc.check()).toBe(downloaded);
    expect(h.launched).toEqual([]);
  });

  it('discovers one offer per release, skips disabled clients and stops polling on quit', async () => {
    const notify = vi.fn();
    const check = vi.fn(async () => ({ state: 'available' as const, manifest: manifest() }));
    const client = { current: () => ({ state: 'idle' as const }), check };
    vi.useFakeTimers();
    try {
      monitorReleases({ ...client, mode: 'disabled' }, notify);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(check).not.toHaveBeenCalled();
      const stop = monitorReleases({ ...client, mode: 'production' }, notify);
      await vi.advanceTimersByTimeAsync(16 * 60_000);
      expect(check).toHaveBeenCalledTimes(2);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith('0.1.40');
      stop();
      await vi.advanceTimersByTimeAsync(16 * 60_000);
      expect(check).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it('customer builds are disabled: no mode, no trust, nothing fetched', async () => {
    const { svc } = harness({ config: { mode: 'disabled' } });
    expect((await svc.check()).state).toBe('disabled');
    expect((await svc.install()).started).toBe(false);
    const noKeys = harness({ config: { trustedReleaseKeys: {} } });
    expect((await noKeys.svc.check()).state).toBe('disabled');
  });

  it('happy path: verified manifest → download (with retries) → publisher → backup → installer', async () => {
    const h = harness({ failTimes: 2 });
    expect((await h.svc.check()).state).toBe('available');
    const ready = await h.svc.download();
    expect(ready.state).toBe('ready');
    expect(readdirSync(join(h.dir, '0.1.40'))).toEqual(['PharmaPro-POS-Setup-0.1.40-x64.exe']);
    expect(await h.svc.install()).toEqual({ started: true, reasons: [] });
    expect(h.launched).toHaveLength(1);
    expect(h.events()).toEqual(['offered', 'downloaded', 'install_started']);
    // "installed" only once the new version actually runs; otherwise "install_failed".
    h.svc.confirmAfterRestart('0.1.40');
    expect(h.events().at(-1)).toBe('installed');
  });

  it('a manifest signed by an untrusted key, or tampered, is refused', async () => {
    const other = keyPair('rel_other');
    const h = harness({ signed: signReleaseManifest({ ...manifest(), kid: other.kid }, other) });
    expect(await h.svc.check()).toMatchObject({ state: 'failed' });
    const s = signReleaseManifest(manifest(), DEV);
    const h2 = harness({ signed: { ...s, signature: b64u(Buffer.alloc(64, 1)) } });
    expect(await h2.svc.check()).toMatchObject({ state: 'failed' });
    expect(h2.events()).toEqual(['verify_failed']);
  });

  it('a corrupted or substituted installer is never kept or run', async () => {
    const h = harness({ file: Buffer.from('MZ evil installer with the same size!!') });
    await h.svc.check();
    expect(await h.svc.download()).toMatchObject({ state: 'failed' });
    expect(readdirSync(join(h.dir, '0.1.40'))).toEqual([]);
    expect((await h.svc.install()).started).toBe(false);
    expect(h.launched).toHaveLength(0);
  });

  it('wrong publisher, unsigned installer, or a trusted-root requirement not met are refused', async () => {
    for (const publisher of [
      { status: 'untrusted_root', thumbprint: 'B'.repeat(40), subject: 'CN=Someone else' },
      { status: 'unsigned', thumbprint: null, subject: null },
      { status: 'invalid', thumbprint: DEV_THUMB, subject: null },
    ] as PublisherCheck[]) {
      const h = harness({ publisher });
      await h.svc.check();
      expect(await h.svc.download()).toMatchObject({ state: 'failed' });
    }
    // Production-style rule: self-signed (untrusted root) is not enough.
    const prod = harness({
      config: { publisher: { thumbprints: [DEV_THUMB], requireTrustedRoot: true } },
    });
    await prod.svc.check();
    expect(await prod.svc.download()).toMatchObject({ state: 'failed' });
  });

  it('never installs during a payment, a print, or while counters are connected without a window', async () => {
    const h = harness({
      window: false,
      maintenance: {
        paymentInProgress: true,
        printsInProgress: 1,
        isMainCounter: true,
        connectedCounters: 2,
      },
    });
    await h.svc.check();
    await h.svc.download();
    const r = await h.svc.install();
    expect(r.started).toBe(false);
    expect(r.reasons).toHaveLength(3);
    expect(h.launched).toHaveLength(0);
    const ok = harness({
      maintenance: { isMainCounter: true, connectedCounters: 2, maintenanceApproved: true },
    });
    await ok.svc.check();
    await ok.svc.download();
    expect((await ok.svc.install()).started).toBe(true);
  });

  it('maintenance window offers breaking metadata but refuses an unsafe automatic branch upgrade', async () => {
    const breaking = signReleaseManifest(manifest({ protocol: { min: 2, max: 2 } }), DEV);
    const h = harness({
      signed: breaking,
      window: false,
      installed: { role: 'main', counterProtocols: [{ min: 1, max: 1 }] },
      maintenance: { isMainCounter: true, connectedCounters: 1 },
    });
    expect(await h.svc.check()).toMatchObject({ reason: 'needs_coordinated_window' });
    await expect(h.svc.openMaintenanceWindow(1, 'admin')).rejects.toThrow();
    await h.svc.openMaintenanceWindow(60, 'admin');
    expect((await h.svc.check()).state).toBe('available');
    await h.svc.download();
    expect((await h.svc.install()).started).toBe(false);
    expect(h.launched).toHaveLength(0);
    expect(h.events()).toContain('window_opened');
  });

  it('a file modified on disk after verification is not run', async () => {
    const h = harness();
    await h.svc.check();
    const r = await h.svc.download();
    writeFileSync((r as { file: string }).file, Buffer.from('tampered after download!!!!!!!!!!!'));
    expect((await h.svc.install()).started).toBe(false);
    expect(h.launched).toHaveLength(0);
  });

  it.each(['paymentInProgress', 'printsInProgress'] as const)(
    'rechecks %s after the asynchronous backup before launching',
    async (field) => {
      const maintenance: Partial<MaintenanceState> = { isMainCounter: true };
      const h = harness({
        maintenance,
        backup: async () => {
          if (field === 'paymentInProgress') maintenance.paymentInProgress = true;
          else maintenance[field] = 1;
          return { ok: true, detail: 'verified' };
        },
      });
      await h.svc.check();
      await h.svc.download();
      expect((await h.svc.install()).started).toBe(false);
      expect(h.launched).toEqual([]);
      expect(h.events()).not.toContain('install_started');
    },
  );

  it('refuses an installer modified while the backup is running', async () => {
    let installer = '';
    const h = harness({
      backup: async () => {
        writeFileSync(installer, 'changed during backup');
        return { ok: true, detail: 'verified' };
      },
    });
    await h.svc.check();
    const ready = await h.svc.download();
    expect(ready.state).toBe('ready');
    installer = (ready as { file: string }).file;
    expect((await h.svc.install()).started).toBe(false);
    expect(h.launched).toEqual([]);
  });

  it('refuses to restart connected counters when the window expires during backup', async () => {
    let now = new Date('2026-11-02T12:00:00Z');
    const h = harness({
      now: () => now,
      maintenance: { isMainCounter: true, connectedCounters: 1 },
      backup: async () => {
        now = new Date('2026-11-02T12:06:00Z');
        return { ok: true, detail: 'verified' };
      },
    });
    await h.svc.openMaintenanceWindow(5, 'admin');
    await h.svc.check();
    await h.svc.download();
    expect((await h.svc.install()).started).toBe(false);
    expect(h.launched).toEqual([]);
  });

  it('only one installer may start for concurrent or repeated install requests', async () => {
    let finishBackup!: (result: { ok: boolean; detail: string }) => void;
    const backup = new Promise<{ ok: boolean; detail: string }>((resolve) => {
      finishBackup = resolve;
    });
    const h = harness({ backup: () => backup });
    await h.svc.check();
    await h.svc.download();
    const first = h.svc.install();
    const second = h.svc.install();
    finishBackup({ ok: true, detail: 'verified' });
    expect((await first).started).toBe(true);
    expect((await second).started).toBe(false);
    expect((await h.svc.install()).started).toBe(false);
    expect(h.launched).toHaveLength(1);
  });

  it('a rejected backup leaves installation retryable and launches nothing', async () => {
    let attempts = 0;
    const h = harness({
      backup: async () => {
        if (attempts++ === 0) throw new Error('Backup disk disconnected');
        return { ok: true, detail: 'verified' };
      },
    });
    await h.svc.check();
    await h.svc.download();
    expect(await h.svc.install()).toMatchObject({ started: false });
    expect(h.launched).toEqual([]);
    expect((await h.svc.install()).started).toBe(true);
  });

  it('withdrawn, paused, and schema-downgrade releases are not offered', async () => {
    const w = harness({
      signed: signReleaseManifest(
        manifest({ rollout: { percent: 100, paused: false, withdrawn: true } }),
        DEV,
      ),
    });
    expect(await w.svc.check()).toMatchObject({ state: 'no_update', reason: 'withdrawn' });
    const d = harness({ signed: signReleaseManifest(manifest({ schemaVersion: 15 }), DEV) });
    expect(await d.svc.check()).toMatchObject({
      state: 'no_update',
      reason: 'database_newer_than_release',
    });
  });

  it('offline package: verified manifest + matching installer + publisher; anything else rejected', async () => {
    const h = harness();
    const dir = mkdtempSync(join(tmpdir(), 'pp-usb-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const good = join(dir, 'PharmaPro-POS-Setup-0.1.40-x64.exe');
    writeFileSync(good, INSTALLER);
    expect((await h.svc.verifyOfflinePackage(signReleaseManifest(manifest(), DEV), good)).ok).toBe(
      true,
    );
    const bad = join(dir, 'other.exe');
    writeFileSync(bad, Buffer.from('MZ modified installer bytes......'));
    expect((await h.svc.verifyOfflinePackage(signReleaseManifest(manifest(), DEV), bad)).ok).toBe(
      false,
    );
    expect((await h.svc.verifyOfflinePackage({ format: 'x' }, good)).ok).toBe(false);
    expect(h.events()).toEqual(['offline_verified', 'offline_rejected', 'offline_rejected']);
    expect(() => h.stateDb.prepare('DELETE FROM update_history').run()).toThrow(/append-only/);
  });

  it('maps Windows Authenticode answers', () => {
    expect(mapStatus('Valid', '')).toBe('valid');
    expect(mapStatus('NotSigned', '')).toBe('unsigned');
    expect(
      mapStatus(
        'UnknownError',
        'A certificate chain processed, but terminated in a root certificate which is not trusted by the trust provider.',
      ),
    ).toBe('untrusted_root');
    expect(mapStatus('HashMismatch', '')).toBe('invalid');
    expect(mapStatus('NotTrusted', '')).toBe('invalid');
  });

  it('refuses an otherwise signed installer for a different application or product version', async () => {
    for (const change of [{ productName: 'Other POS' }, { productVersion: '0.1.39' }]) {
      const h = harness({
        publisher: {
          status: 'untrusted_root',
          thumbprint: DEV_THUMB,
          subject: 'Dev',
          productName: 'PharmaPro POS',
          productVersion: '0.1.40',
          ...change,
        },
      });
      await h.svc.check();
      expect((await h.svc.download()).state).toBe('failed');
      expect(h.launched).toEqual([]);
    }
  });
  it('requires a live durable coordination lease and fails closed on LAN loss', async () => {
    const h = harness({ window: false });
    await h.svc.check();
    await h.svc.download();
    expect((await h.svc.install()).started).toBe(false);
    expect(h.launched).toEqual([]);
    const disconnected = harness({
      coordination: {
        verify: async () => {
          throw new Error('Main counter unreachable');
        },
      },
    });
    await disconnected.svc.check();
    await disconnected.svc.download();
    await expect(disconnected.svc.install()).rejects.toThrow(/unreachable/);
    expect(disconnected.launched).toEqual([]);
  });
  it('does not install a cached release after a newer paused manifest or after signed expiry', async () => {
    const h = harness();
    await h.svc.check();
    await h.svc.download();
    // A newer signed state, including an offline pause/withdrawal, invalidates the cached offer.
    const paused = signReleaseManifest(
      manifest({ sequence: 2, rollout: { percent: 0, paused: true, withdrawn: false } }),
      DEV,
    );
    expect((await h.svc.verifyOfflinePackage(paused, 'missing.exe')).ok).toBe(false);
    expect((await h.svc.install()).started).toBe(false);
    expect(h.launched).toEqual([]);
    let now = new Date('2026-11-02T12:00:00Z');
    const expired = harness({ now: () => now });
    await expired.svc.check();
    await expired.svc.download();
    now = new Date('2026-11-04T00:00:00Z');
    expect((await expired.svc.install()).started).toBe(false);
    expect(expired.launched).toEqual([]);
  });
});
