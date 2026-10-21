import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  EnrollRequest,
  ReconcileRequest,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  SYNC_SPEC_VERSION,
  SyncBatchRequest,
} from '@pharmapro/contracts';
import type { SyncErrorBody } from '@pharmapro/contracts';
import type { Pool } from '../db/pool';
import { parseBearer } from '../sync/crypto';
import { freshness, reconcile } from '../sync/reconcile';
import { SyncError, SyncService } from '../sync/service';
import type { DeviceRow, IngestHook } from '../sync/service';

/** Simple fixed-window limiter for pairing attempts (per client address and overall). */
class AttemptLimiter {
  private readonly hits = new Map<string, { n: number; until: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}
  blocked(key: string): boolean {
    const h = this.hits.get(key);
    return !!h && h.until > Date.now() && h.n >= this.max;
  }
  fail(key: string): void {
    const h = this.hits.get(key);
    if (!h || h.until <= Date.now())
      this.hits.set(key, { n: 1, until: Date.now() + this.windowMs });
    else h.n++;
  }
}

function sendError(reply: FastifyReply, error: SyncError) {
  const body: SyncErrorBody = { error: error.code, message: error.message, ...error.extra };
  return reply.code(error.status).send(body);
}

export interface SyncRouteDeps {
  pool: Pool | null;
  /** Test hook inside the ingestion transaction. */
  afterEvent?: IngestHook;
}

/**
 * Desktop → cloud sync endpoints (`/sync/v1`). Every device request is authenticated with the
 * device token; there is no endpoint that reads or writes arbitrary tables or files. The read-only
 * dashboard only sees `/sync/v1/status` (freshness, no business data).
 */
export function registerSyncRoutes(app: FastifyInstance, deps: SyncRouteDeps): void {
  const pairing = new AttemptLimiter(5, 15 * 60_000);
  const service = deps.pool ? new SyncService(deps.pool, { afterEvent: deps.afterEvent }) : null;

  const unavailable = (reply: FastifyReply) =>
    sendError(reply, new SyncError('unavailable', 503, 'The cloud database is not configured.'));

  const withDevice =
    (
      handler: (
        device: DeviceRow,
        request: FastifyRequest,
        reply: FastifyReply,
      ) => Promise<unknown>,
    ) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!service) return unavailable(reply);
      const bearer = parseBearer(request.headers.authorization);
      if (!bearer)
        return sendError(
          reply,
          new SyncError('unauthorized', 401, 'A device credential is required.'),
        );
      try {
        const device = await service.authenticate(bearer.deviceId, bearer.secret);
        return await handler(device, request, reply);
      } catch (error) {
        if (error instanceof SyncError) return sendError(reply, error);
        request.log.error({ err: error }, 'sync request failed');
        return sendError(
          reply,
          new SyncError('unavailable', 503, 'The cloud could not process the request. Try again.'),
        );
      }
    };

  const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
    const r = schema.safeParse(body);
    if (!r.success)
      throw new SyncError(
        'invalid_request',
        400,
        `Invalid request: ${r.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.') || 'body'} ${i.message}`)
          .join('; ')}`,
      );
    return r.data;
  };

  app.post('/sync/v1/enroll', { bodyLimit: 4096 }, async (request, reply) => {
    if (!service) return unavailable(reply);
    const ip = request.ip;
    if (pairing.blocked(ip) || pairing.blocked('*'))
      return sendError(
        reply,
        new SyncError('rate_limited', 429, 'Too many pairing attempts. Wait 15 minutes.'),
      );
    try {
      const input = parse(EnrollRequest, request.body);
      return await service.enroll(input);
    } catch (error) {
      if (error instanceof SyncError) {
        if (error.code === 'pairing_failed' || error.code === 'invalid_request') {
          pairing.fail(ip);
          pairing.fail('*');
        }
        return sendError(reply, error);
      }
      throw error;
    }
  });

  // Large bodies are refused by Fastify (413) before parsing.
  app.post(
    '/sync/v1/batches',
    { bodyLimit: SYNC_LIMITS.maxBatchBytes },
    withDevice(async (device, request) => {
      const raw = request.body as { protocol?: unknown; specVersion?: unknown } | null;
      // Version first, so an old or newer client gets "unsupported_version", not "invalid".
      if (
        raw &&
        typeof raw === 'object' &&
        ((typeof raw.protocol === 'number' && raw.protocol !== SYNC_PROTOCOL_VERSION) ||
          (typeof raw.specVersion === 'number' && raw.specVersion !== SYNC_SPEC_VERSION))
      )
        throw new SyncError(
          'unsupported_version',
          422,
          `This cloud service supports sync protocol ${SYNC_PROTOCOL_VERSION}, table spec ${SYNC_SPEC_VERSION}. Update the server or the desktop.`,
        );
      const batch = parse(SyncBatchRequest, request.body);
      return service!.ingest(device, batch);
    }),
  );

  app.get(
    '/sync/v1/device',
    withDevice(async (device) => service!.deviceState(device)),
  );

  app.post(
    '/sync/v1/rotate',
    { bodyLimit: 1024 },
    withDevice(async (device) => ({ token: await service!.rotate(device) })),
  );

  app.post(
    '/sync/v1/reconcile',
    { bodyLimit: 64 * 1024 },
    withDevice(async (device, request) => {
      const input = parse(ReconcileRequest, request.body);
      if (input.installationId !== device.installation_id)
        throw new SyncError(
          'installation_mismatch',
          409,
          'This device belongs to a different installation.',
        );
      return reconcile(deps.pool!, device, input.throughSeq, input.summary);
    }),
  );

  app.get('/sync/v1/status', async (_request, reply) => {
    if (!deps.pool) return unavailable(reply);
    reply.header('cache-control', 'no-store');
    return freshness(deps.pool);
  });
}
