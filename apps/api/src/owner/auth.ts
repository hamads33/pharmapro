import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import type pg from 'pg';

/**
 * Owner web authentication (M3B). Completely separate from desktop device tokens (sync) and from
 * desktop cashier accounts (whose password hashes never leave the pharmacy computer).
 *
 * - Passwords: scrypt (N=2^15, r=8, p=1, 16-byte salt); ≥ 12 characters.
 * - Sessions: 256-bit random cookie value; only its SHA-256 is stored; HttpOnly, SameSite=Strict,
 *   Secure in production; 8 h idle / 7 d absolute expiry; revocable.
 * - CSRF: SameSite=Strict + a per-session token (HMAC of the session value) required in the
 *   X-CSRF-Token header for every state-changing request; Origin checked against the allow-list.
 * - Brute force: per-account lockout (5 failures → 15 min) plus per-address limits in the route;
 *   unknown accounts spend the same hashing time.
 * - Recovery: one-time setup/reset tokens issued by the server operator (CLI), 30 min, single use.
 * - MFA readiness: accounts carry `mfa_enabled` / `mfa_totp_secret`; enrolment is not built and an
 *   account with MFA enabled cannot sign in until it is (no silent bypass).
 */

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}
const DEFAULT_SCRYPT: ScryptParams = { N: 32768, r: 8, p: 1 };
export const SESSION_IDLE_MS = 8 * 3600_000;
export const SESSION_ABSOLUTE_MS = 7 * 24 * 3600_000;
export const TOKEN_MINUTES = 30;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;
export const MIN_PASSWORD = 12;

