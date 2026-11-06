import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import type { Pool } from '../db/pool';
import { inTransaction } from '../db/tx';
import {
  decryptSecret,
  encryptSecret,
  newTotpSecret,
  otpauthUri,
  base32Encode,
  verifyTotp,
} from './totp';

/**
 * Vendor-admin authentication (M5). Separate from pharmacy owners (apps/api) and from the
 * desktop's users: different database, tables, cookie and secrets. Two-step verification is
 * MANDATORY for every vendor admin: after the password, an account without an authenticator gets
 * a session that can only enrol one; an enrolled account must enter a code before any access.
 */
import type { VendorRole } from './permissions';
export type { VendorRole } from './permissions';
export interface VendorAdmin {
  id: string;
  email: string;
  displayName: string;
  role: VendorRole;
}
export type SessionScope = 'mfa_setup' | 'full';
export interface SupportContext {
  operatorId: string;
  kind: 'staff' | 'owner';
  targetId: string;
  targetName: string;
  operatorName: string;
  until: string;
  reason: string;
  customerId?: string;
  grantId?: string;
}

export class VendorAuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 15, r: 8, p: 1 };
export const SESSION_IDLE_MS = 2 * 3600_000; // vendor sessions are short: 2 h idle
export const SESSION_ABSOLUTE_MS = 12 * 3600_000; // and 12 h absolute
const CHALLENGE_MS = 5 * 60_000;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;
const MIN_PASSWORD = 14;

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest();

function scryptAsync(password: string, salt: Buffer, p: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 32, { N: p.N, r: p.r, p: p.p, maxmem: 256 * p.N * p.r }, (e, k) =>
      e ? reject(e) : resolve(k),
    ),
  );
}
export async function hashPassword(password: string, params: ScryptParams = DEFAULT_SCRYPT) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, params);
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const key = await scryptAsync(password, Buffer.from(salt, 'base64'), {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  const expected = Buffer.from(hash, 'base64');
  return key.length === expected.length && timingSafeEqual(key, expected);
}
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (password.length > 256) return 'Use at most 256 characters.';
  if (new Set(password).size < 6) return 'Use a less repetitive password.';
  return null;
}
export const csrfFor = (sessionValue: string, secret: string) =>
  createHmac('sha256', secret).update(`vendor-csrf:${sessionValue}`).digest('base64url');

interface AdminRow {
  id: string;
  email: string;
  display_name: string;
  role: VendorRole;
  status: string;
  password_hash: string | null;
  failed_attempts: number;
  locked_until: Date | null;
  mfa_secret: Buffer | null;
  mfa_pending_secret: Buffer | null;
  mfa_pending_until: Date | null;
  mfa_last_step: string;
  mfa_enabled_at: Date | null;
}
const out = (a: AdminRow): VendorAdmin => ({
  id: a.id,
  email: a.email,
  displayName: a.display_name,
  role: a.role,
});

export class VendorAuth {
  private dummy: Promise<string> | null = null;
  constructor(
    private readonly pool: Pool,
    private readonly mfaKey: Buffer,
    private readonly o: { scrypt?: ScryptParams; now?: () => Date } = {},
  ) {}
  private now() {
    return this.o.now ? this.o.now() : new Date();
  }

  private async audit(
    adminId: string | null,
    action: string,
    details: Record<string, unknown> = {},
    db: Pool | pg.PoolClient = this.pool,
  ) {
    await db.query(
      "INSERT INTO license_audit (actor, admin_id, action, details) VALUES ('vendor', $1, $2, $3)",
      [adminId, action, JSON.stringify(details)],
    );
  }

  private async newSession(
    adminId: string,
    scope: SessionScope,
    db: Pool | pg.PoolClient = this.pool,
  ) {
    const value = randomBytes(32).toString('base64url');
    await db.query(
      'INSERT INTO vendor_sessions (id_hash, admin_id, scope, expires_at) VALUES ($1, $2, $3, $4)',
      [sha256(value), adminId, scope, new Date(this.now().getTime() + SESSION_ABSOLUTE_MS)],
    );
    return value;
  }

  private async failure(a: AdminRow, action: string, db: Pool | pg.PoolClient = this.pool) {
    const failures = a.failed_attempts + 1;
    const lock = failures >= MAX_FAILURES;
    await db.query(
      'UPDATE vendor_admins SET failed_attempts = $2, locked_until = $3 WHERE id = $1',
      [a.id, lock ? 0 : failures, lock ? new Date(this.now().getTime() + LOCK_MS) : null],
    );
    await this.audit(a.id, lock ? `${action}.locked` : `${action}.failed`, {}, db);
  }

