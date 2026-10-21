import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import type pg from 'pg';
import {
  decryptSecret,
  encryptSecret,
  newRecoveryCodes,
  newTotpSecret,
  normaliseRecoveryCode,
  otpauthUri,
  base32Encode,
  recoveryCodeHash,
  verifyTotp,
} from './totp';

export const MFA_CHALLENGE_MS = 5 * 60_000;
const MFA_CHALLENGE_ATTEMPTS = 5;
const MFA_PENDING_MS = 15 * 60_000;

export type LoginResult =
  | { mfaRequired: false; sessionValue: string; account: OwnerAccount; expiresAt: Date }
  | { mfaRequired: true; challenge: string; expiresAt: Date };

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
 * - Two-step verification (M4A): TOTP with replay protection and one-time recovery codes. With it
 *   on, a correct password only yields a short-lived challenge (5 min, 5 attempts); the session is
 *   created after the code. Secrets are AES-256-GCM encrypted with OWNER_MFA_KEY; recovery codes are
 *   stored as keyed hashes. Turning it off, regenerating codes or changing the password needs the
 *   password again (and a code when it is on). The operator can reset it (CLI, audited).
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
      | 'mfa_invalid'
      | 'mfa_state'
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
  mfa_totp_secret: Buffer | null;
  mfa_pending_secret: Buffer | null;
  mfa_pending_until: Date | null;
  mfa_last_step: string | number;
}

export class OwnerAuth {
  private dummy: Promise<string> | null = null;
  constructor(
    private readonly pool: pg.Pool,
    private readonly scryptParams: ScryptParams = DEFAULT_SCRYPT,
    /** 32-byte key for MFA secrets and recovery codes (mfaKey(OWNER_MFA_KEY)). */
    private readonly mfaSecretKey: Buffer | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private key(): Buffer {
    if (!this.mfaSecretKey)
      throw new OwnerAuthError(
        503,
        'mfa_unavailable',
        'Two-step verification is not configured on this server.',
      );
    return this.mfaSecretKey;
  }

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
  ): Promise<LoginResult> {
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
    if (a.locked_until && a.locked_until.getTime() > this.now().getTime())
      throw new OwnerAuthError(429, 'locked', 'Too many failed attempts. Try again in 15 minutes.');
    if (!(await verifyPassword(password, a.password_hash))) {
      const failures = a.failed_attempts + 1;
      await this.pool.query(
        'UPDATE owner_accounts SET failed_attempts = $2, locked_until = $3 WHERE id = $1',
        [
          a.id,
          failures >= MAX_FAILURES ? 0 : failures,
          failures >= MAX_FAILURES ? new Date(this.now().getTime() + LOCK_MS) : null,
        ],
      );
      await this.audit(a.id, failures >= MAX_FAILURES ? 'login.locked' : 'login.failed', meta.ip);
      throw new OwnerAuthError(401, 'invalid_credentials', 'E-mail or password is incorrect.');
    }
    // With two-step verification on, a correct password alone must not clear the failure count:
    // otherwise someone who knows the password could guess codes forever (4 wrong codes, sign in
    // again, 4 more ...). The count is cleared by a correct second step.
    if (!a.mfa_enabled)
      await this.pool.query(
        'UPDATE owner_accounts SET failed_attempts = 0, locked_until = NULL WHERE id = $1',
        [a.id],
      );
    if (a.mfa_enabled) {
      // The password was right; the session is only created after the second step.
      this.key();
      const challenge = randomBytes(32).toString('base64url');
      const expiresAt = new Date(this.now().getTime() + MFA_CHALLENGE_MS);
      await this.pool.query(
        'INSERT INTO owner_mfa_challenges (id_hash, account_id, expires_at, ip) VALUES ($1, $2, $3, $4)',
        [sha256(challenge), a.id, expiresAt, meta.ip],
      );
      await this.audit(a.id, 'login.password_ok_mfa_required', meta.ip);
      return { mfaRequired: true, challenge, expiresAt };
    }
    const created = await this.createSession(a, meta);
    await this.audit(a.id, 'login.success', meta.ip);
    return { mfaRequired: false, ...created };
  }

