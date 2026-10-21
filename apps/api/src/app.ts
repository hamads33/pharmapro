import cors from '@fastify/cors';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from './config';
import { createPool } from './db/pool';
import type { Pool } from './db/pool';
import { registerHealthRoutes } from './routes/health';
import { registerSyncRoutes } from './routes/sync';
import { ephemeralSecret, registerOwnerRoutes } from './routes/owner';
import type { ScryptParams } from './owner/auth';
import type { IngestHook } from './sync/service';

export const API_VERSION = '0.1.0';

export interface BuildOptions {
  config: AppConfig;
  /** Inject a pool (tests). Defaults to one created from DATABASE_URL, or none. */
  pool?: Pool | null;
  /** Test hook inside the sync ingestion transaction (simulates a crash mid-batch). */
  afterSyncEvent?: IngestHook;
  /** Faster password hashing in tests. */
  ownerScrypt?: ScryptParams;
  /** Fixed clock for reports (tests). */
  now?: () => Date;
}

export async function buildApp({
  config,
  pool,
  afterSyncEvent,
  ownerScrypt,
  now,
}: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      config.NODE_ENV === 'test'
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.body.pairingCode',
              'req.body.password',
            ],
          },
    disableRequestLogging: config.NODE_ENV === 'test',
    trustProxy: config.TRUST_PROXY,
  });

  const dbPool =
    pool !== undefined ? pool : config.DATABASE_URL ? createPool(config.DATABASE_URL) : null;
  const ownsPool = pool === undefined && dbPool !== null;

  // The owner dashboard sends its session cookie (credentials) and a request-marker header.
  await app.register(cors, {
    origin: config.CORS_ORIGINS,
    methods: ['GET', 'POST'],
    credentials: true,
    allowedHeaders: ['content-type', 'x-csrf-token', 'x-requested-with'],
  });
  registerHealthRoutes(app, {
    version: API_VERSION,
    pool: dbPool,
    dbTimeoutMs: config.DATABASE_HEALTH_TIMEOUT_MS,
    startedAt: Date.now(),
  });
  registerOwnerRoutes(app, {
    pool: dbPool,
    secret: config.OWNER_SESSION_SECRET ?? ephemeralSecret(),
    secureCookie: config.OWNER_COOKIE_SECURE,
    allowedOrigins: config.CORS_ORIGINS,
    cashierReports: config.OWNER_CASHIER_REPORTS,
    ...(ownerScrypt ? { scrypt: ownerScrypt } : {}),
    ...(now ? { now } : {}),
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