  /** Step 1. Never creates a full session: either an enrolment-only session or an MFA challenge. */
  async login(
    email: string,
    password: string,
  ): Promise<{ kind: 'mfa_setup'; session: string } | { kind: 'mfa'; challenge: string }> {
    const a = (
      await this.pool.query<AdminRow>('SELECT * FROM vendor_admins WHERE email = $1', [
        email.trim().toLowerCase(),
      ])
    ).rows[0];
    if (!a || !a.password_hash || a.status !== 'active') {
      this.dummy ??= hashPassword('not-a-real-password-x', this.o.scrypt);
      await verifyPassword(password, await this.dummy);
      await this.audit(a?.id ?? null, 'vendor.login.failed', {
        reason: a ? 'inactive' : 'unknown',
      });
      throw new VendorAuthError(401, 'invalid_credentials', 'E-mail or password is incorrect.');
    }
    if (a.locked_until && a.locked_until.getTime() > this.now().getTime())
      throw new VendorAuthError(
        429,
        'locked',
        'Too many failed attempts. Try again in 15 minutes.',
      );
    if (!(await verifyPassword(password, a.password_hash))) {
      await this.failure(a, 'vendor.login');
      throw new VendorAuthError(401, 'invalid_credentials', 'E-mail or password is incorrect.');
    }
    if (!a.mfa_enabled_at) {
      await this.pool.query(
        'UPDATE vendor_admins SET failed_attempts = 0, locked_until = NULL WHERE id = $1',
        [a.id],
      );
      await this.audit(a.id, 'vendor.login.mfa_setup_required');
      return { kind: 'mfa_setup', session: await this.newSession(a.id, 'mfa_setup') };
    }
    // The failure count is NOT reset by a correct password: only a correct code clears it.
    const challenge = randomBytes(32).toString('base64url');
    await this.pool.query(
      'INSERT INTO vendor_mfa_challenges (id_hash, admin_id, expires_at) VALUES ($1, $2, $3)',
      [sha256(challenge), a.id, new Date(this.now().getTime() + CHALLENGE_MS)],
    );
    return { kind: 'mfa', challenge };
  }

  /** Step 2: the authenticator code. */
  async verifyMfa(
    challenge: string,
    code: string,
  ): Promise<{ session: string; admin: VendorAdmin }> {
    const r = await inTransaction(this.pool, async (c) => {
      const ch = (
        await c.query<{
          admin_id: string;
          expires_at: Date;
          attempts: number;
          used_at: Date | null;
        }>(
          'SELECT admin_id, expires_at, attempts, used_at FROM vendor_mfa_challenges WHERE id_hash = $1 FOR UPDATE',
          [sha256(challenge)],
        )
      ).rows[0];
      if (!ch || ch.used_at || ch.expires_at.getTime() < this.now().getTime() || ch.attempts >= 5)
        throw new VendorAuthError(401, 'invalid_challenge', 'Sign in again.');
      await c.query('UPDATE vendor_mfa_challenges SET attempts = attempts + 1 WHERE id_hash = $1', [
        sha256(challenge),
      ]);
      const a = (
        await c.query<AdminRow>('SELECT * FROM vendor_admins WHERE id = $1 FOR UPDATE', [
          ch.admin_id,
        ])
      ).rows[0]!;
      if (a.status !== 'active')
        throw new VendorAuthError(401, 'invalid_challenge', 'Sign in again.');
      if (a.locked_until && a.locked_until.getTime() > this.now().getTime())
        throw new VendorAuthError(
          429,
          'locked',
          'Too many failed attempts. Try again in 15 minutes.',
        );
      const step = verifyTotp(
        decryptSecret(this.mfaKey, a.mfa_secret!),
        code.trim(),
        this.now(),
        Number(a.mfa_last_step),
      );
      if (step === null) {
        await this.failure(a, 'vendor.mfa', c);
        return { failed: true as const };
      }
      await c.query(
        'UPDATE vendor_admins SET mfa_last_step = $2, failed_attempts = 0, locked_until = NULL WHERE id = $1',
        [a.id, step],
      );
      await c.query('UPDATE vendor_mfa_challenges SET used_at = now() WHERE id_hash = $1', [
        sha256(challenge),
      ]);
      await this.audit(a.id, 'vendor.login.success', {}, c);
      return {
        failed: false as const,
        session: await this.newSession(a.id, 'full', c),
        admin: out(a),
      };
    });
    // A wrong code is recorded (committed) before the error is reported.
    if (r.failed) throw new VendorAuthError(401, 'mfa_invalid', 'That code is not correct.');
    return { session: r.session, admin: r.admin };
  }

