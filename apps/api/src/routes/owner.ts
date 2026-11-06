import { ConsentError, GrantInput, SupportConsent } from '../owner/support-consent';
import { z as supportZ } from 'zod';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { owner as O } from '@pharmapro/contracts';
import type { Pool } from '../db/pool';
import { AttemptLimiter } from './attempt-limiter';
import { OwnerAuth, OwnerAuthError, SESSION_ABSOLUTE_MS, csrfFor } from '../owner/auth';
import type { OwnerAccount, ScryptParams } from '../owner/auth';
import { OwnerReports } from '../owner/reports';

export const OWNER_COOKIE = 'pp_owner';

function cookieValue(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === OWNER_COOKIE) return v.join('=');
  }
  return null;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of r.error.issues) fieldErrors[i.path.join('.') || 'query'] ??= i.message;
    throw new HttpError(
      400,
      'invalid_request',
      Object.values(fieldErrors)[0] ?? 'Invalid request',
      fieldErrors,
    );
  }
  return r.data;
}

/** Validates from/to with the shared range rules (valid dates, order, maximum span). */
function range<T extends { from: string; to: string }>(input: T): T {
  parse(O.DateRangeQuery, { from: input.from, to: input.to });
  return input;
}

export interface OwnerRouteDeps {
  pool: Pool | null;
  secret: string;
  /** mfaKey(OWNER_MFA_KEY): encrypts TOTP secrets, keys recovery-code hashes. */
  mfaKey?: Buffer;
  secureCookie: boolean;
  allowedOrigins: string[];
  cashierReports: boolean;
  supportCustomerId?: string;
  /** Q-70: every owner must have two-step verification before seeing any report. */
  mfaRequired?: boolean;
  scrypt?: ScryptParams;
  now?: () => Date;
}

/**
 * Owner dashboard API (`/owner/v1`). Every report is GET and read-only; the only POST routes are
 * sign-in, sign-out and password changes. No endpoint can change stock or financial records.
 */
