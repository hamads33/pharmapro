import { describe, expect, it } from 'vitest';
import { loadUpdateConfig } from './update-config';

const KEY = 'A'.repeat(43);
const good = {
  feedUrl: 'https://license.dev.example.test/',
  releaseKeys: { rel_dev_2026a: KEY },
  publisherThumbprints: ['ab'.repeat(20)],
};
const load = (env: Record<string, string>, file: unknown) =>
  loadUpdateConfig(env, '/tmp/u', () => JSON.stringify(file), false);
const DEV = { PHARMAPRO_UPDATE_TRUST: 'development', PHARMAPRO_UPDATE_TRUST_FILE: 'x.json' };

describe('update trust configuration (isolated development trust)', () => {
  it('customer builds: disabled with no trusted release key at all', () => {
    const { config, warning } = load({}, good);
    expect(config.mode).toBe('disabled');
    expect(config.trustedReleaseKeys).toEqual({});
    expect(warning).toBeNull();
  });
  it('development trust only with the explicit flag AND a valid public trust file', () => {
    const { config, warning } = load(DEV, good);
    expect(config).toMatchObject({
      mode: 'development',
      feedUrl: 'https://license.dev.example.test',
      trustedReleaseKeys: { rel_dev_2026a: KEY },
      publisher: { thumbprints: ['AB'.repeat(20)], requireTrustedRoot: false },
    });
    expect(warning).toMatch(/DEVELOPMENT/);
    expect(load({ PHARMAPRO_UPDATE_TRUST: 'development' }, good).config.mode).toBe('disabled');
  });
  it('rejects production-looking kids, private keys, extra fields and plain http', () => {
    for (const bad of [
      { ...good, releaseKeys: { rel_prod_1: KEY } },
      { ...good, privateKeyPem: '-----BEGIN PRIVATE KEY-----' },
      { ...good, feedUrl: 'http://updates.example.test' },
      { ...good, publisherThumbprints: [] },
      { ...good, releaseKeys: { rel_dev_x: 'short' } },
    ])
      expect(load(DEV, bad).config.mode).toBe('disabled');
    expect(load(DEV, { ...good, feedUrl: 'http://127.0.0.1:8787' }).config.mode).toBe(
      'development',
    );
  });
});
