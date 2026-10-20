import { IPC_METHODS, IPC_SCHEMAS, fieldErrorsFrom } from '@pharmapro/contracts';
import type {
  IpcMethod,
  IpcParsedInput,
  IpcResponse,
  IpcResult,
  SessionUser,
} from '@pharmapro/contracts';
import { AppError } from './errors';

export interface HandlerContext {
  /** Current session as known by the main process; never taken from the renderer. */
  session: SessionUser | null;
  now: Date;
}

export type IpcHandlers = {
  [M in IpcMethod]: (
    input: IpcParsedInput<M>,
    ctx: HandlerContext,
  ) => IpcResult<M> | Promise<IpcResult<M>>;
};

/** The subset of Electron's ipcMain/IpcMainInvokeEvent we rely on (keeps this unit-testable). */
export interface IpcMainLike {
  handle(channel: string, listener: (event: InvokeEventLike, ...args: unknown[]) => unknown): void;
}
export interface InvokeEventLike {
  senderFrame: { url: string } | null;
}

export interface DispatchOptions {
  sessions: { current(): SessionUser | null };
  now: () => Date;
}

export class UntrustedSenderError extends Error {
  override name = 'UntrustedSenderError';
}

const fail = (
  code: AppError['code'],
  message: string,
  fieldErrors?: Record<string, string>,
): IpcResponse<never> => ({
  ok: false,
  error: fieldErrors ? { code, message, fieldErrors } : { code, message },
});

/**
 * Validates arguments, enforces the method's access level against the main-process session,
 * runs the handler and validates its result. Expected failures become plain-language errors;
 * unexpected ones are logged and reported generically (UX-11).
 */
export async function dispatch<M extends IpcMethod>(
  method: M,
  args: unknown[],
  handlers: IpcHandlers,
  options: DispatchOptions,
): Promise<IpcResponse<IpcResult<M>>> {
  try {
    if (args.length > 1) return fail('VALIDATION', 'Unexpected arguments.');
    const parsed = IPC_SCHEMAS[method].input.safeParse(args[0]);
    if (!parsed.success)
      return fail(
        'VALIDATION',
        'Please correct the highlighted fields.',
        fieldErrorsFrom(parsed.error),
      );

    const session = options.sessions.current();
    const access = IPC_METHODS[method].access;
    if (access !== 'public' && !session)
      return fail('UNAUTHENTICATED', 'Please sign in to continue.');
    if (access === 'admin' && session?.role !== 'admin')
      return fail('FORBIDDEN', 'Only an administrator can do this.');

    const handler = handlers[method] as (input: unknown, ctx: HandlerContext) => unknown;
    const result = await handler(parsed.data, { session, now: options.now() });
    return { ok: true, data: IPC_SCHEMAS[method].output.parse(result) as IpcResult<M> };
  } catch (error) {
    if (error instanceof AppError) return fail(error.code, error.message, error.fieldErrors);
    console.error(`[ipc] ${method} failed:`, error);
    return fail('INTERNAL', 'Something went wrong and nothing was saved. Please try again.');
  }
}

/** Registers exactly the contract's channels. Calls from any other frame are rejected outright. */
export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  handlers: IpcHandlers,
  isTrustedUrl: (url: string) => boolean,
  options: DispatchOptions,
): void {
  for (const method of Object.keys(IPC_METHODS) as IpcMethod[]) {
    const channel = IPC_METHODS[method].channel;
    ipcMain.handle(channel, async (event, ...args) => {
      const url = event.senderFrame?.url ?? '';
      if (!isTrustedUrl(url))
        throw new UntrustedSenderError(`Rejected IPC ${channel} from ${url || 'unknown frame'}`);
      return dispatch(method, args, handlers, options);
    });
  }
}

/** Narrows a handler context to a signed-in actor (access level already enforced by dispatch). */
export function actorOf(ctx: HandlerContext): SessionUser {
  if (!ctx.session) throw new AppError('UNAUTHENTICATED', 'Please sign in to continue.');
  return ctx.session;
}
