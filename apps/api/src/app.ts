import cors from '@fastify/cors';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from './config';
import { createPool } from './db/pool';
import type { Pool } from './db/pool';
import { registerHealthRoutes } from './routes/health';
import { registerSyncRoutes } from './routes/sync';
import type { IngestHook } from './sync/service';

export const API_VERSION = '0.1.0';

export interface BuildOptions {
  config: AppConfig;
  /** Inject a pool (tests). Defaults to one created from DATABASE_URL, or none. */
  pool?: Pool | null;
  /** Test hook inside the sync ingestion transaction (simulates a crash mid-batch). */
  afterSyncEvent?: IngestHook;
}

export async function buildApp({
  config,
  pool,
  afterSyncEvent,
}: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      config.NODE_ENV === 'test'
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: ['req.headers.authorization', 'req.body.pairingCode'],
          },
    disableRequestLogging: config.NODE_ENV === 'test',
    trustProxy: config.TRUST_PROXY,
  });

  const dbPool =
    pool !== undefined ? pool : config.DATABASE_URL ? createPool(config.DATABASE_URL) : null;
  const ownsPool = pool === undefined && dbPool !== null;

  await app.register(cors, { origin: config.CORS_ORIGINS, methods: ['GET'] });
  registerHealthRoutes(app, {
    version: API_VERSION,
    pool: dbPool,
    dbTimeoutMs: config.DATABASE_HEALTH_TIMEOUT_MS,
    startedAt: Date.now(),
  });
  registerSyncRoutes(app, {
    pool: dbPool,
    ...(afterSyncEvent ? { afterEvent: afterSyncEvent } : {}),
  });

  app.addHook('onClose', async () => {
    if (ownsPool) await dbPool?.end();
  });
  return app;
}
