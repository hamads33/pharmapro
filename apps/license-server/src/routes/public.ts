import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { ReleaseService } from '../platform/releases';
import type { Pool } from '../db/pool';
import { LicenseError, REFUSAL_MESSAGES } from '../licensing/service';
import type { LicensingService } from '../licensing/service';
import { AttemptLimiter } from './attempt-limiter';

/**
 * Endpoints the pharmacy desktop calls (`/license/v1`). No customer data is returned except the
 * signed entitlement of the calling device. Unknown keys and unknown devices get the same
 * generic answers (no enumeration); failures are rate-limited per client address durably.
 */
const Refresh = z
  .object({
    licenseId: z.string().regex(/^lic_[A-Za-z0-9_-]{8,40}$/),
    deviceId: z.string().regex(/^dev_[0-9A-Z]{26}$/),
    at: z.string().max(40),
    appVersion: z
      .string()
      .regex(/^\d+\.\d+\.\d+$/)
      .max(40)
      .optional(),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();
const Transfer = z
  .object({ request: z.unknown(), reason: z.string().max(500).default('') })
  .strict();

export function registerPublicRoutes(
  app: FastifyInstance,
  deps: { pool: Pool | null; service: LicensingService | null; releases?: ReleaseService | null },
) {
  // Signed release manifest per channel (public: the signature, not the transport, is the trust).
  app.get('/updates/v1/manifest/:channel', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const channel = (request.params as { channel: string }).channel;
    if (!['internal', 'pilot', 'stable'].includes(channel))
      return reply.code(404).send({ error: 'not_found', message: 'Unknown channel.' });
    if (!deps.releases)
      return reply.code(503).send({ error: 'unavailable', message: 'Updates are not configured.' });
    const m = await deps.releases.currentManifest(channel as 'internal' | 'pilot' | 'stable');
    if (!m)
      return reply.code(404).send({ error: 'not_found', message: 'No release on this channel.' });
    return m;
  });

  const activationLimit = new AttemptLimiter(deps.pool, 'activation', 20, 15 * 60_000);
  const refreshLimit = new AttemptLimiter(deps.pool, 'refresh', 30, 15 * 60_000);
  const transferLimit = new AttemptLimiter(deps.pool, 'transfer', 5, 60 * 60_000);
  const unavailable = (reply: FastifyReply) =>
    reply.code(503).send({
      error: 'unavailable',
      message:
        'The licensing service is temporarily unavailable. Your licence keeps working; try again later.',
    });
  const limited = (reply: FastifyReply) =>
    reply.code(429).send({
      error: 'rate_limited',
      message: 'Too many attempts. Wait 15 minutes and try again.',
    });

  app.post('/license/v1/activate', { bodyLimit: 8192 }, async (request, reply) => {
    if (!deps.service) return unavailable(reply);
    if (await activationLimit.blocked(request.ip)) return limited(reply);
    const body = z.object({ request: z.unknown() }).strict().safeParse(request.body);
    const r = await deps.service.activate(body.success ? body.data.request : null, {
      channel: 'online',
      actor: { kind: 'device' },
      ip: request.ip,
    });
    if (r.ok) return { license: r.license };
    if (r.code !== 'device_limit' && r.code !== 'trial_used')
      await activationLimit.fail(request.ip);
    return reply
      .code(r.code === 'invalid_request' || r.code === 'invalid_key' ? 400 : 409)
      .send({ error: r.code, message: r.message });
  });

  app.post('/license/v1/refresh', { bodyLimit: 2048 }, async (request, reply) => {
    if (!deps.service) return unavailable(reply);
    if (await refreshLimit.blocked(request.ip)) return limited(reply);
    const body = Refresh.safeParse(request.body);
    if (!body.success) {
      await refreshLimit.fail(request.ip);
      return reply.code(400).send({ error: 'invalid_request', message: 'Invalid request.' });
    }
    try {
      return { license: await deps.service.refresh(body.data, request.ip) };
    } catch (e) {
      if (!(e instanceof LicenseError)) throw e;
      await refreshLimit.fail(request.ip);
      return reply.code(e.status).send({ error: e.code, message: e.message });
    }
  });

  app.post('/license/v1/transfer-request', { bodyLimit: 8192 }, async (request, reply) => {
    if (!deps.service) return unavailable(reply);
    if (await transferLimit.blocked(request.ip)) return limited(reply);
    const body = Transfer.safeParse(request.body);
    try {
      if (!body.success)
        throw new LicenseError(400, 'invalid_request', REFUSAL_MESSAGES.invalid_request);
      return await deps.service.requestTransfer(body.data.request, body.data.reason, request.ip);
    } catch (e) {
      if (!(e instanceof LicenseError)) throw e;
      await transferLimit.fail(request.ip);
      return reply.code(e.status).send({ error: e.code, message: e.message });
    }
  });
}
