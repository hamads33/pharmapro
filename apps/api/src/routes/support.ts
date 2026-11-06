import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { Pool } from '../db/pool';
import { ConsentError, SupportConsent } from '../owner/support-consent';
import { OwnerReports, karachiToday } from '../owner/reports';
const Common = z
  .object({
    installationId: z.string().min(1).max(100),
    customerId: z.string().min(1).max(80),
    operatorId: z.uuid(),
    operatorName: z.string().min(1).max(200),
    reason: z.string().trim().min(5).max(500),
    expiresAt: z.number().int(),
    nonce: z.uuid(),
  })
  .strict();
const Input = z.discriminatedUnion('action', [
  Common.extend({
    action: z.enum(['accounts', 'overview']),
    grantId: z.uuid(),
    ownerId: z.uuid().optional(),
  }),
  Common.extend({
    action: z.literal('request'),
    scopes: z
      .array(z.enum(['accounts', 'overview']))
      .min(1)
      .max(2),
    minutes: z.number().int().min(5).max(60),
  }),
]);
export function registerSupportRoutes(
  app: FastifyInstance,
  o: { pool: Pool | null; enabled?: boolean; secret?: string; customerId?: string },
) {
  app.post('/owner/v1/support/read', { bodyLimit: 4096 }, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    if (!o.enabled || !o.pool || !o.secret || !o.customerId)
      return reply.code(503).send({ message: 'Owner support access is not configured.' });
    const parsed = Input.safeParse(req.body);
    if (!parsed.success) {
      await new SupportConsent(o.pool, o.customerId).audit(
        'access.denied',
        null,
        null,
        null,
        'Malformed support request refused.',
      );
      return reply.code(400).send({ message: 'Invalid support request.' });
    }
    const b = parsed.data;
    const received = Buffer.from(String(req.headers['x-pharmapro-support-signature'] ?? ''), 'hex');
    const expected = createHmac('sha256', o.secret).update(JSON.stringify(req.body)).digest();
    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected) ||
      b.customerId !== o.customerId ||
      b.expiresAt <= Date.now() ||
      b.expiresAt > Date.now() + 60_000
    ) {
      await new SupportConsent(o.pool, o.customerId).audit(
        'access.denied',
        null,
        null,
        null,
        'Service signature, tenant or request lifetime refused.',
      );
      return reply.code(403).send({ message: 'Support request refused.' });
    }
    const used = await o.pool.query(
      'INSERT INTO owner_support_requests(nonce,expires_at) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING nonce',
      [b.nonce, new Date(b.expiresAt)],
    );
    if (!used.rowCount) {
      await new SupportConsent(o.pool, o.customerId).audit(
        'access.denied',
        null,
        null,
        null,
        'Replayed support request refused.',
      );
      return reply.code(403).send({ message: 'Support request already used.' });
    }
    await o.pool.query(
      "DELETE FROM owner_support_requests WHERE expires_at < now() - interval '5 minutes'",
    );
    const consent = new SupportConsent(o.pool, o.customerId);
    try {
      if (b.action === 'request') return await consent.request(b);
      return await consent.read(b, async (owner) => {
        if (b.action === 'accounts') return { accounts: [owner] };
        const to = karachiToday();
        const from = new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86400000)
          .toISOString()
          .slice(0, 10);
        return { owner, from, to, overview: await new OwnerReports(o.pool!).overview(from, to) };
      });
    } catch (e) {
      if (e instanceof ConsentError) {
        if (b.action === 'request')
          await consent.audit(
            'request.denied',
            null,
            null,
            b.operatorId,
            'Support request refused.',
          );
        return reply.code(403).send({ message: e.message });
      }
      throw e;
    }
  });
}
