import cors from '@fastify/cors';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { mfaKey } from './auth/totp';
import { VendorAuth } from './auth/vendor-auth';
import type { ScryptParams } from './auth/vendor-auth';
import type { LicenseConfig } from './config';
import { createPool } from './db/pool';
import type { Pool } from './db/pool';
import type pg from 'pg';
import { LicensingService } from './licensing/service';
import { assertActiveSigner, loadSignerFile, SignerError } from './licensing/signer';
import type { Signer } from './licensing/signer';
import { registerPublicRoutes } from './routes/public';
import { ephemeralSecret, registerVendorRoutes } from './routes/vendor';
import { PlatformService } from './platform/service';
import { ownerConnections } from './platform/owner-support';
import { ReleaseService, httpArtifactProbe } from './platform/releases';
import type { ArtifactProbe } from './platform/releases';

export const LICENSE_SERVER_VERSION = '0.1.0';

export interface BuildOptions {
  config: LicenseConfig;
  pool?: Pool | null;
  /** Inject the signing key (tests). Otherwise read from LICENSE_SIGNING_KEY_FILE. */
  signer?: Signer | null;
  /** Inject the RELEASE signing key (tests). Otherwise LICENSE_RELEASE_KEY_FILE. */
  releaseSigner?: Signer | null;
  /** Artifact storage check (tests inject a fake; null disables it). Default: https probe. */
  artifactProbe?: ArtifactProbe | null;
  scrypt?: ScryptParams;
  now?: () => Date;
}

export async function buildLicenseApp({
  config,
  pool,
  signer,
  releaseSigner,
  artifactProbe,
  scrypt,
  now,
}: BuildOptions): Promise<FastifyInstance> {
  // Signing keys are checked before anything else is built (configuration errors fail fast).
  const configuredSigner =
    signer !== undefined
      ? signer
      : config.LICENSE_SIGNING_KEY_FILE && config.LICENSE_SIGNING_KID
        ? loadSignerFile(config.LICENSE_SIGNING_KID, config.LICENSE_SIGNING_KEY_FILE)
        : null;
  const relSigner =
    releaseSigner !== undefined
      ? releaseSigner
      : config.LICENSE_RELEASE_KEY_FILE && config.LICENSE_RELEASE_KID
        ? loadSignerFile(config.LICENSE_RELEASE_KID, config.LICENSE_RELEASE_KEY_FILE)
        : null;
  // The release key must never be the licence key (separate trust, separate rotation).
  if (relSigner && configuredSigner && relSigner.publicKey === configuredSigner.publicKey)
    throw new Error('The release signing key must differ from the licence signing key.');

  const app = Fastify({
    logger:
      config.NODE_ENV === 'test'
        ? false
        : {
            level: config.LOG_LEVEL,
            // Licence keys, activation requests, passwords, codes and cookies never reach logs.
            redact: [
              'req.headers.cookie',
              'req.headers["x-csrf-token"]',
              'req.body',
              'res.headers["set-cookie"]',
            ],
          },
    disableRequestLogging: config.NODE_ENV === 'test',
    trustProxy: config.TRUST_PROXY,
  });
  const dbPool =
    pool !== undefined
      ? pool
      : config.LICENSE_DATABASE_URL
        ? createPool(config.LICENSE_DATABASE_URL)
        : null;
  const ownsPool = pool === undefined && dbPool !== null;

  const fileSigner = configuredSigner;
  const getSigner = async (db: pg.PoolClient) => {
    if (!fileSigner || !dbPool)
      throw new SignerError('No licence-signing key is configured on this server.');
    // Every time, on the signing transaction's connection: a key retired while the server runs
    // stops signing at once, and no second pool connection is needed under the row lock.
    await assertActiveSigner(db, fileSigner);
    return fileSigner;
  };

  const secret = config.LICENSE_SESSION_SECRET ?? ephemeralSecret();
  const key = mfaKey(config.LICENSE_MFA_KEY ?? `derived:${secret}`);
  const service = dbPool
    ? new LicensingService(dbPool, getSigner, {
        ...(now ? { now } : {}),
        ipKey: Buffer.from(`ip:${secret}`),
      })
    : null;
  const auth = dbPool
    ? new VendorAuth(dbPool, key, { ...(scrypt ? { scrypt } : {}), ...(now ? { now } : {}) })
    : null;

  await app.register(cors, {
    origin: config.LICENSE_ADMIN_ORIGINS,
    methods: ['GET', 'POST'],
    credentials: true,
    allowedHeaders: ['content-type', 'x-csrf-token', 'x-requested-with'],
  });
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('cross-origin-resource-policy', 'same-site');
    if (config.LICENSE_COOKIE_SECURE)
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof SignerError) {
      request.log.error({ err: error }, 'signing key problem');
      return reply.code(503).send({
        error: 'unavailable',
        message:
          'The licensing service is temporarily unavailable. Your licence keeps working; try again later.',
      });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500)
      return reply.code(status).send({ error: 'invalid_request', message: 'Invalid request.' });
    request.log.error({ err: error }, 'request failed');
    return reply
      .code(500)
      .send({ error: 'internal', message: 'Something went wrong. Nothing was changed.' });
  });

  app.get('/health', async (_request, reply) => {
    let database: 'ok' | 'down' | 'not_configured' = 'not_configured';
    if (dbPool)
      database = await dbPool.query('SELECT 1').then(
        () => 'ok' as const,
        () => 'down' as const,
      );
    const ok = database === 'ok';
    return reply.code(ok ? 200 : 503).send({
      status: ok ? 'ok' : 'degraded',
      version: LICENSE_SERVER_VERSION,
      database,
      signingKey: !!fileSigner,
    });
  });
  const releases = dbPool
    ? new ReleaseService(
        dbPool,
        relSigner,
        now,
        artifactProbe === undefined ? httpArtifactProbe : artifactProbe,
      )
    : null;
  registerPublicRoutes(app, { pool: dbPool, service, releases });
  registerVendorRoutes(app, {
    ownerConnections: ownerConnections(
      config.NODE_ENV === 'production' ? undefined : config.LICENSE_OWNER_CONNECTIONS,
    ),
    platform: dbPool ? new PlatformService(dbPool, now) : null,
    releases,
    pool: dbPool,
    auth,
    service,
    secret,
    secureCookie: config.LICENSE_COOKIE_SECURE,
    allowedOrigins: config.LICENSE_ADMIN_ORIGINS,
  });
  app.addHook('onClose', async () => {
    if (ownsPool) await dbPool?.end();
  });
  return app;
}
