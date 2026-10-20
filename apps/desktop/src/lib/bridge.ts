import { IPC_RESULT_SCHEMAS } from '@pharmapro/contracts';
import type { IpcMethod, IpcResult, PharmacyBridge } from '@pharmapro/contracts';

declare global {
  interface Window {
    /** Exposed by the preload script. Absent when the renderer runs outside Electron. */
    pharmacy?: PharmacyBridge;
  }
}

export class BridgeUnavailableError extends Error {
  override name = 'BridgeUnavailableError';
}

/** Calls a main-process method and validates the response against the shared contract. */
export async function callMain<M extends IpcMethod>(method: M): Promise<IpcResult<M>> {
  const bridge = window.pharmacy;
  if (!bridge) throw new BridgeUnavailableError('Desktop services are unavailable in this window.');
  const result = await bridge[method]();
  return IPC_RESULT_SCHEMAS[method].parse(result) as IpcResult<M>;
}