  async session(value: string | null): Promise<{
    admin: VendorAdmin;
    scope: SessionScope;
    mfaEnabled: boolean;
    support: SupportContext | null;
  } | null> {
    if (!value) return null;
    const r = (
      await this.pool.query<
        AdminRow & {
          scope: SessionScope;
          last_seen_at: Date;
          expires_at: Date;
          revoked_at: Date | null;
          impersonated_admin_id: string | null;
          impersonation_until: Date | null;
          impersonation_reason: string | null;
          owner_support: { id: string; name: string; customerId: string; grantId: string } | null;
        }
      >(
        `SELECT a.*, s.scope, s.last_seen_at, s.expires_at, s.revoked_at, s.impersonated_admin_id, s.impersonation_until, s.impersonation_reason, s.owner_support FROM vendor_sessions s
         JOIN vendor_admins a ON a.id = s.admin_id WHERE s.id_hash = $1`,
        [sha256(value)],
      )
    ).rows[0];
    const now = this.now().getTime();
    if (
      !r ||
      r.revoked_at ||
      r.status !== 'active' ||
      r.expires_at.getTime() < now ||
      r.last_seen_at.getTime() + SESSION_IDLE_MS < now
    )
      return null;
    await this.pool.query('UPDATE vendor_sessions SET last_seen_at = $2 WHERE id_hash = $1', [
      sha256(value),
      this.now(),
    ]);
    let admin = out(r);
    let support: SupportContext | null = null;
    if (
      r.impersonation_until &&
      r.impersonation_until.getTime() > now &&
      r.role === 'super_admin' &&
      r.scope === 'full'
    ) {
      if (r.impersonated_admin_id) {
        const target = (
          await this.pool.query<AdminRow>('SELECT * FROM vendor_admins WHERE id=$1 AND status=$2', [
            r.impersonated_admin_id,
            'active',
          ])
        ).rows[0];
        if (target && target.role !== 'super_admin') {
          admin = out(target);
          support = {
            operatorId: r.id,
            kind: 'staff',
            targetId: target.id,
            targetName: target.display_name,
            operatorName: r.display_name,
            until: r.impersonation_until.toISOString(),
            reason: r.impersonation_reason!,
          };
        }
      } else if (r.owner_support)
        support = {
          operatorId: r.id,
          kind: 'owner',
          targetId: r.owner_support.id,
          targetName: r.owner_support.name,
          customerId: r.owner_support.customerId,
          grantId: r.owner_support.grantId,
          operatorName: r.display_name,
          until: r.impersonation_until.toISOString(),
          reason: r.impersonation_reason!,
        };
    }
    if (!support && (r.impersonated_admin_id || r.owner_support))
      await this.stopImpersonation(value, 'expired_or_unavailable');
    return { admin, scope: r.scope, mfaEnabled: !!r.mfa_enabled_at, support };
  }

