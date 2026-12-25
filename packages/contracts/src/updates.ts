import { z } from 'zod';

export const MaintenanceControlInput = z
  .object({
    token: z.uuid().optional(),
    minutes: z.number().int().min(5).max(240).optional(),
    version: z
      .string()
      .regex(/^\d+\.\d+\.\d+$/)
      .optional(),
  })
  .strict();

/** Settings › Updates. Unsigned pilot builds have no production update trust. */
export const UpdatesView = z.object({
  mode: z.enum(['disabled', 'development', 'production']),
  state: z.enum(['disabled', 'idle', 'no_update', 'available', 'downloading', 'ready', 'failed']),
  detail: z.string().nullable(),
  currentVersion: z.string(),
  channel: z.string(),
  role: z.enum(['main', 'client', 'standalone']),
  offered: z
    .object({
      version: z.string(),
      channel: z.string(),
      notes: z.string(),
      size: z.number(),
      rolloutPercent: z.number(),
    })
    .nullable(),
  progress: z.object({ received: z.number(), total: z.number() }).nullable(),
  publisher: z.string().nullable(),
  blockers: z.array(z.string()),
  /** Open maintenance window end (ISO), or null. */
  windowUntil: z.string().nullable(),
  history: z.array(
    z.object({
      at: z.string(),
      event: z.string(),
      version: z.string().nullable(),
      channel: z.string().nullable(),
      detail: z.string().nullable(),
    }),
  ),
});
export type UpdatesView = z.infer<typeof UpdatesView>;

export const InstallUpdateResult = z.object({ started: z.boolean(), reasons: z.array(z.string()) });
export type InstallUpdateResult = z.infer<typeof InstallUpdateResult>;

export const OfflineUpdateResult = z.object({
  ok: z.boolean(),
  detail: z.string(),
  version: z.string().nullable(),
});
export type OfflineUpdateResult = z.infer<typeof OfflineUpdateResult>;

export const MaintenanceWindowInput = z.object({ minutes: z.number().int().min(5).max(240) });
export type MaintenanceWindowInput = z.infer<typeof MaintenanceWindowInput>;
