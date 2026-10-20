/**
 * IPC channel names, kept free of runtime dependencies so the sandboxed preload can import
 * them without bundling validators.
 */
export const IPC_CHANNELS = {
  getAppInfo: 'app:get-info',
  getDatabaseStatus: 'db:get-status',
  getDeviceStatus: 'devices:get-status',
  getSyncStatus: 'sync:get-status',
} as const;

export type IpcMethod = keyof typeof IPC_CHANNELS;
