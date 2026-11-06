import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { acceptFreshManifest, openUpdateDatabase } from './update-state';
import { loadUpdateConfig } from './update-config';
import type { ReleaseManifest } from '@pharmapro/licensing';

const clean: Array<() => void> = [];
afterEach(() => {
  for (const f of clean.splice(0).reverse()) f();
});
const NOW = new Date('2026-11-06T10:00:00Z');
const manifest = (extra: Partial<ReleaseManifest> = {}): ReleaseManifest => ({
  schema: 'pharmapro.release',
  v: 1,
  appId: 'pk.pharmapro.pos',
  kid: 'rel_dev_test',
  releaseId: 'rel_abcdefgh12',
  channel: 'internal',
  version: '0.1.40',
  minFromVersion: '0.1.0',
  schemaVersion: 19,
  protocol: { min: 1, max: 1 },
  artifact: {
    os: 'win32',
    arch: 'x64',
    file: 'PharmaPro-POS-Setup-0.1.40-x64.exe',
    url: 'https://example.test/0.1.40/setup.exe',
    sha512: 'A'.repeat(86) + '==',
    size: 10,
  },
  rollout: { percent: 100, paused: false, withdrawn: false },
  sequence: 5,
  publishedAt: '2026-11-06T09:00:00Z',
  expiresAt: '2026-11-07T09:00:00Z',
  notes: '',
  ...extra,
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pp-update-security-'));
  clean.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = openUpdateDatabase(join(dir, 'security.sqlite'));
  clean.push(() => db.close());
  return { db, dir };
}
describe('M7A durable update freshness', () => {
  it('does not reset corrupt or newer-version security state', () => {
    const t = fixture();
    t.db.exec('PRAGMA user_version=2');
    expect(() => openUpdateDatabase(join(t.dir, 'security.sqlite'))).toThrow(/newer/);
    const bad = join(t.dir, 'corrupt.sqlite');
    writeFileSync(bad, 'not a SQLite database');
    expect(() => openUpdateDatabase(bad)).toThrow();
    expect(readFileSync(bad, 'utf8')).toBe('not a SQLite database');
  });
  it('retains highest sequence across process reopen and rejects older or conflicting signed states', () => {
    const t = fixture();
    acceptFreshManifest(t.db, manifest(), NOW);
    const second = openUpdateDatabase(join(t.dir, 'security.sqlite'));
    clean.push(() => second.close());
    expect(() => acceptFreshManifest(second, manifest({ sequence: 4 }), NOW)).toThrow(/Stale/);
    expect(() =>
      acceptFreshManifest(second, manifest({ notes: 'changed same sequence' }), NOW),
    ).toThrow(/conflicting/);
    expect(() => acceptFreshManifest(second, manifest(), NOW)).not.toThrow();
    acceptFreshManifest(
      second,
      manifest({ sequence: 6, rollout: { percent: 0, paused: true, withdrawn: false } }),
      NOW,
    );
    expect(() => acceptFreshManifest(t.db, manifest(), NOW)).toThrow(/Stale/);
  });
  it('does not revive expired metadata after Windows clock rollback or process restart', () => {
    const t = fixture();
    acceptFreshManifest(t.db, manifest(), NOW);
    expect(() => acceptFreshManifest(t.db, manifest(), new Date('2026-11-08T10:00:00Z'))).toThrow(
      /expired/,
    );
    const second = openUpdateDatabase(join(t.dir, 'security.sqlite'));
    clean.push(() => second.close());
    expect(() => acceptFreshManifest(second, manifest(), NOW)).toThrow(/expired/);
  });
  it.each([
    { expiresAt: '2026-11-06T09:59:00Z' },
    { publishedAt: '2026-11-06T11:00:00Z' },
    { expiresAt: '2026-12-07T09:00:00Z' },
  ])('refuses expired, future-dated or excessive lifetime metadata: %o', (extra) => {
    const t = fixture();
    expect(() => acceptFreshManifest(t.db, manifest(extra), NOW)).toThrow();
  });
  it('isolates channel sequences while keeping one trusted time high-water mark', () => {
    const t = fixture();
    acceptFreshManifest(t.db, manifest(), NOW);
    expect(() =>
      acceptFreshManifest(t.db, manifest({ channel: 'pilot', sequence: 1 }), NOW),
    ).not.toThrow();
    expect(() =>
      acceptFreshManifest(
        t.db,
        manifest({ channel: 'pilot', sequence: 1 }),
        new Date('2026-11-09T00:00:00Z'),
      ),
    ).toThrow();
    expect(() => acceptFreshManifest(t.db, manifest(), NOW)).toThrow();
  });
  it('packaged builds ignore development trust environment, files and injected dev keys', () => {
    const read = vi.fn(() =>
      JSON.stringify({
        feedUrl: 'http://127.0.0.1:9000',
        releaseKeys: { rel_dev_test: 'A'.repeat(43) },
        publisherThumbprints: ['A'.repeat(40)],
      }),
    );
    const r = loadUpdateConfig(
      { PHARMAPRO_UPDATE_TRUST: 'development', PHARMAPRO_UPDATE_TRUST_FILE: 'dev.json' },
      '/tmp',
      read,
      true,
    );
    expect(r.config.mode).toBe('disabled');
    expect(r.config.trustedReleaseKeys).toEqual({});
    expect(read).not.toHaveBeenCalled();
  });
});
