import { describe, expect, it } from 'vitest';
import {
  ApiHealth,
  IPC_CHANNELS,
  IPC_RESULT_SCHEMAS,
  IntegrationState,
  LocalDatabaseStatus,
} from './index';

describe('IPC contract', () => {
  it('has a result schema for every channel and unique channel names', () => {
    expect(Object.keys(IPC_RESULT_SCHEMAS).sort()).toEqual(Object.keys(IPC_CHANNELS).sort());
    const names = Object.values(IPC_CHANNELS);
    expect(new Set(names).size).toBe(names.length);
  });

  it('offers no "connected" integration state that could be shown unverified', () => {
    expect(IntegrationState.options).not.toContain('connected');
  });

  it('rejects malformed database status payloads', () => {
    expect(LocalDatabaseStatus.safeParse({ state: 'ready' }).success).toBe(false);
    expect(
      LocalDatabaseStatus.safeParse({ state: 'error', path: null, message: 'Could not open' })
        .success,
    ).toBe(true);
  });
});

describe('API health contract', () => {
  it('cannot express a healthy database without a measured latency', () => {
    const base = {
      service: 'pharmapro-api',
      version: '0.0.0',
      status: 'ok',
      time: new Date().toISOString(),
      uptimeSeconds: 1,
      checks: { sync: { status: 'not_implemented', detail: 'M3' } },
    };
    expect(
      ApiHealth.safeParse({ ...base, checks: { ...base.checks, database: { status: 'up' } } })
        .success,
    ).toBe(false);
    expect(
      ApiHealth.safeParse({
        ...base,
        checks: { ...base.checks, database: { status: 'up', latencyMs: 2, schemaVersion: 1 } },
      }).success,
    ).toBe(true);
  });
});
