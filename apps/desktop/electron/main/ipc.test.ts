import { IPC_CHANNELS } from '@pharmapro/contracts';
import { describe, expect, it } from 'vitest';
import type { IpcHandlers, InvokeEventLike, IpcMainLike } from './ipc';
import { registerIpcHandlers } from './ipc';
import { createTrustedUrlCheck } from './security';
import { getDeviceStatus } from './services/devices';
import { getSyncStatus } from './services/sync';

type Listener = (event: InvokeEventLike, ...args: unknown[]) => unknown;

function setup(overrides: Partial<IpcHandlers> = {}) {
  const registered = new Map<string, Listener>();
  const ipcMain: IpcMainLike = { handle: (channel, listener) => registered.set(channel, listener) };
  const handlers: IpcHandlers = {
    getAppInfo: () => ({
      appName: 'PharmaPro POS',
      appVersion: '0.0.0',
      electronVersion: '38.8.6',
      platform: 'win32',
      isPackaged: false,
      milestone: 'M0',
    }),
    getDatabaseStatus: () => ({ state: 'error', path: null, message: 'not started' }),
    getDeviceStatus,
    getSyncStatus,
    ...overrides,
  };
  registerIpcHandlers(ipcMain, handlers, createTrustedUrlCheck('http://localhost:5173'));
  return registered;
}

const trusted: InvokeEventLike = { senderFrame: { url: 'http://localhost:5173/' } };

describe('IPC registration', () => {
  it('registers exactly the contract channels and nothing else', () => {
    expect([...setup().keys()].sort()).toEqual(Object.values(IPC_CHANNELS).sort());
  });

  it('serves validated results to the app renderer', async () => {
    const result = await setup().get(IPC_CHANNELS.getSyncStatus)?.(trusted);
    expect(result).toMatchObject({ state: 'not_configured', pendingEvents: null });
  });

  it('rejects calls from untrusted frames', async () => {
    const listener = setup().get(IPC_CHANNELS.getAppInfo);
    await expect(listener?.({ senderFrame: { url: 'https://evil.example/' } })).rejects.toThrow(
      /Rejected IPC/,
    );
    await expect(listener?.({ senderFrame: null })).rejects.toThrow(/Rejected IPC/);
  });

  it('rejects unexpected arguments', async () => {
    await expect(setup().get(IPC_CHANNELS.getAppInfo)?.(trusted, 'DROP TABLE')).rejects.toThrow(
      /no arguments/,
    );
  });

  it('refuses to return results that break the contract', async () => {
    const registered = setup({
      // @ts-expect-error deliberately invalid to prove runtime validation
      getSyncStatus: () => ({ state: 'connected' }),
    });
    await expect(registered.get(IPC_CHANNELS.getSyncStatus)?.(trusted)).rejects.toThrow();
  });
});

describe('honest device and sync status', () => {
  it('never reports unproven hardware or cloud as ready', () => {
    const devices = getDeviceStatus();
    expect(devices.printer.state).toBe('not_configured');
    expect(devices.scanner.state).not.toBe('ready');
    expect(getSyncStatus().state).toBe('not_configured');
  });
});

describe('trusted URL check', () => {
  it('accepts the packaged renderer file and the dev server only', () => {
    const packaged = createTrustedUrlCheck(undefined);
    expect(
      packaged('file:///C:/Program%20Files/PharmaPro/resources/app/out/renderer/index.html'),
    ).toBe(true);
    expect(packaged('file:///C:/Users/x/Downloads/evil.html')).toBe(false);
    expect(packaged('http://localhost:5173/')).toBe(false);
    expect(createTrustedUrlCheck('http://localhost:5173')('http://localhost:5173/#x')).toBe(true);
    expect(packaged('not a url')).toBe(false);
  });
});
