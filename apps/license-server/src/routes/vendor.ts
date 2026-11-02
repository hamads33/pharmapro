import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { LicenseType } from '@pharmapro/licensing';
import type { Pool } from '../db/pool';
import { VendorAuthError, csrfFor, SESSION_ABSOLUTE_MS } from '../auth/vendor-auth';
import type { VendorAdmin, VendorAuth } from '../auth/vendor-auth';
import { can, permissionsOf, ROLE_LABELS, VENDOR_ROLES } from '../auth/permissions';
import type { Permission } from '../auth/permissions';
import { LicenseError } from '../licensing/service';
import type { Actor, LicensingService } from '../licensing/service';
import { AttemptLimiter } from './attempt-limiter';
import type { PlatformService } from '../platform/service';
import type { ReleaseService } from '../platform/releases';

export const VENDOR_COOKIE = 'pp_vendor';
export const ephemeralSecret = () => randomBytes(48).toString('base64url');

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const text = (max: number) => z.string().trim().max(max);
const CustomerBody = z
  .object({
    businessName: z.string().trim().min(1).max(200),
    contactName: text(120).default(''),
    phone: text(40).default(''),
    email: text(200).default(''),
    city: text(80).default(''),
    address: text(400).default(''),
  })
  .strict();
const iso = z.iso.datetime();
const IssueBody = z
  .object({
    customerId: z.string().max(64),
    type: LicenseType,
    validFrom: iso.optional(),
    expiresAt: iso.optional(),
    durationDays: z.number().int().min(1).max(3660).optional(),
    maxDevices: z.number().int().min(1).max(1000).default(1),
    maxBranches: z.number().int().min(1).max(1000).default(1),
    reason: text(500).default(''),
  })
  .strict();
const Reason = z.string().trim().min(3).max(500);

function cookieValue(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === VENDOR_COOKIE) return v.join('=');
  }
  return null;
}

export interface VendorRouteDeps {
  pool: Pool | null;
  auth: VendorAuth | null;
  service: LicensingService | null;
  platform?: PlatformService | null;
  releases?: ReleaseService | null;
  secret: string;
  secureCookie: boolean;
  allowedOrigins: string[];
}

