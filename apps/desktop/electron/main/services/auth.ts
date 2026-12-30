import { randomInt, randomUUID } from 'node:crypto';
import type {
  AuthState,
  ChangeOwnPasswordInput,
  CreateUserInput,
  IpcParsedInput,
  RecoveryPhrase,
  RecoveryStatus,
  RecoverWithPhraseInput,
  SessionUser,
  SetupFirstAdminInput,
  SignInInput,
  UserSummary,
} from '@pharmapro/contracts';
import { all, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError, validationError } from '../errors';
import { writeAudit } from './audit';
import { branchRoleOf, localBranchId } from './organization';
import type { ActionContext } from './context';
import { DEFAULT_SCRYPT, hashPassword, verifyPassword } from './password';
import type { ScryptParams } from './password';

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: 'admin' | 'cashier';
  password_hash: string;
  is_active: number;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
}

import { applyClientBranding, type ClientBranding } from './client-branding';

export interface AuthOptions {
  clientBranding?: ClientBranding;
  now: () => Date;
  scrypt?: ScryptParams;
  maxFailedAttempts?: number;
  lockoutMs?: number;
}

const toSession = (u: UserRow): SessionUser => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  role: u.role,
});
const toSummary = (u: UserRow): UserSummary => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  role: u.role,
  isActive: u.is_active === 1,
  createdAt: u.created_at,
});

const BAD_CREDENTIALS = 'Username or password is incorrect.';

/**
 * Offline authentication (AUTH-01..03). The session lives only in the main process; the renderer
 * can never assert its own identity or role. One session at a time (one counter, C-02).
 */
export class AuthService {
  private sessionUserId: string | null = null;
  private dummyHash: Promise<string> | null = null;
  private readonly scrypt: ScryptParams;
  private readonly maxFailed: number;
  private readonly lockoutMs: number;

  constructor(
    private readonly db: LocalDatabase,
    private readonly options: AuthOptions,
  ) {
    this.scrypt = options.scrypt ?? DEFAULT_SCRYPT;
    this.maxFailed = options.maxFailedAttempts ?? 5;
    this.lockoutMs = options.lockoutMs ?? 60_000;
  }

  private userCount(): number {
    return one<{ n: number }>(this.db, 'SELECT count(*) AS n FROM users')?.n ?? 0;
  }

  /** Re-reads the user on every call so deactivation or role change takes effect immediately. */
  current(): SessionUser | null {
    if (!this.sessionUserId) return null;
    const u = one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', this.sessionUserId);
    if (!u || u.is_active !== 1) {
      this.sessionUserId = null;
      return null;
    }
    return toSession(u);
  }

  state(): AuthState {
    return { needsSetup: this.userCount() === 0, session: this.current() };
  }

  /** First run only: creates the first administrator. Refused once any user exists. */
  async setupFirstAdmin(
    input: IpcParsedInput<'setupFirstAdmin'> | SetupFirstAdminInput,
  ): Promise<SessionUser> {
    const hash = await hashPassword(input.password, this.scrypt);
    const now = this.options.now().toISOString();
    const id = randomUUID();
    transaction(this.db, () => {
      if (this.userCount() > 0)
        throw new AppError('FORBIDDEN', 'An administrator already exists. Sign in instead.');
      run(
        this.db,
        `INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', ?, ?, ?)`,
        id,
        input.username.trim(),
        input.displayName.trim(),
        hash,
        now,
        now,
      );
      if (this.options.clientBranding)
        applyClientBranding(this.db, this.options.clientBranding, id, now);
      writeAudit(this.db, {
        userId: id,
        action: 'user.setup_first_admin',
        entityType: 'user',
        entityId: id,
        summary: `First administrator "${input.username}" created`,
        at: this.options.now(),
      });
    });
    this.sessionUserId = id;
    return this.current()!;
  }

