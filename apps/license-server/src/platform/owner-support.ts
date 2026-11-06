import { createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LicenseError } from '../licensing/service';
const Connections = z.record(
  z.string(),
  z
    .object({
      url: z
        .url()
        .refine(
          (s) => s.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(s),
          'Use https or a local loopback URL',
        ),
      installationId: z.string().min(1).max(100),
      secret: z.string().min(32),
    })
    .strict(),
);
export function ownerConnections(value: string | undefined) {
  if (!value) return {};
  return Connections.parse(JSON.parse(value));
}
export async function ownerSupportRead(
  connections: ReturnType<typeof ownerConnections>,
  customerId: string,
  input: {
    grantId?: string;
    operatorId: string;
    operatorName: string;
    ownerId?: string;
    reason: string;
    action: 'accounts' | 'overview' | 'request';
    scopes?: Array<'accounts' | 'overview'>;
    minutes?: number;
  },
) {
  const connection = Object.hasOwn(connections, customerId) ? connections[customerId] : undefined;
  if (!connection)
    throw new LicenseError(
      409,
      'not_connected',
      'Owner support is not connected for this customer. Configure its owner API connection on the server first.',
    );
  const payload = {
    customerId,
    installationId: connection.installationId,
    ...input,
    expiresAt: Date.now() + 30_000,
    nonce: randomUUID(),
  };
  const body = JSON.stringify(payload);
  let response: Response;
  try {
    response = await fetch(`${connection.url}/owner/v1/support/read`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-pharmapro-support-signature': createHmac('sha256', connection.secret)
          .update(body)
          .digest('hex'),
      },
      body,
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
  } catch {
    throw new LicenseError(503, 'unreachable', 'The customer owner API could not be reached.');
  }
  if (!response.ok)
    throw new LicenseError(
      response.status === 403 ? 403 : response.status === 404 ? 404 : 503,
      'support_refused',
      'The owner API refused support. Check the owner grant, operator, scope, expiry and installation binding.',
    );
  return response.json() as Promise<Record<string, unknown>>;
}
