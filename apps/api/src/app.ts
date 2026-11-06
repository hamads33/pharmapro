import cors from '@fastify/cors';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from './config';
import { createPool } from './db/pool';
import type { Pool } from './db/pool';
import { registerHealthRoutes } from './routes/health';
import { registerSyncRoutes } from './routes/sync';
import { mfaKey } from './owner/totp';
import { ephemeralSecret, registerOwnerRoutes } from './routes/owner';
import { registerSupportRoutes } from './routes/support';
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
              'req.headers["x-pharmapro-support-signature"]',
              'req.headers.cookie',
              'req.body.pairingCode',
              'req.body.password',
              'req.body.currentPassword',
              'req.body.newPassword',
              'req.body.token',
              'req.body.code',
              'req.body.challenge',
              'req.headers["x-csrf-token"]',
              'res.headers["set-cookie"]',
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
  // Security headers on every API response (JSON only: nothing here is meant to be framed,
  // sniffed or rendered as a page). HSTS only where cookies are Secure (HTTPS deployments).
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('cross-origin-resource-policy', 'same-site');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    if (config.OWNER_COOKIE_SECURE)
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
  });
  registerHealthRoutes(app, {
    version: API_VERSION,
    pool: dbPool,
    dbTimeoutMs: config.DATABASE_HEALTH_TIMEOUT_MS,
    startedAt: Date.now(),
  });
  const ownerSecret = config.OWNER_SESSION_SECRET ?? ephemeralSecret();
  registerOwnerRoutes(app, {
    pool: dbPool,
    secret: ownerSecret,
    // Development/tests without OWNER_MFA_KEY derive one (production requires its own key).
    mfaKey: mfaKey(config.OWNER_MFA_KEY ?? `derived:${ownerSecret}`),
    secureCookie: config.OWNER_COOKIE_SECURE,
    allowedOrigins: config.CORS_ORIGINS,
    cashierReports: config.OWNER_CASHIER_REPORTS,
    supportCustomerId:
      config.NODE_ENV !== 'production' && config.OWNER_SUPPORT_ENABLED === '1'
        ? config.OWNER_SUPPORT_CUSTOMER_ID
        : undefined,
    mfaRequired:
      (config.OWNER_MFA_REQUIRED ?? (config.NODE_ENV === 'production' ? '1' : '0')) === '1',
    ...(ownerScrypt ? { scrypt: ownerScrypt } : {}),
    ...(now ? { now } : {}),
  });
  registerSyncRoutes(app, {
    pool: dbPool,
    ...(afterSyncEvent ? { afterEvent: afterSyncEvent } : {}),
  });
  registerSupportRoutes(app, {
    pool: dbPool,
    enabled: config.NODE_ENV !== 'production' && config.OWNER_SUPPORT_ENABLED === '1',
    secret: config.OWNER_SUPPORT_SECRET,
    customerId: config.OWNER_SUPPORT_CUSTOMER_ID,
  });

  app.addHook('onClose', async () => {
    if (ownsPool) await dbPool?.end();
  });
  return app;
}