  async startImpersonation(
    value: string,
    input: {
      targetId?: string;
      owner?: { id: string; name: string; customerId: string; grantId: string };
      reason: string;
    },
  ) {
    return inTransaction(this.pool, async (c) => {
      const s = (
        await c.query<
          AdminRow & {
            scope: string;
            impersonation_until: Date | null;
            revoked_at: Date | null;
            expires_at: Date;
            last_seen_at: Date;
          }
        >(
          `SELECT a.*,s.scope,s.impersonation_until,s.revoked_at,s.expires_at,s.last_seen_at FROM vendor_sessions s JOIN vendor_admins a ON a.id=s.admin_id WHERE s.id_hash=$1 FOR UPDATE OF s`,
          [sha256(value)],
        )
      ).rows[0];
      const now = this.now();
      if (
        !s ||
        s.status !== 'active' ||
        s.role !== 'super_admin' ||
        s.scope !== 'full' ||
        s.revoked_at ||
        s.expires_at <= now ||
        s.last_seen_at.getTime() + SESSION_IDLE_MS < now.getTime()
      )
        throw new VendorAuthError(403, 'forbidden', 'A signed-in Super Admin is required.');
      if (s.impersonation_until && s.impersonation_until > now)
        throw new VendorAuthError(409, 'support_active', 'End the current support session first.');
      if (input.reason.trim().length < 5 || input.reason.length > 500)
        throw new VendorAuthError(
          400,
          'invalid_reason',
          'Give a support reason of 5–500 characters.',
        );
      let targetName = input.owner?.name;
      if (input.targetId) {
        const target = (
          await c.query<AdminRow>('SELECT * FROM vendor_admins WHERE id=$1', [input.targetId])
        ).rows[0];
        if (
          !target ||
          target.status !== 'active' ||
          target.role === 'super_admin' ||
          target.id === s.id
        )
          throw new VendorAuthError(
            400,
            'invalid_target',
            'Choose an active staff member other than a Super Admin.',
          );
        targetName = target.display_name;
      }
      if (!targetName) throw new VendorAuthError(400, 'invalid_target', 'Choose a support target.');
      const until = new Date(now.getTime() + 15 * 60_000);
      await c.query(
        'UPDATE vendor_sessions SET impersonated_admin_id=$2,owner_support=$3,impersonation_until=$4,impersonation_reason=$5 WHERE id_hash=$1',
        [
          sha256(value),
          input.targetId ?? null,
          input.owner ? JSON.stringify(input.owner) : null,
          until,
          input.reason.trim(),
        ],
      );
      await this.audit(
        s.id,
        'support.started',
        {
          kind: input.owner ? 'owner' : 'staff',
          targetId: input.targetId ?? input.owner!.id,
          targetName,
          reason: input.reason.trim(),
          until: until.toISOString(),
        },
        c,
      );
      return { until: until.toISOString() };
    });
  }

  async stopImpersonation(value: string, reason = 'operator_ended') {
    const { rows } = await this.pool.query<{ admin_id: string }>(
      `UPDATE vendor_sessions SET impersonated_admin_id=NULL,owner_support=NULL,impersonation_until=NULL,impersonation_reason=NULL WHERE id_hash=$1 AND (impersonated_admin_id IS NOT NULL OR owner_support IS NOT NULL) RETURNING admin_id`,
      [sha256(value)],
    );
    if (rows[0]) await this.audit(rows[0].admin_id, 'support.ended', { reason });
  }

  async logout(value: string) {
    await this.stopImpersonation(value, 'signed_out');
    await this.pool.query(
      'UPDATE vendor_sessions SET revoked_at = now() WHERE id_hash = $1 AND revoked_at IS NULL',
      [sha256(value)],
    );
  }

  async mfaSetupStart(adminId: string) {
    const a = (
      await this.pool.query<AdminRow>('SELECT * FROM vendor_admins WHERE id = $1', [adminId])
    ).rows[0]!;
    if (a.mfa_enabled_at)
      throw new VendorAuthError(409, 'mfa_state', 'Two-step verification is already set up.');
    const secret = newTotpSecret();
    await this.pool.query(
      'UPDATE vendor_admins SET mfa_pending_secret = $2, mfa_pending_until = $3 WHERE id = $1',
      [adminId, encryptSecret(this.mfaKey, secret), new Date(this.now().getTime() + 15 * 60_000)],
    );
    return {
      secret: base32Encode(secret),
      otpauthUri: otpauthUri(secret, a.email, 'PharmaPro Licensing'),
    };
  }

  /** Confirms the authenticator; the enrolment-only session is replaced by a full one. */
  async mfaSetupConfirm(adminId: string, setupSession: string, code: string) {
    const a = (
      await this.pool.query<AdminRow>('SELECT * FROM vendor_admins WHERE id = $1', [adminId])
    ).rows[0]!;
    if (
      a.mfa_enabled_at ||
      !a.mfa_pending_secret ||
      !a.mfa_pending_until ||
      a.mfa_pending_until.getTime() < this.now().getTime()
    )
      throw new VendorAuthError(409, 'mfa_state', 'Start the set-up again.');
    const secret = decryptSecret(this.mfaKey, a.mfa_pending_secret);
    const step = verifyTotp(secret, code.trim(), this.now(), 0);
    if (step === null)
      throw new VendorAuthError(
        400,
        'mfa_invalid',
        'That code is not correct. Check the time on your phone.',
      );
    await this.pool.query(
      `UPDATE vendor_admins SET mfa_secret = mfa_pending_secret, mfa_pending_secret = NULL, mfa_pending_until = NULL,
         mfa_last_step = $2, mfa_enabled_at = now() WHERE id = $1`,
      [adminId, step],
    );
    await this.logout(setupSession);
    await this.audit(adminId, 'vendor.mfa.enabled');
    return { session: await this.newSession(adminId, 'full') };
  }