  /**
   * Checks a username/password with the same protections as sign-in (constant-time unknown
   * users, lockout after repeated failures, audited failures). Does not change the session.
   */
  private async checkCredentials(
    username: string,
    password: string,
    purpose: 'sign_in' | 'authorization',
  ): Promise<UserRow> {
    let now = this.options.now();
    const failedAction =
      purpose === 'sign_in' ? 'auth.sign_in_failed' : 'auth.authorization_failed';
    const what = purpose === 'sign_in' ? 'sign-in' : 'administrator authorisation';
    let u = one<UserRow>(this.db, 'SELECT * FROM users WHERE username = ?', username.trim());
    if (!u) {
      // Spend the same time as a real check so usernames cannot be probed by timing.
      this.dummyHash ??= hashPassword('not-a-real-password', this.scrypt);
      await verifyPassword(password, await this.dummyHash);
      writeAudit(this.db, {
        userId: null,
        action: failedAction,
        summary: `Failed ${what} for unknown user "${username.slice(0, 64)}"`,
        at: now,
      });
      throw new AppError('UNAUTHENTICATED', BAD_CREDENTIALS);
    }
    if (u.locked_until && u.locked_until > now.toISOString()) {
      const seconds = Math.ceil((Date.parse(u.locked_until) - now.getTime()) / 1000);
      throw new AppError(
        'RATE_LIMITED',
        `Too many failed attempts. Try again in ${seconds} seconds.`,
      );
    }
    const checkedHash = u.password_hash;
    const ok = await verifyPassword(password, checkedHash);
    // Scrypt yields to other sign-ins and administrator actions. Never apply a result to a
    // stale user row: that loses failed attempts and can accept a revoked password or account.
    u = one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', u.id);
    now = this.options.now();
    if (!u || u.password_hash !== checkedHash)
      throw new AppError('UNAUTHENTICATED', BAD_CREDENTIALS);
    if (u.locked_until && u.locked_until > now.toISOString())
      throw new AppError('RATE_LIMITED', 'Too many failed attempts. Try again in a minute.');
    if (!ok || u.is_active !== 1) {
      transaction(this.db, () => {
        const attempts = u.failed_attempts + 1;
        const lock = attempts >= this.maxFailed;
        run(
          this.db,
          'UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?',
          lock ? 0 : attempts,
          lock ? new Date(now.getTime() + this.lockoutMs).toISOString() : u.locked_until,
          now.toISOString(),
          u.id,
        );
        writeAudit(this.db, {
          userId: u.id,
          action: lock ? 'auth.locked_out' : failedAction,
          entityType: 'user',
          entityId: u.id,
          summary: lock
            ? `"${u.username}" locked for ${this.lockoutMs / 1000} s after ${attempts} failed attempts`
            : `Failed ${what} for "${u.username}"`,
          at: now,
        });
      });
      // Inactive accounts get the same message: do not reveal which part was wrong.
      throw new AppError('UNAUTHENTICATED', BAD_CREDENTIALS);
    }
    if (u.failed_attempts !== 0 || u.locked_until !== null)
      run(
        this.db,
        'UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
        now.toISOString(),
        u.id,
      );
    return u;
  }

  async signIn(input: SignInInput): Promise<SessionUser> {
    const user = await this.authenticate(input);
    this.sessionUserId = user.id;
    return user;
  }

  /**
   * Checks a sign-in (credentials, lockout, branch authorisation, audit) WITHOUT changing this
   * process's session. The branch engine uses it for cashiers signing in at LAN counters (M6B).
   */
  async authenticate(input: SignInInput, where?: { counterCode: string }): Promise<SessionUser> {
    const u = await this.checkCredentials(input.username, input.password, 'sign_in');
    // M6A: staff work only at branches they are authorised for. Administrators hold every
    // branch. (A database not yet migrated to M6A has no branches: unchanged behaviour.)
    const branch = localBranchId(this.db);
    if (branch && u.role !== 'admin' && !branchRoleOf(this.db, u.id, branch)) {
      writeAudit(this.db, {
        userId: u.id,
        action: 'auth.branch_denied',
        entityType: 'branch',
        entityId: branch,
        summary: `"${u.username}" is not authorised for this branch`,
        at: this.options.now(),
      });
      throw new AppError(
        'FORBIDDEN',
        'You are not authorised to work at this branch. Ask an administrator or the branch manager.',
      );
    }
    writeAudit(this.db, {
      userId: u.id,
      action: 'auth.sign_in',
      entityType: 'user',
      entityId: u.id,
      summary: where
        ? `"${u.username}" signed in at counter ${where.counterCode}`
        : `"${u.username}" signed in`,
      at: this.options.now(),
    });
    return toSession(u);
  }

