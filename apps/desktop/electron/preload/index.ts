import { contextBridge, ipcRenderer } from 'electron';
import { IPC_METHODS } from '@pharmapro/contracts/channels';
import type { IpcMethod, PharmacyBridge } from '@pharmapro/contracts';

/**
 * The ONLY surface the renderer gets: one function per contract method, each forwarding at most
 * one structured-clonable input. The main process validates the input and enforces access.
 * No ipcRenderer, no generic invoke and no Node APIs are exposed.
 */
export function createBridge(
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>,
): PharmacyBridge {
  const entries = (Object.keys(IPC_METHODS) as IpcMethod[]).map((method) => [
    method,
    (input?: unknown) =>
      input === undefined
        ? invoke(IPC_METHODS[method].channel)
        : invoke(IPC_METHODS[method].channel, input),
  ]);
  return Object.freeze(Object.fromEntries(entries)) as PharmacyBridge;
}

contextBridge.exposeInMainWorld(
  'pharmacy',
  createBridge((channel, ...args) => ipcRenderer.invoke(channel, ...args)),
);
