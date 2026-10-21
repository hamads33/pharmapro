import { z } from 'zod';
import { CloudSyncFreshness } from './sync';

/** GET /health. Database status is reported truthfully, including "not_configured". */
export const DatabaseHealth = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_configured'), detail: z.string() }),
  z.object({
    status: z.literal('up'),
    latencyMs: z.number().nonnegative(),
    schemaVersion: z.number().int().nullable(),
  }),
  z.object({ status: z.literal('down'), detail: z.string() }),
]);
export type DatabaseHealth = z.infer<typeof DatabaseHealth>;

export const ApiHealth = z.object({
  service: z.literal('pharmapro-api'),
  version: z.string(),
  /** "ok" only when every configured dependency is up. "degraded" if DB is unconfigured/down. */
  status: z.enum(['ok', 'degraded']),
  time: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  checks: z.object({
    database: DatabaseHealth,
    /** Freshness of synced business data (M3A); never claims data is current when it may not be. */
    sync: z.union([
      z.object({ status: z.literal('not_configured'), detail: z.string() }),
      CloudSyncFreshness,
    ]),
  }),
});
export type ApiHealth = z.infer<typeof ApiHealth>;
