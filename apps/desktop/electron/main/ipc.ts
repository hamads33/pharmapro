import { IPC_CHANNELS, IPC_RESULT_SCHEMAS } from '@pharmapro/contracts';
import type { IpcMethod, IpcResult } from '@pharmapro/contracts';

export type IpcHandlers = { [M in IpcMethod]: () => IpcResult<M> | Promise<IpcResult<M>> };

/** The subset of Electron's ipcMain/IpcMainInvokeEvent we rely on (keeps this unit-testable). */
export interface IpcMainLike {
  handle(channel: string, listener: (event: InvokeEventLike, ...args: unknown[]) => unknown): void;
}
export interface InvokeEventLike {
  senderFrame: { url: string } | null;
}

export class UntrustedSenderError extends Error {
  override name = 'UntrustedSenderError';
}

/**
 * Registers exactly the methods in the shared contract. Every call checks the sender frame is
 * the app's own renderer, rejects unexpected arguments and validates the result shape.
 */
export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  handlers: IpcHandlers,
  isTrustedUrl: (url: string) => boolean,
): void {
  for (const method of Object.keys(IPC_CHANNELS) as IpcMethod[]) {
    const channel = IPC_CHANNELS[method];
    const schema = IPC_RESULT_SCHEMAS[method];
    ipcMain.handle(channel, async (event, ...args) => {
      const url = event.senderFrame?.url ?? '';
      if (!isTrustedUrl(url))
        throw new UntrustedSenderError(`Rejected IPC ${channel} from ${url || 'unknown frame'}`);
      if (args.length > 0) throw new TypeError(`IPC ${channel} takes no arguments`);
      const result = await handlers[method]();
      return schema.parse(result);
    });
  }
}