export function registerOwnerRoutes(app: FastifyInstance, deps: OwnerRouteDeps): void {
  const auth = deps.pool
    ? new OwnerAuth(deps.pool, deps.scrypt, deps.mfaKey ?? null, deps.now)
    : null;
  const reports = deps.pool
    ? new OwnerReports(deps.pool, {
        cashierReports: deps.cashierReports,
        ...(deps.now ? { now: deps.now } : {}),
      })
    : null;
  const loginLimiter = new AttemptLimiter(deps.pool, 'owner_login', 10, 15 * 60_000);
  // Per network address; each account also locks after 5 wrong codes.
  const mfaLimiter = new AttemptLimiter(deps.pool, 'owner_mfa', 30, 15 * 60_000);
  const tokenLimiter = new AttemptLimiter(deps.pool, 'owner_token', 10, 15 * 60_000);

  const setCookie = (reply: FastifyReply, value: string, maxAgeSeconds: number) =>
    reply.header(
      'set-cookie',
      `${OWNER_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${deps.secureCookie ? '; Secure' : ''}`,
    );

  const me = async (account: OwnerAccount, sessionValue: string): Promise<O.OwnerMe> => ({
    account,
    csrfToken: csrfFor(sessionValue, deps.secret),
    features: { cashierReports: deps.cashierReports, mfaRequired: !!deps.mfaRequired },
    mfa: await auth!.mfaStatus(account.id),
  });

  /** Constant-time check of the per-session anti-forgery token. */
  const checkCsrf = (request: FastifyRequest, sessionValue: string) => {
    const sent = Buffer.from(String(request.headers['x-csrf-token'] ?? ''));
    const expected = Buffer.from(csrfFor(sessionValue, deps.secret));
    if (sent.length !== expected.length || !timingSafeEqual(sent, expected))
      throw new HttpError(403, 'csrf', 'Invalid request token.');
  };

  /** State-changing requests: allowed origin (if sent) and a header a cross-site form cannot set. */
  const checkPostOrigin = (request: FastifyRequest) => {
    const origin = request.headers.origin;
    if (origin && !deps.allowedOrigins.includes(origin))
      throw new HttpError(403, 'csrf', 'Requests from this site are not allowed.');
    if (request.headers['x-requested-with'] !== 'pharmapro-dashboard')
      throw new HttpError(403, 'csrf', 'Missing request header.');
  };

  const session = async (request: FastifyRequest) => {
    if (!auth) throw new HttpError(503, 'unavailable', 'The cloud database is not configured.');
    const value = cookieValue(request.headers.cookie);
    const s = value ? await auth.session(value) : null;
    if (!s || !value) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
    return { ...s, value };
  };

  const handle =
    (fn: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header('cache-control', 'no-store');
      try {
        return await fn(request, reply);
      } catch (error) {
        if (error instanceof HttpError)
          return reply.code(error.status).send({
            error: error.code,
            message: error.message,
            ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
          });
        if (error instanceof OwnerAuthError)
          return reply.code(error.status).send({ error: error.code, message: error.message });
        request.log.error({ err: error }, 'owner request failed');
        return reply
          .code(500)
          .send({ error: 'internal', message: 'The report could not be prepared. Try again.' });
      }
    };

  /** GET report: authenticated, read only. */
  const report = (path: string, fn: (request: FastifyRequest) => Promise<unknown>) =>
    app.get(
      path,
      handle(async (request) => {
        const s = await session(request);
        if (deps.mfaRequired && !s.mfaEnabled)
          throw new HttpError(
            403,
            'mfa_enrollment_required',
            'Set up two-step verification (Account) before viewing reports.',
          );
        const out = await fn(request);
        if (out === null) throw new HttpError(404, 'not_found', 'Not found.');
        return out;
      }),
    );

  // Support consent is owner-controlled account security, never a vendor bypass.
  const consentSession = async (request: FastifyRequest, write = false) => {
    if (!deps.supportCustomerId || !deps.pool)
      throw new HttpError(503, 'disabled', 'Operational support is disabled.');
    const s = await session(request);
    if (!s.mfaEnabled)
      throw new HttpError(403, 'mfa_required', 'Two-step verification is required.');
    if (write) {
      checkPostOrigin(request);
      checkCsrf(request, s.value);
    }
    return s;
  };
  app.get(
    '/owner/v1/auth/support/grants',
    handle(async (request) => {
      const s = await consentSession(request);
      return new SupportConsent(deps.pool!, deps.supportCustomerId!).list(s.account.id);
    }),
  );
  app.post(
    '/owner/v1/auth/support/grants',
    { bodyLimit: 2048 },
    handle(async (request) => {
      const s = await consentSession(request, true);
      try {
        return await new SupportConsent(deps.pool!, deps.supportCustomerId!).create(
          s.account.id,
          s.idHash,
          parse(GrantInput, request.body),
        );
      } catch (e) {
        if (e instanceof ConsentError) {
          await new SupportConsent(deps.pool!, deps.supportCustomerId!).audit(
            'grant.denied',
            null,
            s.account.id,
            null,
            'Owner support approval refused.',
          );
          throw new HttpError(403, 'consent_refused', e.message);
        }
        throw e;
      }
    }),
  );
  app.post(
    '/owner/v1/auth/support/revoke',
    { bodyLimit: 1024 },
    handle(async (request) => {
      const s = await consentSession(request, true);
      const b = parse(supportZ.object({ grantId: supportZ.uuid() }).strict(), request.body);
      try {
        await new SupportConsent(deps.pool!, deps.supportCustomerId!).revoke(
          s.account.id,
          b.grantId,
        );
      } catch (e) {
        if (e instanceof ConsentError) throw new HttpError(403, 'consent_refused', e.message);
        throw e;
      }
      return { ok: true };
    }),
  );

  // ---- authentication ------------------------------------------------------------------------

  app.post(
    '/owner/v1/auth/login',
    { bodyLimit: 4096 },
    handle(async (request, reply) => {
      checkPostOrigin(request);
      if (!auth) throw new HttpError(503, 'unavailable', 'The cloud database is not configured.');
      const ip = request.ip;
      if (await loginLimiter.blocked(ip))
        throw new HttpError(
          429,
          'rate_limited',
          'Too many sign-in attempts from this network. Try again in 15 minutes.',
        );
      const input = parse(O.LoginInput, request.body);
      try {
        const r = await auth.login(input.email, input.password, {
          ip,
          userAgent: request.headers['user-agent'] ?? null,
        });
        if (r.mfaRequired)
          return {
            mfaRequired: true,
            challenge: r.challenge,
            expiresAt: r.expiresAt.toISOString(),
          };
        setCookie(reply, r.sessionValue, Math.floor(SESSION_ABSOLUTE_MS / 1000));
        return me(r.account, r.sessionValue);
      } catch (error) {
        if (error instanceof OwnerAuthError) await loginLimiter.fail(ip);
        throw error;
      }
    }),
  );

  app.post(
    '/owner/v1/auth/logout',
    { bodyLimit: 1024 },
    handle(async (request, reply) => {
      checkPostOrigin(request);
      const s = await session(request);
      checkCsrf(request, s.value);
      await auth!.logout(s.idHash, s.account.id, request.ip);
      setCookie(reply, '', 0);
      return { ok: true };
    }),
  );

  app.post(
    '/owner/v1/auth/password-token',
    { bodyLimit: 4096 },
    handle(async (request) => {
      checkPostOrigin(request);
      if (!auth) throw new HttpError(503, 'unavailable', 'The cloud database is not configured.');
      if (await tokenLimiter.blocked(request.ip))
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.');
      const input = parse(O.PasswordTokenInput, request.body);
      try {
        await auth.usePasswordToken(input.token, input.password, request.ip);
      } catch (error) {
        if (error instanceof OwnerAuthError && error.code === 'invalid_token')
          await tokenLimiter.fail(request.ip);
        throw error;
      }
      return { ok: true };
    }),
  );

  app.post(
    '/owner/v1/auth/change-password',
    { bodyLimit: 4096 },
    handle(async (request) => {
      checkPostOrigin(request);
      const s = await session(request);
      checkCsrf(request, s.value);
      const input = parse(O.ChangePasswordInput, request.body);
      await auth!.changePassword(
        s.account,
        s.idHash,
        input.currentPassword,
        input.newPassword,
        request.ip,
        input.code,
      );
      return { ok: true };
    }),
  );

  // ---- two-step verification -------------------------------------------------------------------

  app.post(
    '/owner/v1/auth/mfa/verify',
    { bodyLimit: 2048 },
    handle(async (request, reply) => {
      checkPostOrigin(request);
      if (!auth) throw new HttpError(503, 'unavailable', 'The cloud database is not configured.');
      if (await mfaLimiter.blocked(request.ip))
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.');
      const input = parse(O.MfaVerifyInput, request.body);
      try {
        const r = await auth.completeMfa(input.challenge, input.code, {
          ip: request.ip,
          userAgent: request.headers['user-agent'] ?? null,
        });
        setCookie(reply, r.sessionValue, Math.floor(SESSION_ABSOLUTE_MS / 1000));
        return me(r.account, r.sessionValue);
      } catch (error) {
        if (error instanceof OwnerAuthError) await mfaLimiter.fail(request.ip);
        throw error;
      }
    }),
  );

  /** POST with a session and the anti-forgery token. */
  const sessionPost = (
    path: string,
    fn: (request: FastifyRequest, s: Awaited<ReturnType<typeof session>>) => Promise<unknown>,
  ) =>
    app.post(
      path,
      { bodyLimit: 2048 },
      handle(async (request) => {
        checkPostOrigin(request);
        const s = await session(request);
        checkCsrf(request, s.value);
        return fn(request, s);
      }),
    );

  sessionPost('/owner/v1/auth/mfa/setup', async (request, s): Promise<O.MfaSetup> => {
    const input = parse(O.MfaSetupInput, request.body);
    return auth!.mfaSetup(s.account, input.password, request.ip);
  });
  sessionPost('/owner/v1/auth/mfa/enable', async (request, s): Promise<O.RecoveryCodes> => {
    const input = parse(O.MfaEnableInput, request.body);
    return auth!.mfaEnable(s.account, s.idHash, input.code, request.ip);
  });
  sessionPost('/owner/v1/auth/mfa/disable', async (request, s) => {
    const input = parse(O.MfaReauthInput, request.body);
    await auth!.mfaDisable(
      s.account,
      s.idHash,
      input.password,
      input.code,
      request.ip,
      !!deps.mfaRequired,
    );
    return { ok: true };
  });
  sessionPost('/owner/v1/auth/mfa/recovery-codes', async (request, s): Promise<O.RecoveryCodes> => {
    const input = parse(O.MfaReauthInput, request.body);
    return auth!.regenerateRecoveryCodes(s.account, input.password, input.code, request.ip);
  });

  app.get(
    '/owner/v1/auth/me',
    handle(async (request) => {
      const s = await session(request);
      return me(s.account, s.value);
    }),
  );

  // ---- reports (GET, read only) --------------------------------------------------------------

  const R = () => reports!;
  report('/owner/v1/overview', async (r) => {
    const q = range(parse(O.DateRangeQuery, r.query));
    return R().overview(q.from, q.to);
  });
  report('/owner/v1/sales', async (r) => R().sales(range(parse(O.SalesListQuery, r.query))));
  report('/owner/v1/sales/:id', async (r) =>
    R().sale((r.params as { id: string }).id.slice(0, 64)),
  );
  report('/owner/v1/reports/series', async (r) => {
    const q = range(parse(O.SeriesQuery, r.query));
    if (q.granularity === 'day' && (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 > 400)
      throw new HttpError(
        400,
        'invalid_request',
        'Daily totals cover at most 400 days; use weeks or months.',
        {
          granularity: 'Use weeks or months for long ranges',
        },
      );
    return R().series(q.from, q.to, q.granularity);
  });
  report('/owner/v1/reports/top-medicines', async (r) => {
    const q = range(parse(O.TopMedicinesQuery, r.query));
    return { ...(await R().status()), items: await R().topMedicines(q.from, q.to, q.by, q.limit) };
  });
  report('/owner/v1/reports/cashiers', async (r) => {
    if (!deps.cashierReports)
      throw new HttpError(
        403,
        'not_enabled',
        'Cashier reports are switched off until the owner approves them (Q-50).',
      );
    const q = range(parse(O.DateRangeQuery, r.query));
    return { ...(await R().status()), items: await R().cashiers(q.from, q.to) };
  });
  report('/owner/v1/inventory/products', async (r) => ({
    ...(await R().status()),
    ...(await R().products(parse(O.ProductsQuery, r.query))),
  }));
  report('/owner/v1/inventory/products/:id', async (r) =>
    R().product((r.params as { id: string }).id.slice(0, 64)),
  );
  report('/owner/v1/inventory/batches', async (r) => ({
    ...(await R().status()),
    ...(await R().batches(parse(O.BatchesQuery, r.query))),
  }));
  report('/owner/v1/inventory/movements', async (r) =>
    R().movements(range(parse(O.MovementsQuery, r.query))),
  );
  report('/owner/v1/purchases', async (r) =>
    R().purchases(range(parse(O.PurchasesQuery, r.query))),
  );
  report('/owner/v1/purchases/:id', async (r) =>
    R().purchase((r.params as { id: string }).id.slice(0, 64)),
  );
  report('/owner/v1/suppliers', async () => ({ items: await R().suppliers() }));
  report('/owner/v1/returns', async (r) => R().returns(range(parse(O.ReturnsQuery, r.query))));
  report('/owner/v1/returns/:id', async (r) =>
    R().return((r.params as { id: string }).id.slice(0, 64)),
  );
  report('/owner/v1/quarantine', async (r) => R().quarantine(parse(O.QuarantineQuery, r.query)));
  report('/owner/v1/sync', async () => R().sync());
}

/** Development/test only: a per-process CSRF key when none is configured. */
export const ephemeralSecret = () => randomBytes(32).toString('base64url');
