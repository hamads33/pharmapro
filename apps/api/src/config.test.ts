import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config';

describe('loadConfig', () => {
  it('applies safe local defaults', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      HOST: '127.0.0.1',
      PORT: 4000,
      CORS_ORIGINS: ['http://localhost:5174'],
    });
    expect(c.DATABASE_URL).toBeUndefined();
  });

  it('treats an empty DATABASE_URL as not configured', () => {
    expect(loadConfig({ DATABASE_URL: '  ' }).DATABASE_URL).toBeUndefined();
  });

  it('rejects invalid values with variable names but without echoing secrets', () => {
    const secret = 'mysql://admin:SuperSecret@db';
    try {
      loadConfig({ PORT: 'abc', DATABASE_URL: secret, CORS_ORIGINS: 'not a url' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as Error).message;
      expect(message).toMatch(/PORT/);
      expect(message).toMatch(/DATABASE_URL/);
      expect(message).toMatch(/CORS_ORIGINS/);
      expect(message).not.toContain('SuperSecret');
    }
  });

  it('requires a database in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL: required/);
  });
});
