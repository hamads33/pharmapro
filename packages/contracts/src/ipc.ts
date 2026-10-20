import { z } from 'zod';
import type { IpcMethod } from './channels';
import { IntegrationState } from './status';

/**
 * Desktop IPC contract. The renderer can call ONLY these methods (PRD §8 process isolation).
 * Each entry: channel name -> zod schema of the result. M0 methods are read-only.
 */
export const AppInfo = z.object({
  appName: z.string(),
  appVersion: z.string(),
  electronVersion: z.string(),
  platform: z.string(),
  isPackaged: z.boolean(),
  milestone: z.literal('M0'),
});
export type AppInfo = z.infer<typeof AppInfo>;

export const LocalDatabaseStatus = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    /** Absolute path under the OS user-data folder. */
    path: z.string(),
    schemaVersion: z.number().int().nonnegative(),
    appliedMigrations: z.array(
      z.object({ version: z.number().int(), name: z.string(), appliedAt: z.string() }),
    ),
    journalMode: z.string(),
    foreignKeys: z.boolean(),
    sqliteVersion: z.string(),
  }),
  z.object({
    state: z.literal('error'),
    path: z.string().nullable(),
    /** Plain-language message, never a stack trace (UX-11). */
    message: z.string(),
  }),
]);
export type LocalDatabaseStatus = z.infer<typeof LocalDatabaseStatus>;

export const DeviceStatus = z.object({
  printer: z.object({ state: IntegrationState, label: z.string(), detail: z.string() }),
  scanner: z.object({ state: IntegrationState, label: z.string(), detail: z.string() }),
});
export type DeviceStatus = z.infer<typeof DeviceStatus>;

export const SyncStatus = z.object({
  state: IntegrationState,
  /** Pending outbox events; null until the outbox exists (M3). Never a made-up zero. */
  pendingEvents: z.number().int().nonnegative().nullable(),
  lastSuccessAt: z.string().nullable(),
  lastError: z.string().nullable(),
  detail: z.string(),
});
export type SyncStatus = z.infer<typeof SyncStatus>;

export const IPC_RESULT_SCHEMAS = {
  getAppInfo: AppInfo,
  getDatabaseStatus: LocalDatabaseStatus,
  getDeviceStatus: DeviceStatus,
  getSyncStatus: SyncStatus,
} as const satisfies Record<IpcMethod, z.ZodType>;

export type IpcResult<M extends IpcMethod> = z.infer<(typeof IPC_RESULT_SCHEMAS)[M]>;

/** The exact surface exposed on `window.pharmacy`. */
export type PharmacyBridge = { [M in IpcMethod]: () => Promise<IpcResult<M>> };