export function registerVendorRoutes(app: FastifyInstance, deps: VendorRouteDeps) {
  const loginLimit = new AttemptLimiter(deps.pool, 'vendor_login', 10, 15 * 60_000);
  const mfaLimit = new AttemptLimiter(deps.pool, 'vendor_mfa', 20, 15 * 60_000);
  const tokenLimit = new AttemptLimiter(deps.pool, 'vendor_token', 10, 15 * 60_000);

  const setCookie = (reply: FastifyReply, value: string, maxAge: number) =>
    reply.header(
      'set-cookie',
      `${VENDOR_COOKIE}=${value}; Path=/vendor/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${deps.secureCookie ? '; Secure' : ''}`,
    );

  /** Every state-changing request: same-origin, marked as an XHR, and (if signed in) CSRF token. */
  function checkPost(request: FastifyRequest, sessionValue: string | null) {
    const origin = request.headers.origin;
    if (!origin || !deps.allowedOrigins.includes(origin))
      throw new HttpError(403, 'csrf', 'Request refused.');
    if (request.headers['x-requested-with'] !== 'pharmapro-license-admin')
      throw new HttpError(403, 'csrf', 'Request refused.');
    if (sessionValue && request.headers['x-csrf-token'] !== csrfFor(sessionValue, deps.secret))
      throw new HttpError(403, 'csrf', 'Request refused. Reload the page.');
  }

  async function sessionOf(request: FastifyRequest, need: 'full' | 'mfa_setup' = 'full') {
    if (!deps.auth)
      throw new HttpError(503, 'unavailable', 'The licensing database is not configured.');
    const value = cookieValue(request.headers.cookie);
    const s = await deps.auth.session(value);
    if (
      !s ||
      (need === 'full' && s.scope !== 'full') ||
      (need === 'mfa_setup' && s.scope !== 'mfa_setup')
    )
      throw new HttpError(401, 'unauthenticated', 'Sign in again.');
    return { ...s, value: value! };
  }

  function allow(admin: VendorAdmin, what: Permission) {
    if (!can(admin.role, what))
      throw new HttpError(403, 'forbidden', 'Your role does not allow this.');
  }
  const actor = (a: VendorAdmin): Actor & { kind: 'vendor' } => ({
    kind: 'vendor',
    adminId: a.id,
    role: a.role,
  });
  const service = () => {
    if (!deps.service)
      throw new HttpError(503, 'unavailable', 'The licensing service is not configured.');
    return deps.service;
  };
  function parse<T>(schema: z.ZodType<T>, body: unknown): T {
    const r = schema.safeParse(body);
    if (!r.success)
      throw new HttpError(400, 'invalid_request', r.error.issues[0]?.message ?? 'Invalid request.');
    return r.data;
  }

  const handle =
    (fn: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header('cache-control', 'no-store');
      try {
        return await fn(request, reply);
      } catch (e) {
        if (e instanceof HttpError || e instanceof VendorAuthError || e instanceof LicenseError)
          return reply.code(e.status).send({ error: e.code, message: e.message });
        request.log.error({ err: e }, 'vendor request failed');
        return reply
          .code(500)
          .send({ error: 'internal', message: 'Something went wrong. Nothing was changed.' });
      }
    };

  const me = (admin: VendorAdmin, value: string, scope: string) => ({
    admin,
    scope,
    roleLabel: ROLE_LABELS[admin.role],
    permissions: scope === 'full' ? permissionsOf(admin.role) : [],
    csrfToken: csrfFor(value, deps.secret),
  });

  // --- authentication -------------------------------------------------------------------------
  app.post(
    '/vendor/v1/auth/login',
    { bodyLimit: 2048 },
    handle(async (request, reply) => {
      checkPost(request, null);
      if (!deps.auth) throw new HttpError(503, 'unavailable', 'Not configured.');
      if (await loginLimit.blocked(request.ip))
        throw new HttpError(
          429,
          'rate_limited',
          'Too many sign-in attempts. Try again in 15 minutes.',
        );
      const b = parse(
        z.object({ email: z.string().max(200), password: z.string().max(256) }).strict(),
        request.body,
      );
      try {
        const r = await deps.auth.login(b.email, b.password);
        if (r.kind === 'mfa') return { mfaRequired: true, challenge: r.challenge };
        setCookie(reply, r.session, 15 * 60);
        return { mfaSetupRequired: true, csrfToken: csrfFor(r.session, deps.secret) };
      } catch (e) {
        if (e instanceof VendorAuthError) await loginLimit.fail(request.ip);
        throw e;
      }
    }),
  );

  app.post(
    '/vendor/v1/auth/mfa/verify',
    { bodyLimit: 1024 },
    handle(async (request, reply) => {
      checkPost(request, null);
      if (!deps.auth) throw new HttpError(503, 'unavailable', 'Not configured.');
      if (await mfaLimit.blocked(request.ip))
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.');
      const b = parse(
        z.object({ challenge: z.string().max(100), code: z.string().max(12) }).strict(),
        request.body,
      );
      try {
        const r = await deps.auth.verifyMfa(b.challenge, b.code);
        setCookie(reply, r.session, SESSION_ABSOLUTE_MS / 1000);
        return me(r.admin, r.session, 'full');
      } catch (e) {
        if (e instanceof VendorAuthError) await mfaLimit.fail(request.ip);
        throw e;
      }
    }),
  );

  app.post(
    '/vendor/v1/auth/mfa/setup',
    handle(async (request) => {
      const s = await sessionOf(request, 'mfa_setup');
      checkPost(request, s.value);
      return deps.auth!.mfaSetupStart(s.admin.id);
    }),
  );

  app.post(
    '/vendor/v1/auth/mfa/setup/confirm',
    { bodyLimit: 1024 },
    handle(async (request, reply) => {
      const s = await sessionOf(request, 'mfa_setup');
      checkPost(request, s.value);
      if (await mfaLimit.blocked(request.ip))
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.');
      const b = parse(z.object({ code: z.string().max(12) }).strict(), request.body);
      try {
        const r = await deps.auth!.mfaSetupConfirm(s.admin.id, s.value, b.code);
        setCookie(reply, r.session, SESSION_ABSOLUTE_MS / 1000);
        return me(s.admin, r.session, 'full');
      } catch (e) {
        if (e instanceof VendorAuthError) await mfaLimit.fail(request.ip);
        throw e;
      }
    }),
  );

  app.post(
    '/vendor/v1/auth/password-token',
    { bodyLimit: 2048 },
    handle(async (request) => {
      checkPost(request, null);
      if (!deps.auth) throw new HttpError(503, 'unavailable', 'Not configured.');
      if (await tokenLimit.blocked(request.ip))
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.');
      const b = parse(
        z.object({ token: z.string().max(100), password: z.string().max(256) }).strict(),
        request.body,
      );
      try {
        await deps.auth.usePasswordToken(b.token, b.password);
      } catch (e) {
        if (e instanceof VendorAuthError && e.code === 'invalid_token')
          await tokenLimit.fail(request.ip);
        throw e;
      }
      return { ok: true };
    }),
  );

  app.post(
    '/vendor/v1/auth/logout',
    handle(async (request, reply) => {
      const value = cookieValue(request.headers.cookie);
      checkPost(request, value);
      if (value && deps.auth) await deps.auth.logout(value);
      setCookie(reply, '', 0);
      return { ok: true };
    }),
  );

  app.get(
    '/vendor/v1/auth/me',
    handle(async (request) => {
      if (!deps.auth) throw new HttpError(503, 'unavailable', 'Not configured.');
      const value = cookieValue(request.headers.cookie);
      const s = await deps.auth.session(value);
      if (!s) throw new HttpError(401, 'unauthenticated', 'Sign in.');
      return me(s.admin, value!, s.scope);
    }),
  );

  // --- customers ------------------------------------------------------------------------------
  app.get(
    '/vendor/v1/customers',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'platform.read');
      const q = parse(
        z.object({
          q: z.string().max(100).optional(),
          status: z.enum(['active', 'suspended', 'archived']).optional(),
          expiring: z.coerce.number().int().min(0).max(365).optional(),
        }),
        request.query,
      );
      return {
        customers: await service().listCustomers({
          ...(q.q ? { q: q.q } : {}),
          ...(q.status ? { status: q.status } : {}),
          ...(q.expiring !== undefined ? { expiringWithinDays: q.expiring } : {}),
        }),
      };
    }),
  );
  app.post(
    '/vendor/v1/customers',
    { bodyLimit: 8192 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'customers.manage');
      return service().createCustomer(actor(s.admin), parse(CustomerBody, request.body));
    }),
  );
  app.get(
    '/vendor/v1/customers/:id',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'platform.read');
      return service().getCustomer((request.params as { id: string }).id);
    }),
  );
  app.post(
    '/vendor/v1/customers/:id',
    { bodyLimit: 8192 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'customers.manage');
      const b = parse(CustomerBody, request.body);
      return service().updateCustomer(actor(s.admin), (request.params as { id: string }).id, b);
    }),
  );
  app.post(
    '/vendor/v1/customers/:id/notes',
    { bodyLimit: 8192 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'notes.write');
      const b = parse(
        z.object({ body: z.string().trim().min(1).max(4000) }).strict(),
        request.body,
      );
      await service().addNote(actor(s.admin), (request.params as { id: string }).id, b.body);
      return { ok: true };
    }),
  );

  // --- licences -------------------------------------------------------------------------------
  app.post(
    '/vendor/v1/licenses',
    { bodyLimit: 4096 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'licenses.manage');
      return service().issueLicense(actor(s.admin), parse(IssueBody, request.body));
    }),
  );
  app.get(
    '/vendor/v1/licenses/:id',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'platform.read');
      return service().getLicense((request.params as { id: string }).id);
    }),
  );
  app.post(
    '/vendor/v1/licenses/:id/renew',
    { bodyLimit: 2048 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'licenses.manage');
      const b = parse(
        z
          .object({
            expiresAt: iso.optional(),
            extendDays: z.number().int().min(1).max(3660).optional(),
            reason: Reason,
          })
          .strict(),
        request.body,
      );
      if (!b.expiresAt && !b.extendDays)
        throw new HttpError(400, 'invalid_request', 'Give a new end date or a number of days.');
      return service().renew(actor(s.admin), (request.params as { id: string }).id, b);
    }),
  );
  app.post(
    '/vendor/v1/licenses/:id/convert',
    { bodyLimit: 2048 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'licenses.manage');
      const b = parse(
        z
          .object({
            type: LicenseType,
            expiresAt: iso.optional(),
            durationDays: z.number().int().min(1).max(3660).optional(),
            reason: Reason,
          })
          .strict(),
        request.body,
      );
      return service().convert(actor(s.admin), (request.params as { id: string }).id, b);
    }),
  );
  app.post(
    '/vendor/v1/licenses/:id/status',
    { bodyLimit: 2048 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'licenses.manage');
      const b = parse(
        z.object({ status: z.enum(['active', 'suspended', 'revoked']), reason: Reason }).strict(),
        request.body,
      );
      return service().setStatus(
        actor(s.admin),
        (request.params as { id: string }).id,
        b.status,
        b.reason,
      );
    }),
  );
  app.post(
    '/vendor/v1/licenses/:id/terms',
    { bodyLimit: 2048 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'licenses.manage');
      const b = parse(
        z
          .object({
            maxDevices: z.number().int().min(1).max(1000),
            maxBranches: z.number().int().min(1).max(1000),
            reason: Reason,
          })
          .strict(),
        request.body,
      );
      return service().changeTerms(actor(s.admin), (request.params as { id: string }).id, b);
    }),
  );

  // --- computers, offline activation, transfers ------------------------------------------------
  app.post(
    '/vendor/v1/installations/:id/release',
    { bodyLimit: 2048 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'devices.manage');
      const b = parse(z.object({ reason: Reason, identityCheck: Reason }).strict(), request.body);
      await service().releaseInstallation(
        actor(s.admin),
        (request.params as { id: string }).id,
        b.reason,
        b.identityCheck,
      );
      return { ok: true };
    }),
  );
  app.post(
    '/vendor/v1/installations/:id/entitlement',
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'devices.manage');
      return {
        license: await service().entitlementFor(
          actor(s.admin),
          (request.params as { id: string }).id,
        ),
      };
    }),
  );
  app.post(
    '/vendor/v1/offline-activations',
    { bodyLimit: 8192 },
    handle(async (request, reply) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'licenses.manage');
      const b = parse(
        z
          .object({ request: z.string().max(6000), licenseId: z.string().max(64).optional() })
          .strict(),
        request.body,
      );
      const r = await service().offlineActivate(actor(s.admin), b.request, b.licenseId);
      if (!r.ok) return reply.code(409).send({ error: r.code, message: r.message });
      return { license: r.license, reused: r.reused };
    }),
  );
  app.get(
    '/vendor/v1/transfers',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'platform.read');
      const q = parse(
        z.object({ status: z.enum(['requested', 'approved', 'rejected']).optional() }),
        request.query,
      );
      return { transfers: await service().listTransfers(q.status) };
    }),
  );
  app.post(
    '/vendor/v1/transfers/:id/decision',
    { bodyLimit: 2048 },
    handle(async (request) => {
      const s = await sessionOf(request);
      checkPost(request, s.value);
      allow(s.admin, 'devices.manage');
      const b = parse(
        z
          .object({
            approve: z.boolean(),
            identityCheck: Reason,
            releaseInstallationId: z.string().max(64).optional(),
          })
          .strict(),
        request.body,
      );
      await service().decideTransfer(actor(s.admin), (request.params as { id: string }).id, b);
      return { ok: true };
    }),
  );

  app.get(
    '/vendor/v1/audit',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'audit.read');
      const q = parse(
        z.object({
          customerId: z.string().max(64).optional(),
          licenseId: z.string().max(64).optional(),
        }),
        request.query,
      );
      return {
        events: await service().auditLog({
          ...(q.customerId ? { customerId: q.customerId } : {}),
          ...(q.licenseId ? { licenseId: q.licenseId } : {}),
        }),
      };
    }),
  );
  app.get(
    '/vendor/v1/admins',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'staff.manage');
      return { admins: await deps.auth!.listAdmins() };
    }),
  );
  app.get(
    '/vendor/v1/signing-keys',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'platform.read');
      // Public halves and status only; the private key never leaves its file.
      const { rows } = await deps.pool!.query(
        'SELECT kid, algorithm, public_key, status, created_at, activated_at, retired_at FROM signing_keys ORDER BY created_at',
      );
      return { keys: rows };
    }),
  );

  // --- Phase 2: vendor platform (staff, customer lifecycle, deployment registry) ------------------
  const platform = () => {
    if (!deps.platform)
      throw new HttpError(503, 'unavailable', 'The licensing database is not configured.');
    return deps.platform;
  };
  const vactor = (a: VendorAdmin) => ({ adminId: a.id, role: a.role });
  const id = (request: FastifyRequest) => (request.params as { id: string }).id.slice(0, 80);
  const post = (
    path: string,
    permission: Permission,
    fn: (request: FastifyRequest, admin: VendorAdmin) => Promise<unknown>,
  ) =>
    app.post(
      path,
      { bodyLimit: 4096 },
      handle(async (request) => {
        const s = await sessionOf(request);
        checkPost(request, s.value);
        allow(s.admin, permission);
        return (await fn(request, s.admin)) ?? { ok: true };
      }),
    );

  app.get(
    '/vendor/v1/staff',
    handle(async (request) => {
      const s = await sessionOf(request);
      // Everyone may see who is on the team (support rep picker); only super admins change it.
      allow(s.admin, 'platform.read');
      const staff = await platform().listStaff();
      return {
        staff: can(s.admin.role, 'staff.manage')
          ? staff
          : staff.map((m) => ({
              id: m.id,
              displayName: m.displayName,
              role: m.role,
              status: m.status,
            })),
        roles: VENDOR_ROLES.map((r) => ({
          id: r,
          label: ROLE_LABELS[r],
          permissions: permissionsOf(r),
        })),
      };
    }),
  );
  post('/vendor/v1/staff', 'staff.manage', async (request, admin) => {
    const b = parse(
      z
        .object({
          email: z.string().trim().email().max(200),
          displayName: z.string().trim().min(1).max(120),
          role: z.enum(VENDOR_ROLES),
          reason: Reason,
        })
        .strict(),
      request.body,
    );
    const staffId = await platform().createStaff(vactor(admin), b);
    // One-time set-up link (30 minutes). MFA enrolment is forced at the first sign-in.
    return { id: staffId, setupToken: await deps.auth!.issueToken(staffId, 'setup') };
  });
  post('/vendor/v1/staff/:id/role', 'staff.manage', async (request, admin) => {
    const b = parse(
      z.object({ role: z.enum(VENDOR_ROLES), reason: Reason }).strict(),
      request.body,
    );
    await platform().changeRole(vactor(admin), id(request), b.role, b.reason);
  });
  post('/vendor/v1/staff/:id/status', 'staff.manage', async (request, admin) => {
    const b = parse(
      z.object({ status: z.enum(['active', 'disabled']), reason: Reason }).strict(),
      request.body,
    );
    await platform().setStaffStatus(vactor(admin), id(request), b.status, b.reason);
  });

  post('/vendor/v1/customers/:id/status', 'customers.lifecycle', async (request, admin) => {
    const b = parse(
      z.object({ status: z.enum(['active', 'suspended', 'archived']), reason: Reason }).strict(),
      request.body,
    );
    await platform().setCustomerStatus(vactor(admin), id(request), b.status, b.reason);
    return service().getCustomer(id(request));
  });
  post('/vendor/v1/customers/:id/account', 'customers.manage', async (request, admin) => {
    const b = parse(
      z
        .object({
          supportRepId: z.uuid().nullable(),
          onboardingStatus: z.enum(['not_started', 'installing', 'training', 'live']),
          renewalStatus: z.enum(['none', 'due_soon', 'contacted', 'renewed', 'lapsed']),
        })
        .strict(),
      request.body,
    );
    await platform().setCustomerAccount(vactor(admin), id(request), b);
    return service().getCustomer(id(request));
  });

  app.get(
    '/vendor/v1/deployments',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'platform.read');
      const q = parse(
        z.object({
          customerId: z.string().max(64).optional(),
          channel: z.enum(['internal', 'pilot', 'stable']).optional(),
          status: z.enum(['online', 'offline', 'outdated']).optional(),
        }),
        request.query,
      );
      return platform().listDeployments({
        ...(q.customerId ? { customerId: q.customerId } : {}),
        ...(q.channel ? { channel: q.channel } : {}),
        ...(q.status ? { status: q.status } : {}),
      });
    }),
  );
  post('/vendor/v1/deployments/:id', 'deployments.manage', async (request, admin) => {
    const b = parse(
      z
        .object({
          releaseChannel: z.enum(['internal', 'pilot', 'stable']),
          role: z.enum(['main', 'client', 'unknown']),
          branchCode: z.string().trim().max(16),
          counterCode: z.string().trim().max(16),
          reason: Reason,
        })
        .strict(),
      request.body,
    );
    await platform().setDeployment(vactor(admin), id(request), b);
  });

  // --- Phase 3: releases (signed update manifests; production auto-install stays disabled) -----
  const releases = () => {
    if (!deps.releases) throw new HttpError(503, 'unavailable', 'Releases are not configured.');
    return deps.releases;
  };
  const Channel = z.enum(['internal', 'pilot', 'stable']);
  const Pct = z.number().int().min(0).max(100);
  /** Stable needs the stronger permission; internal/pilot the release-manager one. */
  const releaseAllow = async (admin: VendorAdmin, releaseId: string) => {
    const r = (await releases().list()).find((x) => x.id === releaseId);
    if (!r) throw new HttpError(404, 'not_found', 'Release not found.');
    allow(admin, r.channel === 'stable' ? 'releases.publish_stable' : 'releases.manage');
  };
  app.get(
    '/vendor/v1/releases',
    handle(async (request) => {
      const s = await sessionOf(request);
      allow(s.admin, 'platform.read');
      return { releases: await releases().list() };
    }),
  );
  post('/vendor/v1/releases', 'releases.manage', async (request, admin) => {
    const b = parse(
      z
        .object({
          channel: Channel,
          version: z.string().regex(/^\d+\.\d+\.\d+$/),
          minFromVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
          schemaVersion: z.number().int().min(1),
          protocol: z
            .object({ min: z.number().int().min(1), max: z.number().int().min(1) })
            .strict(),
          artifact: z
            .object({
              file: z.string().regex(/^PharmaPro-POS-Setup-\d+\.\d+\.\d+-x64\.exe$/),
              url: z.string().url().startsWith('https://'),
              sha512: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
              size: z.number().int().min(1),
            })
            .strict(),
          notes: z.string().max(4000).default(''),
        })
        .strict(),
      request.body,
    );
    return { id: await releases().create(vactor(admin), b) };
  });
  post('/vendor/v1/releases/:id/publish', 'releases.manage', async (request, admin) => {
    await releaseAllow(admin, id(request));
    const b = parse(z.object({ rolloutPercent: Pct }).strict(), request.body);
    return releases().publish(vactor(admin), id(request), b.rolloutPercent);
  });
  post('/vendor/v1/releases/:id/rollout', 'releases.manage', async (request, admin) => {
    await releaseAllow(admin, id(request));
    const b = parse(z.object({ percent: Pct }).strict(), request.body);
    return releases().setRollout(vactor(admin), id(request), b.percent);
  });
  // Pausing or withdrawing is a SAFETY action: any release manager may stop a bad release.
  post('/vendor/v1/releases/:id/pause', 'releases.manage', async (request, admin) =>
    releases().pause(vactor(admin), id(request)),
  );
  post('/vendor/v1/releases/:id/resume', 'releases.manage', async (request, admin) => {
    await releaseAllow(admin, id(request));
    return releases().resume(vactor(admin), id(request));
  });
  post('/vendor/v1/releases/:id/verify', 'releases.manage', async (request, admin) =>
    releases().verifyArtifact(vactor(admin), id(request)),
  );
  post('/vendor/v1/releases/:id/withdraw', 'releases.manage', async (request, admin) => {
    const b = parse(z.object({ reason: Reason }).strict(), request.body);
    return releases().withdraw(vactor(admin), id(request), b.reason);
  });
}