export class OwnerAuthError extends Error {
  constructor(
    readonly status: number,
    readonly code:
      | 'invalid_credentials'
      | 'locked'
      | 'invalid_token'
      | 'weak_password'
      | 'mfa_unavailable'
      | 'unauthenticated'
      | 'csrf',
    message: string,
  ) {
    super(message);
  }
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest();

function scryptAsync(password: string, salt: Buffer, p: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(
      password,
      salt,
      32,
      { N: p.N, r: p.r, p: p.p, maxmem: 128 * p.N * p.r * 2 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}

export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT,
): Promise<string> {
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

export function checkPasswordStrength(password: string, email: string): string | null {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (password.length > 256) return 'Use at most 256 characters.';
  if (
    password.toLowerCase().includes(email.split('@')[0]!.toLowerCase()) &&
    email.split('@')[0]!.length >= 4
  )
    return 'Do not use your e-mail name in the password.';
  if (new Set(password).size < 5) return 'Use a less repetitive password.';
  return null;
}

/** CSRF token bound to the session (derivable, never stored). */
export function csrfFor(sessionValue: string, secret: string): string {
  return createHmac('sha256', secret).update(`csrf:${sessionValue}`).digest('base64url');
}

export interface OwnerAccount {
  id: string;
  email: string;
  displayName: string;
}

interface AccountRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string | null;
  status: string;
  failed_attempts: number;
  locked_until: Date | null;
  mfa_enabled: boolean;
}

export class OwnerAuth {
  private dummy: Promise<string> | null = null;
  constructor(
    private readonly pool: pg.Pool,
    private readonly scryptParams: ScryptParams = DEFAULT_SCRYPT,
  ) {}

  private audit(accountId: string | null, action: string, ip: string | null, detail?: string) {
    return this.pool
      .query('INSERT INTO owner_audit (account_id, action, ip, detail) VALUES ($1, $2, $3, $4)', [
        accountId,
        action,
        ip,
        detail ?? null,
      ])
      .catch(() => undefined);
  }

  // ---- operator actions (CLI) ----------------------------------------------------------------

  async invite(email: string, displayName: string): Promise<{ accountId: string; token: string }> {
    const e = email.trim().toLowerCase();
    const existing = await this.pool.query<{ id: string }>(
      'SELECT id FROM owner_accounts WHERE email = $1',
      [e],
    );
    const id = existing.rows[0]?.id ?? randomUUID();
    if (!existing.rows[0])
      await this.pool.query(
        'INSERT INTO owner_accounts (id, email, display_name) VALUES ($1, $2, $3)',
        [id, e, displayName.trim()],
      );
    return {
      accountId: id,
      token: await this.issueToken(id, existing.rows[0] ? 'reset' : 'setup'),
    };
  }

  async issueReset(email: string): Promise<string> {
    const r = await this.pool.query<{ id: string }>(
      'SELECT id FROM owner_accounts WHERE email = $1',
      [email.trim().toLowerCase()],
    );
    if (!r.rows[0]) throw new Error('No owner account with that e-mail.');
    return this.issueToken(r.rows[0].id, 'reset');
  }

  private async issueToken(accountId: string, purpose: 'setup' | 'reset'): Promise<string> {
    const token = randomBytes(24).toString('base64url');
    await this.pool.query(
      `INSERT INTO owner_tokens (token_hash, account_id, purpose, expires_at) VALUES ($1, $2, $3, now() + interval '${TOKEN_MINUTES} minutes')`,
      [sha256(token), accountId, purpose],
    );
    await this.audit(accountId, `token.${purpose}_issued`, null);
    return token;
  }

  async disable(email: string): Promise<void> {
    const r = await this.pool.query<{ id: string }>(
      "UPDATE owner_accounts SET status = 'disabled' WHERE email = $1 RETURNING id",
      [email.trim().toLowerCase()],
    );
    if (r.rows[0]) await this.revokeAll(r.rows[0].id);
  }

  async revokeAll(accountId: string, except?: Buffer): Promise<void> {
    await this.pool.query(
      'UPDATE owner_sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL AND ($2::bytea IS NULL OR id_hash <> $2)',
      [accountId, except ?? null],
    );
  }

  // ---- owner actions -------------------------------------------------------------------------

  /** Sets the password with a one-time setup/reset token; revokes every existing session. */
  async usePasswordToken(token: string, password: string, ip: string | null): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const t = await client.query<{
        account_id: string;
        expires_at: Date;
        used_at: Date | null;
        email: string;
      }>(
        `SELECT t.account_id, t.expires_at, t.used_at, a.email FROM owner_tokens t JOIN owner_accounts a ON a.id = t.account_id
          WHERE t.token_hash = $1 FOR UPDATE OF t`,
        [sha256(token)],
      );
      const row = t.rows[0];
      if (!row || row.used_at || row.expires_at.getTime() < Date.now())
        throw new OwnerAuthError(
          400,
          'invalid_token',
          'This link is invalid, expired or already used. Ask for a new one.',
        );
      const weak = checkPasswordStrength(password, row.email);
      if (weak) throw new OwnerAuthError(400, 'weak_password', weak);
      await client.query('UPDATE owner_tokens SET used_at = now() WHERE token_hash = $1', [
        sha256(token),
      ]);
      await client.query(
        `UPDATE owner_accounts SET password_hash = $2, password_changed_at = now(), failed_attempts = 0, locked_until = NULL
          WHERE id = $1`,
        [row.account_id, await hashPassword(password, this.scryptParams)],
      );
      await client.query(
        'UPDATE owner_sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL',
        [row.account_id],
      );
      await client.query('COMMIT');
      await this.audit(row.account_id, 'password.set_with_token', ip);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async login(
    email: string,
    password: string,
    meta: { ip: string | null; userAgent: string | null },
  ): Promise<{ sessionValue: string; account: OwnerAccount; expiresAt: Date }> {
    const r = await this.pool.query<AccountRow>('SELECT * FROM owner_accounts WHERE email = $1', [
      email.trim().toLowerCase(),
    ]);
    const a = r.rows[0];
    if (!a || !a.password_hash || a.status !== 'active') {
      // Same work as a real check, so accounts cannot be discovered by timing.
      this.dummy ??= hashPassword('not-a-real-password-x', this.scryptParams);
      await verifyPassword(password, await this.dummy);
      await this.audit(
        a?.id ?? null,
        'login.failed',
        meta.ip,
        a ? 'inactive or not set up' : 'unknown account',
      );
      throw new OwnerAuthError(401, 'invalid_credentials', 'E-mail or password is incorrect.');
    }
    if (a.locked_until && a.locked_until.getTime() > Date.now())
      throw new OwnerAuthError(429, 'locked', 'Too many failed attempts. Try again in 15 minutes.');
    if (!(await verifyPassword(password, a.password_hash))) {
      const failures = a.failed_attempts + 1;
      await this.pool.query(
        'UPDATE owner_accounts SET failed_attempts = $2, locked_until = $3 WHERE id = $1',
        [
          a.id,
          failures >= MAX_FAILURES ? 0 : failures,
          failures >= MAX_FAILURES ? new Date(Date.now() + LOCK_MS) : null,
        ],
      );
      await this.audit(a.id, failures >= MAX_FAILURES ? 'login.locked' : 'login.failed', meta.ip);
      throw new OwnerAuthError(401, 'invalid_credentials', 'E-mail or password is incorrect.');
    }
    if (a.mfa_enabled)
      throw new OwnerAuthError(
        403,
        'mfa_unavailable',
        'Two-step verification is switched on for this account but is not available in this version.',
      );
    await this.pool.query(
      'UPDATE owner_accounts SET failed_attempts = 0, locked_until = NULL WHERE id = $1',
      [a.id],
    );
    const sessionValue = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_ABSOLUTE_MS);
    await this.pool.query(
      'INSERT INTO owner_sessions (id_hash, account_id, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5)',
      [sha256(sessionValue), a.id, expiresAt, meta.ip, meta.userAgent?.slice(0, 200) ?? null],
    );
    await this.audit(a.id, 'login.success', meta.ip);
    return {
      sessionValue,
      account: { id: a.id, email: a.email, displayName: a.display_name },
      expiresAt,
    };
  }

  /** Resolves a cookie value to an account; enforces idle and absolute expiry. */
  async session(sessionValue: string): Promise<{ account: OwnerAccount; idHash: Buffer } | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionValue)) return null;
    const idHash = sha256(sessionValue);
    const r = await this.pool.query<{
      expires_at: Date;
      last_seen_at: Date;
      revoked_at: Date | null;
      id: string;
      email: string;
      display_name: string;
      status: string;
    }>(
      `SELECT s.expires_at, s.last_seen_at, s.revoked_at, a.id, a.email, a.display_name, a.status
         FROM owner_sessions s JOIN owner_accounts a ON a.id = s.account_id WHERE s.id_hash = $1`,
      [idHash],
    );
    const s = r.rows[0];
    const now = Date.now();
    if (
      !s ||
      s.revoked_at ||
      s.status !== 'active' ||
      s.expires_at.getTime() < now ||
      s.last_seen_at.getTime() + SESSION_IDLE_MS < now
    )
      return null;
    if (now - s.last_seen_at.getTime() > 60_000)
      await this.pool.query('UPDATE owner_sessions SET last_seen_at = now() WHERE id_hash = $1', [
        idHash,
      ]);
    return { account: { id: s.id, email: s.email, displayName: s.display_name }, idHash };
  }

  async logout(idHash: Buffer, accountId: string, ip: string | null): Promise<void> {
    await this.pool.query('UPDATE owner_sessions SET revoked_at = now() WHERE id_hash = $1', [
      idHash,
    ]);
    await this.audit(accountId, 'logout', ip);
  }

  async changePassword(
    account: OwnerAccount,
    idHash: Buffer,
    current: string,
    next: string,
    ip: string | null,
  ): Promise<void> {
    const r = await this.pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM owner_accounts WHERE id = $1',
      [account.id],
    );
    if (!r.rows[0]?.password_hash || !(await verifyPassword(current, r.rows[0].password_hash)))
      throw new OwnerAuthError(401, 'invalid_credentials', 'The current password is incorrect.');
    const weak = checkPasswordStrength(next, account.email);
    if (weak) throw new OwnerAuthError(400, 'weak_password', weak);
    await this.pool.query(
      'UPDATE owner_accounts SET password_hash = $2, password_changed_at = now() WHERE id = $1',
      [account.id, await hashPassword(next, this.scryptParams)],
    );
    await this.revokeAll(account.id, idHash);
    await this.audit(account.id, 'password.changed', ip);
  }
}
