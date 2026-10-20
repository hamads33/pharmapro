import type { IpcError, IpcInput, IpcMethod, IpcResponse, IpcResult } from '@pharmapro/contracts';

declare global {
  interface Window {
    /** Exposed by the preload script. Absent when the renderer runs outside Electron. */
    pharmacy?: Record<string, (input?: unknown) => Promise<unknown>>;
  }
}

export class IpcCallError extends Error {
  override name = 'IpcCallError';
  constructor(readonly error: IpcError) {
    super(error.message);
  }
}

type Args<M extends IpcMethod> = IpcInput<M> extends undefined ? [] : [IpcInput<M>];

/**
 * Calls a main-process method. Always resolves to the envelope; never throws for expected
 * failures (validation, permission), so forms can show field errors.
 */
export async function call<M extends IpcMethod>(
  method: M,
  ...args: Args<M>
): Promise<IpcResponse<IpcResult<M>>> {
  const bridge = window.pharmacy;
  if (!bridge?.[method]) {
    return {
      ok: false,
      error: { code: 'UNAVAILABLE', message: 'Desktop services are unavailable in this window.' },
    };
  }
  try {
    return (await bridge[method](args[0])) as IpcResponse<IpcResult<M>>;
  } catch {
    return {
      ok: false,
      error: { code: 'INTERNAL', message: 'The desktop service did not respond.' },
    };
  }
}

/** Like `call`, but throws IpcCallError on failure (for loaders that just show an error state). */
export async function fetchData<M extends IpcMethod>(
  method: M,
  ...args: Args<M>
): Promise<IpcResult<M>> {
  const r = await call(method, ...args);
  if (!r.ok) throw new IpcCallError(r.error);
  return r.data;
}