  /**
   * A manager approves one action (e.g. a shift closing with a cash variance, Q-87): an
   * organization administrator, or a branch manager of this database's branch.
   */
  async verifyManager(username: string, password: string): Promise<SessionUser> {
    const u = await this.checkCredentials(username, password, 'authorization');
    const branch = localBranchId(this.db);
    if (u.role !== 'admin' && !(branch && branchRoleOf(this.db, u.id, branch) === 'branch_manager'))
      throw new AppError(
        'FORBIDDEN',
        'These credentials do not belong to a manager of this branch.',
      );
    return toSession(u);
  }

  /**
   * An administrator authorises one action (e.g. a refund) at the counter without signing in.
   * Returns that administrator; the cashier stays signed in. The action itself is audited by
   * the caller with both names.
   */
  async verifyAdministrator(username: string, password: string): Promise<SessionUser> {
    const u = await this.checkCredentials(username, password, 'authorization');
    if (u.role !== 'admin')
      throw new AppError('FORBIDDEN', 'These credentials do not belong to an administrator.');
    return toSession(u);
  }

  signOut(): void {
    const user = this.current();
    if (user)
      writeAudit(this.db, {
        userId: user.id,
        action: 'auth.sign_out',
        entityType: 'user',
        entityId: user.id,
        summary: `"${user.username}" signed out`,
        at: this.options.now(),
      });
    this.sessionUserId = null;
  }

  async changeOwnPassword(ctx: ActionContext, input: ChangeOwnPasswordInput): Promise<void> {
    const u = one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', ctx.actor.id);
    if (!u || !(await verifyPassword(input.currentPassword, u.password_hash))) {
      throw validationError({ currentPassword: 'Current password is incorrect' });
    }
    const hash = await hashPassword(input.newPassword, this.scrypt);
    transaction(this.db, () => {
      run(
        this.db,
        'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?',
        hash,
        ctx.now.toISOString(),
        u.id,
      );
      writeAudit(this.db, {
        userId: u.id,
        action: 'user.password_changed',
        entityType: 'user',
        entityId: u.id,
        summary: `"${u.username}" changed their password`,
        at: ctx.now,
      });
    });
  }

  // ---- Administrator recovery phrase -------------------------------------------------------
  // 6 groups of 4 letters/digits from an unambiguous 31-symbol alphabet (~118 bits). Shown once;
  // only a scrypt hash is kept. Using it resets that administrator's password and consumes it.
  private static readonly ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  static normalisePhrase(p: string): string {
    return p.toUpperCase().replace(/[^0-9A-Z]/g, '');
  }

  recoveryStatus(ctx: ActionContext): RecoveryStatus {
    const r = one<{ created_at: string }>(
      this.db,
      'SELECT created_at FROM admin_recovery_codes WHERE user_id = ?',
      ctx.actor.id,
    );
    return { hasPhrase: !!r, createdAt: r?.created_at ?? null };
  }