  /** One-time set-up/reset link from the CLI: sets the password (two-step set-up follows). */
  async usePasswordToken(token: string, password: string) {
    const problem = passwordProblem(password);
    if (problem) throw new VendorAuthError(400, 'weak_password', problem);
    const hash = await hashPassword(password, this.o.scrypt);
    await inTransaction(this.pool, async (c) => {
      const t = (
        await c.query<{ admin_id: string; expires_at: Date; used_at: Date | null }>(
          'SELECT admin_id, expires_at, used_at FROM vendor_tokens WHERE token_hash = $1 FOR UPDATE',
          [sha256(token)],
        )
      ).rows[0];
      if (!t || t.used_at || t.expires_at.getTime() < this.now().getTime())
        throw new VendorAuthError(
          400,
          'invalid_token',
          'This link is invalid or has expired. Ask for a new one.',
        );
      await c.query('UPDATE vendor_tokens SET used_at = now() WHERE token_hash = $1', [
        sha256(token),
      ]);
      await c.query(
        'UPDATE vendor_admins SET password_hash = $2, failed_attempts = 0, locked_until = NULL WHERE id = $1',
        [t.admin_id, hash],
      );
      await c.query(
        'UPDATE vendor_sessions SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL',
        [t.admin_id],
      );
    });
  }

  // --- CLI (server shell access only) --------------------------------------------------------

  /**
   * One-time bootstrap of the FIRST Vendor Super Admin (server shell only). Refuses once any
   * super admin exists, so it can never be used to add or take over an account later. Prints a
   * 30-minute set-up link; two-step verification is enrolled at first sign-in (mandatory).
   */
  async bootstrapSuperAdmin(email: string, displayName: string) {
    const exists = await this.pool.query("SELECT 1 FROM vendor_admins WHERE role = 'super_admin'");
    if (exists.rowCount)
      throw new VendorAuthError(
        409,
        'already_bootstrapped',
        'A Vendor Super Admin already exists. Add staff from the vendor portal (Staff).',
      );
    const r = await this.createAdmin(email, displayName, 'super_admin');
    await this.audit(r.id, 'vendor.bootstrap', { email: email.trim().toLowerCase() });
    return r;
  }

  async createAdmin(email: string, displayName: string, role: VendorRole) {
    const { rows } = await this.pool.query<{ id: string }>(
      'INSERT INTO vendor_admins (email, display_name, role) VALUES ($1, $2, $3) RETURNING id',
      [email.trim().toLowerCase(), displayName, role],
    );
    await this.audit(null, 'vendor.admin.created', { email: email.trim().toLowerCase(), role });
    return { id: rows[0]!.id, token: await this.issueToken(rows[0]!.id, 'setup') };
  }

  async issueToken(adminId: string, purpose: 'setup' | 'reset') {
    const token = randomBytes(32).toString('base64url');
    await this.pool.query(
      'INSERT INTO vendor_tokens (token_hash, admin_id, purpose, expires_at) VALUES ($1, $2, $3, $4)',
      [sha256(token), adminId, purpose, new Date(this.now().getTime() + 30 * 60_000)],
    );
    return token;
  }

  /** Operator reset (lost phone): clears the authenticator; enrolment is forced at next sign-in. */
  async resetMfa(email: string, reason: string) {
    const r = await this.pool.query<{ id: string }>(
      `UPDATE vendor_admins SET mfa_secret = NULL, mfa_enabled_at = NULL, mfa_pending_secret = NULL, mfa_last_step = 0
       WHERE email = $1 RETURNING id`,
      [email.trim().toLowerCase()],
    );
    if (!r.rows[0]) throw new VendorAuthError(404, 'not_found', 'No such vendor admin.');
    await this.pool.query(
      'UPDATE vendor_sessions SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL',
      [r.rows[0].id],
    );
    await this.audit(r.rows[0].id, 'vendor.mfa.reset', { reason });
  }

  async listAdmins() {
    const { rows } = await this.pool.query<AdminRow>(
      'SELECT * FROM vendor_admins ORDER BY created_at',
    );
    return rows.map((a) => ({ ...out(a), status: a.status, mfaEnabled: !!a.mfa_enabled_at }));
  }
}
