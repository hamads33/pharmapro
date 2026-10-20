import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS } from '@pharmapro/contracts/channels';
import type { IpcMethod, PharmacyBridge } from '@pharmapro/contracts';

/**
 * The ONLY surface the renderer gets: one zero-argument function per contract method.
 * No ipcRenderer, no generic invoke, no Node APIs are exposed.
 */
export function createBridge(invoke: (channel: string) => Promise<unknown>): PharmacyBridge {
  const entries = (Object.keys(IPC_CHANNELS) as IpcMethod[]).map((method) => [
    method,
    () => invoke(IPC_CHANNELS[method]),
  ]);
  return Object.freeze(Object.fromEntries(entries)) as PharmacyBridge;
}

contextBridge.exposeInMainWorld(
  'pharmacy',
  createBridge((channel) => ipcRenderer.invoke(channel)),
);
