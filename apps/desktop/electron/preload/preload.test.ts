import { IPC_METHODS } from '@pharmapro/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const exposed = new Map<string, unknown>();
const invoke = vi.fn(async (channel: string, ..._args: unknown[]) => ({ channel }));

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (key: string, api: unknown) => exposed.set(key, api) },
  ipcRenderer: { invoke: (channel: string, ...args: unknown[]) => invoke(channel, ...args) },
}));

describe('preload bridge', () => {
  beforeEach(async () => {
    exposed.clear();
    invoke.mockClear();
    vi.resetModules();
    await import('./index');
  });

  it('exposes a single frozen `pharmacy` object with only contract methods', () => {
    expect([...exposed.keys()]).toEqual(['pharmacy']);
    const bridge = exposed.get('pharmacy') as Record<string, unknown>;
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(bridge).sort()).toEqual(Object.keys(IPC_METHODS).sort());
    expect(bridge).not.toHaveProperty('invoke');
    expect(bridge).not.toHaveProperty('ipcRenderer');
  });

  it('forwards at most one input to the method channel', async () => {
    const bridge = exposed.get('pharmacy') as Record<
      string,
      (...args: unknown[]) => Promise<unknown>
    >;
    await bridge['getDatabaseStatus']?.();
    expect(invoke).toHaveBeenLastCalledWith(IPC_METHODS.getDatabaseStatus.channel);
    await bridge['checkoutLookup']?.({ query: 'para' }, 'extra', { evil: true });
    expect(invoke).toHaveBeenLastCalledWith(IPC_METHODS.checkoutLookup.channel, { query: 'para' });
  });
});