  async createRecoveryPhrase(ctx: ActionContext): Promise<RecoveryPhrase> {
    if (ctx.actor.role !== 'admin')
      throw new AppError('FORBIDDEN', 'Only an administrator can create a recovery phrase.');
    const a = AuthService.ALPHABET;
    const groups = Array.from({ length: 6 }, () =>
      Array.from({ length: 4 }, () => a[randomInt(a.length)]).join(''),
    );
    const phrase = groups.join('-');
    const hash = await hashPassword(AuthService.normalisePhrase(phrase), this.scrypt);
    const at = ctx.now.toISOString();
    transaction(this.db, () => {
      run(
        this.db,
        `INSERT INTO admin_recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET code_hash = excluded.code_hash, created_at = excluded.created_at`,
        ctx.actor.id,
        hash,
        at,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'auth.recovery_phrase_created',
        entityType: 'user',
        entityId: ctx.actor.id,
        summary: 'Created a new administrator recovery phrase (any earlier phrase stops working)',
        at: ctx.now,
      });
    });
    return { phrase, createdAt: at };
  }

  /** Forgotten administrator password: the recovery phrase sets a new one (offline, audited). */
  async recoverWithPhrase(input: RecoverWithPhraseInput): Promise<void> {
    let now = this.options.now();
    const generic = new AppError('UNAUTHENTICATED', 'Username or recovery phrase is incorrect.');
    // A missing username is unambiguous only for a single active administrator.
    // The enrolled phrase, rate limit and one-time consumption are still required.
    let u = input.username.trim()
      ? one<UserRow>(this.db, 'SELECT * FROM users WHERE username = ?', input.username.trim())
      : input.newUsername
        ? one<UserRow>(
            this.db,
            "SELECT * FROM users WHERE role='admin' AND is_active=1 AND (SELECT count(*) FROM users WHERE role='admin' AND is_active=1)=1",
          )
        : undefined;
    const code = u
      ? one<{ code_hash: string }>(
          this.db,
          'SELECT code_hash FROM admin_recovery_codes WHERE user_id = ?',
          u.id,
        )
      : undefined;
    if (u?.locked_until && u.locked_until > now.toISOString())
      throw new AppError('RATE_LIMITED', 'Too many failed attempts. Try again in a minute.');
    const given = AuthService.normalisePhrase(input.phrase);
    if (!u || !code || u.role !== 'admin' || u.is_active !== 1) {
      this.dummyHash ??= hashPassword('not-a-real-password', this.scrypt);
      await verifyPassword(given, await this.dummyHash);
      writeAudit(this.db, {
        userId: u?.id ?? null,
        action: 'auth.recovery_failed',
        summary: `Failed recovery-phrase reset for "${input.username.slice(0, 64)}"`,
        at: now,
      });
      throw generic;
    }
    const verified = await verifyPassword(given, code.code_hash);
    const initialHash = u.password_hash;
    u = one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', u.id);
    now = this.options.now();
    const currentCode = u
      ? one<{ code_hash: string }>(
          this.db,
          'SELECT code_hash FROM admin_recovery_codes WHERE user_id = ?',
          u.id,
        )
      : undefined;
    if (
      !u ||
      u.role !== 'admin' ||
      u.is_active !== 1 ||
      u.password_hash !== initialHash ||
      currentCode?.code_hash !== code.code_hash
    )
      throw generic;
    if (u.locked_until && u.locked_until > now.toISOString())
      throw new AppError('RATE_LIMITED', 'Too many failed attempts. Try again in a minute.');
    if (!verified) {
      transaction(this.db, () => {
        const attempts = u.failed_attempts + 1;
        const lock = attempts >= this.maxFailed;
        run(
          this.db,
          'UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?',
          lock ? 0 : attempts,
          lock ? new Date(now.getTime() + this.lockoutMs).toISOString() : u.locked_until,
          now.toISOString(),
          u.id,
        );
        writeAudit(this.db, {
          userId: u.id,
          action: 'auth.recovery_failed',
          entityType: 'user',
          entityId: u.id,
          summary: `Wrong recovery phrase for "${u.username}"`,
          at: now,
        });
      });
      throw generic;
    }
    const hash = await hashPassword(input.password, this.scrypt);
    const user = u;
    transaction(this.db, () => {
      const current = one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', user.id);
      now = this.options.now();
      if (
        !current ||
        current.role !== 'admin' ||
        current.is_active !== 1 ||
        current.password_hash !== user.password_hash
      )
        throw generic;
      if (current.locked_until && current.locked_until > now.toISOString())
        throw new AppError('RATE_LIMITED', 'Too many failed attempts. Try again in a minute.');
      // Consume exactly the phrase we verified, in the same transaction as the reset. A
      // concurrent reset or replacement must never reuse or delete a newer recovery phrase.
      const consumed = run(
        this.db,
        'DELETE FROM admin_recovery_codes WHERE user_id = ? AND code_hash = ?',
        user.id,
        code.code_hash,
      );
      if (consumed.changes !== 1 || current.username !== user.username) throw generic;
      if (input.newUsername && input.newUsername !== current.username) {
        if (
          one(
            this.db,
            'SELECT 1 FROM users WHERE username = ? AND id <> ?',
            input.newUsername,
            user.id,
          )
        ) {
          throw validationError({ newUsername: 'This username is already taken.' });
        }
        run(this.db, 'UPDATE users SET username = ? WHERE id = ?', input.newUsername, user.id);
        writeAudit(this.db, {
          userId: user.id,
          action: 'auth.username_changed',
          entityType: 'user',
          entityId: user.id,
          summary: 'Administrator username changed during verified recovery',
          at: now,
        });
      }
      run(
        this.db,
        'UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
        hash,
        now.toISOString(),
        user.id,
      );
      writeAudit(this.db, {
        userId: user.id,
        action: 'auth.recovery_used',
        entityType: 'user',
        entityId: user.id,
        summary: `"${user.username}" reset their password with the recovery phrase (phrase used up)`,
        at: now,
      });
    });
  }

  listUsers(): UserSummary[] {
    const branch = localBranchId(this.db);
    return all<UserRow & { branch_role: 'cashier' | 'branch_manager' | null }>(
      this.db,
      `SELECT u.*, (SELECT r.role FROM user_branch_roles r WHERE r.user_id = u.id AND r.branch_id = ?) AS branch_role
         FROM users u ORDER BY u.is_active DESC, u.role, u.display_name`,
      branch ?? '',
    ).map((u) => ({ ...toSummary(u), branchRole: u.role === 'admin' ? null : u.branch_role }));
  }

  async createUser(ctx: ActionContext, input: CreateUserInput): Promise<UserSummary> {
    const hash = await hashPassword(input.password, this.scrypt);
    const id = randomUUID();
    const now = ctx.now.toISOString();
    transaction(this.db, () => {
      if (one(this.db, 'SELECT 1 FROM users WHERE username = ?', input.username.trim())) {
        throw validationError({ username: 'This username is already taken' });
      }
      run(
        this.db,
        `INSERT INTO users (id, username, display_name, role, password_hash, created_at, created_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        input.username.trim(),
        input.displayName.trim(),
        input.role,
        hash,
        now,
        ctx.actor.id,
        now,
      );
      // New staff work at this database's branch until reassigned (M6A).
      const branch = localBranchId(this.db);
      if (branch && input.role !== 'admin')
        run(
          this.db,
          `INSERT INTO user_branch_roles (user_id, branch_id, role, granted_at, granted_by)
           VALUES (?, ?, 'cashier', ?, ?)`,
          id,
          branch,
          now,
          ctx.actor.id,
        );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'user.create',
        entityType: 'user',
        entityId: id,
        summary: `Created ${input.role} "${input.username}"`,
        at: ctx.now,
      });
    });
    return toSummary(one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', id)!);
  }

  /** Administrator sets a new password for someone who forgot theirs; clears any lockout. */
  async resetUserPassword(
    ctx: ActionContext,
    input: { userId: string; password: string },
  ): Promise<UserSummary> {
    const hash = await hashPassword(input.password, this.scrypt);
    return transaction(this.db, () => {
      const u = one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', input.userId);
      if (!u) throw new AppError('NOT_FOUND', 'User was not found.');
      run(
        this.db,
        'UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
        hash,
        ctx.now.toISOString(),
        u.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'user.password_reset',
        entityType: 'user',
        entityId: u.id,
        summary: `Reset the password of "${u.username}"`,
        at: ctx.now,
      });
      return toSummary(one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', u.id)!);
    });
  }

  setUserActive(ctx: ActionContext, input: { userId: string; isActive: boolean }): UserSummary {
    return transaction(this.db, () => {
      const u = one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', input.userId);
      if (!u) throw new AppError('NOT_FOUND', 'User was not found.');
      if (!input.isActive && u.id === ctx.actor.id)
        throw new AppError('VALIDATION', 'You cannot deactivate your own account.');
      if (!input.isActive && u.role === 'admin') {
        const admins =
          one<{ n: number }>(
            this.db,
            "SELECT count(*) AS n FROM users WHERE role = 'admin' AND is_active = 1",
          )?.n ?? 0;
        if (admins <= 1)
          throw new AppError('VALIDATION', 'At least one active administrator is required.');
      }
      run(
        this.db,
        'UPDATE users SET is_active = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
        input.isActive,
        ctx.now.toISOString(),
        u.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: input.isActive ? 'user.activate' : 'user.deactivate',
        entityType: 'user',
        entityId: u.id,
        summary: `${input.isActive ? 'Activated' : 'Deactivated'} "${u.username}"`,
        at: ctx.now,
      });
      return toSummary(one<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', u.id)!);
    });
  }
}