  private async createSession(
    a: Pick<AccountRow, 'id' | 'email' | 'display_name'>,
    meta: { ip: string | null; userAgent: string | null },
  ): Promise<{ sessionValue: string; account: OwnerAccount; expiresAt: Date }> {
    const sessionValue = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_ABSOLUTE_MS);
    await this.pool.query(
      'INSERT INTO owner_sessions (id_hash, account_id, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5)',
      [sha256(sessionValue), a.id, expiresAt, meta.ip, meta.userAgent?.slice(0, 200) ?? null],
    );
    return {
      sessionValue,
      account: { id: a.id, email: a.email, displayName: a.display_name },
      expiresAt,
    };
  }

  // ---- two-step verification ------------------------------------------------------------------

  private async account(
    id: string,
    client: pg.Pool | pg.PoolClient = this.pool,
  ): Promise<AccountRow> {
    const r = await client.query<AccountRow>(
      'SELECT * FROM owner_accounts WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!r.rows[0]) throw new OwnerAuthError(401, 'unauthenticated', 'Sign in to continue.');
    return r.rows[0];
  }

  /**
   * Checks a TOTP code (never one already used) or an unused recovery code, inside the caller's
   * transaction (the account row is locked, so two requests cannot use the same code). Records
   * the used step / code. Failures count towards the account lockout.
   */
  private async secondFactor(
    client: pg.PoolClient,
    a: AccountRow,
    code: string,
    ip: string | null,
  ): Promise<'totp' | 'recovery'> {
    if (a.locked_until && a.locked_until.getTime() > this.now().getTime())
      throw new OwnerAuthError(429, 'locked', 'Too many failed attempts. Try again in 15 minutes.');
    const key = this.key();
    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed) && a.mfa_totp_secret) {
      const step = verifyTotp(
        decryptSecret(key, a.mfa_totp_secret),
        trimmed,
        this.now(),
        Number(a.mfa_last_step),
      );
      if (step !== null) {
        await client.query(
          'UPDATE owner_accounts SET mfa_last_step = $2, failed_attempts = 0, locked_until = NULL WHERE id = $1',
          [a.id, step],
        );
        return 'totp';
      }
    } else if (normaliseRecoveryCode(trimmed).length === 10) {
      const used = await client.query(
        'UPDATE owner_recovery_codes SET used_at = now() WHERE account_id = $1 AND code_hash = $2 AND used_at IS NULL',
        [a.id, recoveryCodeHash(key, trimmed)],
      );
      if (used.rowCount === 1) {
        await client.query(
          'UPDATE owner_accounts SET failed_attempts = 0, locked_until = NULL WHERE id = $1',
          [a.id],
        );
        await this.audit(a.id, 'mfa.recovery_code_used', ip);
        return 'recovery';
      }
    }
    const failures = a.failed_attempts + 1;
    await client.query(
      'UPDATE owner_accounts SET failed_attempts = $2, locked_until = $3 WHERE id = $1',
      [
        a.id,
        failures >= MAX_FAILURES ? 0 : failures,
        failures >= MAX_FAILURES ? new Date(this.now().getTime() + LOCK_MS) : null,
      ],
    );
    // Committed even though the request fails, so failures always count.
    await client.query('COMMIT');
    await client.query('BEGIN');
    await this.audit(a.id, failures >= MAX_FAILURES ? 'mfa.locked' : 'mfa.failed', ip);
    throw new OwnerAuthError(401, 'mfa_invalid', 'The code is not correct (or was already used).');
  }

  private async tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Second sign-in step: challenge from a correct password + a TOTP or recovery code. */
  async completeMfa(
    challenge: string,
    code: string,
    meta: { ip: string | null; userAgent: string | null },
  ): Promise<{
    sessionValue: string;
    account: OwnerAccount;
    expiresAt: Date;
    via: 'totp' | 'recovery';
  }> {
    const invalid = () =>
      new OwnerAuthError(
        401,
        'invalid_token',
        'The sign-in expired. Enter your e-mail and password again.',
      );
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw invalid();
    const { a, via } = await this.tx(async (client) => {
      const c = await client.query<{
        account_id: string;
        expires_at: Date;
        attempts: number;
        used_at: Date | null;
      }>(
        'SELECT account_id, expires_at, attempts, used_at FROM owner_mfa_challenges WHERE id_hash = $1 FOR UPDATE',
        [sha256(challenge)],
      );
      const row = c.rows[0];
      if (
        !row ||
        row.used_at ||
        row.expires_at.getTime() < this.now().getTime() ||
        row.attempts >= MFA_CHALLENGE_ATTEMPTS
      )
        throw invalid();
      await client.query(
        'UPDATE owner_mfa_challenges SET attempts = attempts + 1 WHERE id_hash = $1',
        [sha256(challenge)],
      );
      const a = await this.account(row.account_id, client);
      if (a.status !== 'active' || !a.mfa_enabled) throw invalid();
      const via = await this.secondFactor(client, a, code, meta.ip);
      await client.query('UPDATE owner_mfa_challenges SET used_at = now() WHERE id_hash = $1', [
        sha256(challenge),
      ]);
      return { a, via };
    });
    const created = await this.createSession(a, meta);
    await this.audit(a.id, `login.success_${via}`, meta.ip);
    return { ...created, via };
  }

  private async requirePassword(a: AccountRow, password: string, ip: string | null) {
    if (!a.password_hash || !(await verifyPassword(password, a.password_hash))) {
      await this.audit(a.id, 'reauth.failed', ip);
      throw new OwnerAuthError(401, 'invalid_credentials', 'The password is incorrect.');
    }
  }

  async mfaStatus(accountId: string): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
    const r = await this.pool.query<{ mfa_enabled: boolean; left: number }>(
      `SELECT a.mfa_enabled, (SELECT count(*)::int FROM owner_recovery_codes c WHERE c.account_id = a.id AND c.used_at IS NULL) AS left
         FROM owner_accounts a WHERE a.id = $1`,
      [accountId],
    );
    return { enabled: !!r.rows[0]?.mfa_enabled, recoveryCodesLeft: r.rows[0]?.left ?? 0 };
  }

  /** Step 1 of enrolment (password required): a new secret to put in the authenticator app. */
  async mfaSetup(
    account: OwnerAccount,
    password: string,
    ip: string | null,
  ): Promise<{ secret: string; otpauthUri: string }> {
    const key = this.key();
    return this.tx(async (client) => {
      const a = await this.account(account.id, client);
      if (a.mfa_enabled)
        throw new OwnerAuthError(409, 'mfa_state', 'Two-step verification is already on.');
      await this.requirePassword(a, password, ip);
      const secret = newTotpSecret();
      await client.query(
        'UPDATE owner_accounts SET mfa_pending_secret = $2, mfa_pending_until = $3 WHERE id = $1',
        [a.id, encryptSecret(key, secret), new Date(this.now().getTime() + MFA_PENDING_MS)],
      );
      await this.audit(a.id, 'mfa.setup_started', ip);
      return { secret: base32Encode(secret), otpauthUri: otpauthUri(secret, a.email) };
    });
  }

  /** Step 2: a code from the app proves it works; then it is on. Returns the recovery codes ONCE. */
  async mfaEnable(
    account: OwnerAccount,
    idHash: Buffer,
    code: string,
    ip: string | null,
  ): Promise<{ recoveryCodes: string[] }> {
    const key = this.key();
    const codes = await this.tx(async (client) => {
      const a = await this.account(account.id, client);
      if (a.mfa_enabled)
        throw new OwnerAuthError(409, 'mfa_state', 'Two-step verification is already on.');
      if (
        !a.mfa_pending_secret ||
        !a.mfa_pending_until ||
        a.mfa_pending_until.getTime() < this.now().getTime()
      )
        throw new OwnerAuthError(
          409,
          'mfa_state',
          'Start the set-up again (it expires after 15 minutes).',
        );
      const step = verifyTotp(decryptSecret(key, a.mfa_pending_secret), code.trim(), this.now(), 0);
      if (step === null)
        throw new OwnerAuthError(
          401,
          'mfa_invalid',
          'The code is not correct. Check the time on your phone.',
        );
      const codes = newRecoveryCodes();
      await client.query('DELETE FROM owner_recovery_codes WHERE account_id = $1', [a.id]);
      for (const c of codes)
        await client.query(
          'INSERT INTO owner_recovery_codes (account_id, code_hash) VALUES ($1, $2)',
          [a.id, recoveryCodeHash(key, c)],
        );
      await client.query(
        `UPDATE owner_accounts SET mfa_enabled = true, mfa_totp_secret = mfa_pending_secret, mfa_pending_secret = NULL,
           mfa_pending_until = NULL, mfa_last_step = $2, mfa_enabled_at = now() WHERE id = $1`,
        [a.id, step],
      );
      return codes;
    });
    await this.revokeAll(account.id, idHash);
    await this.audit(account.id, 'mfa.enabled', ip);
    return { recoveryCodes: codes };
  }

  /** Turning it off needs the password AND a current code (or a recovery code). */
  async mfaDisable(
    account: OwnerAccount,
    idHash: Buffer,
    password: string,
    code: string,
    ip: string | null,
    required = false,
  ): Promise<void> {
    if (required)
      throw new OwnerAuthError(
        403,
        'mfa_state',
        'Two-step verification is required on this server and cannot be switched off.',
      );
    await this.tx(async (client) => {
      const a = await this.account(account.id, client);
      if (!a.mfa_enabled)
        throw new OwnerAuthError(409, 'mfa_state', 'Two-step verification is not on.');
      await this.requirePassword(a, password, ip);
      await this.secondFactor(client, a, code, ip);
      await client.query(
        'UPDATE owner_accounts SET mfa_enabled = false, mfa_totp_secret = NULL, mfa_enabled_at = NULL WHERE id = $1',
        [a.id],
      );
      await client.query('DELETE FROM owner_recovery_codes WHERE account_id = $1', [a.id]);
    });
    await this.revokeAll(account.id, idHash);
    await this.audit(account.id, 'mfa.disabled', ip);
  }

  async regenerateRecoveryCodes(
    account: OwnerAccount,
    password: string,
    code: string,
    ip: string | null,
  ): Promise<{ recoveryCodes: string[] }> {
    const key = this.key();
    const codes = await this.tx(async (client) => {
      const a = await this.account(account.id, client);
      if (!a.mfa_enabled)
        throw new OwnerAuthError(409, 'mfa_state', 'Two-step verification is not on.');
      await this.requirePassword(a, password, ip);
      await this.secondFactor(client, a, code, ip);
      const codes = newRecoveryCodes();
      await client.query('DELETE FROM owner_recovery_codes WHERE account_id = $1', [a.id]);
      for (const c of codes)
        await client.query(
          'INSERT INTO owner_recovery_codes (account_id, code_hash) VALUES ($1, $2)',
          [a.id, recoveryCodeHash(key, c)],
        );
      return codes;
    });
    await this.audit(account.id, 'mfa.recovery_codes_regenerated', ip);
    return { recoveryCodes: codes };
  }

  /** Operator recovery (phone lost AND recovery codes lost): CLI only, audited, ends all sessions. */
  async operatorResetMfa(email: string, reason: string): Promise<void> {
    const r = await this.pool.query<{ id: string }>(
      `UPDATE owner_accounts SET mfa_enabled = false, mfa_totp_secret = NULL, mfa_pending_secret = NULL,
         mfa_pending_until = NULL, mfa_enabled_at = NULL WHERE email = $1 RETURNING id`,
      [email.trim().toLowerCase()],
    );
    const id = r.rows[0]?.id;
    if (!id) throw new Error('No owner account with that e-mail.');
    await this.pool.query('DELETE FROM owner_recovery_codes WHERE account_id = $1', [id]);
    await this.revokeAll(id);
    await this.audit(id, 'mfa.reset_by_operator', null, reason.slice(0, 200));
  }

  /** Resolves a cookie value to an account; enforces idle and absolute expiry. */
  async session(
    sessionValue: string,
  ): Promise<{ account: OwnerAccount; idHash: Buffer; mfaEnabled: boolean } | null> {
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
      mfa_enabled: boolean;
    }>(
      `SELECT s.expires_at, s.last_seen_at, s.revoked_at, a.id, a.email, a.display_name, a.status, a.mfa_enabled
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
    return {
      account: { id: s.id, email: s.email, displayName: s.display_name },
      idHash,
      mfaEnabled: s.mfa_enabled,
    };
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
    code?: string,
  ): Promise<void> {
    const weak = checkPasswordStrength(next, account.email);
    await this.tx(async (client) => {
      const a = await this.account(account.id, client);
      if (!a.password_hash || !(await verifyPassword(current, a.password_hash))) {
        await this.audit(a.id, 'reauth.failed', ip);
        throw new OwnerAuthError(401, 'invalid_credentials', 'The current password is incorrect.');
      }
      // With two-step verification on, a stolen session plus password is not enough.
      if (a.mfa_enabled) {
        if (!code)
          throw new OwnerAuthError(401, 'mfa_invalid', 'Enter a code from your authenticator app.');
        await this.secondFactor(client, a, code, ip);
      }
      if (weak) throw new OwnerAuthError(400, 'weak_password', weak);
      await client.query(
        'UPDATE owner_accounts SET password_hash = $2, password_changed_at = now() WHERE id = $1',
        [a.id, await hashPassword(next, this.scryptParams)],
      );
    });
    await this.revokeAll(account.id, idHash);
    await this.audit(account.id, 'password.changed', ip);
  }
}
