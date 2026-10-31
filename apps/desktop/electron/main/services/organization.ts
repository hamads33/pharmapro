import { randomUUID } from 'node:crypto';
import type {
  BranchRole,
  BranchSummary,
  CounterSummary,
  EffectiveAccess,
  OrganizationStructure,
  Permission,
} from '@pharmapro/contracts';
import { all, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError, validationError } from '../errors';
import { writeAudit } from './audit';
import type { ActionContext } from './context';

/**
 * Organization → branches → counters (M6A, docs/adr/ADR-M6.md).
 *
 * This database belongs to exactly ONE branch (`is_local = 1`) and is its only writer. Other
 * branches may be registered here (for user assignment and, later, transfers and reporting),
 * but this database never transacts for them. Counters other than the local main counter are
 * created `pending`: pairing them to the branch engine over the LAN is M6B.
 *
 * Authorization is branch-scoped:
 *   organization administrator  users.role = 'admin'  every permission, every branch
 *   branch manager              user_branch_roles      manage that branch, its counters and cashiers
 *   cashier                     user_branch_roles      sell at that branch
 * A user with no role at this database's branch cannot sign in here.
 */

const ROLE_PERMISSIONS: Record<'org_admin' | BranchRole, readonly Permission[]> = {
  org_admin: [
    'org.manage',
    'branch.create',
    'branch.manage',
    'branch.view',
    'counter.manage',
    'staff.assign_cashier',
    'staff.assign_manager',
    'sales.sell',
  ],
  branch_manager: [
    'branch.manage',
    'branch.view',
    'counter.manage',
    'staff.assign_cashier',
    'sales.sell',
  ],
  cashier: ['branch.view', 'sales.sell'],
};

interface BranchRow {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  status: 'active' | 'inactive';
  is_local: number;
  created_at: string;
  updated_at: string;
}
interface CounterRow {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  kind: 'main' | 'client';
  status: 'active' | 'pending' | 'revoked';
  is_local: number;
  created_at: string;
  revoked_at: string | null;
}

/** The branch this database belongs to, or null on a database not yet migrated to M6A. */
export function localBranchId(db: LocalDatabase): string | null {
  const table = one(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'branches'");
  if (!table) return null;
  return one<{ id: string }>(db, 'SELECT id FROM branches WHERE is_local = 1')?.id ?? null;
}

/** The role a non-administrator holds at a branch (null: not authorised there). */
export function branchRoleOf(
  db: LocalDatabase,
  userId: string,
  branchId: string,
): BranchRole | null {
  return (
    one<{ role: BranchRole }>(
      db,
      'SELECT role FROM user_branch_roles WHERE user_id = ? AND branch_id = ?',
      userId,
      branchId,
    )?.role ?? null
  );
}

const toBranch = (b: BranchRow): BranchSummary => ({
  id: b.id,
  code: b.code,
  name: b.name,
  status: b.status,
  isLocal: b.is_local === 1,
  createdAt: b.created_at,
});
const toCounter = (c: CounterRow): CounterSummary => ({
  id: c.id,
  branchId: c.branch_id,
  code: c.code,
  name: c.name,
  kind: c.kind,
  status: c.status,
  isLocal: c.is_local === 1,
  createdAt: c.created_at,
  revokedAt: c.revoked_at,
});

export class OrganizationService {
  constructor(private readonly db: LocalDatabase) {}

  private local(): BranchRow {
    const b = one<BranchRow>(this.db, 'SELECT * FROM branches WHERE is_local = 1');
    if (!b) throw new AppError('UNAVAILABLE', 'This database has no branch identity yet.');
    return b;
  }

  private branch(id: string): BranchRow {
    const b = one<BranchRow>(this.db, 'SELECT * FROM branches WHERE id = ?', id);
    if (!b) throw new AppError('NOT_FOUND', 'Branch was not found.');
    return b;
  }

  private counter(id: string): CounterRow {
    const c = one<CounterRow>(this.db, 'SELECT * FROM counters WHERE id = ?', id);
    if (!c) throw new AppError('NOT_FOUND', 'Counter was not found.');
    return c;
  }

  /** What the acting user may do at a branch (defaults to this database's branch). */
  access(userId: string, branchId = this.local().id): EffectiveAccess {
    const u = one<{ role: string; is_active: number }>(
      this.db,
      'SELECT role, is_active FROM users WHERE id = ?',
      userId,
    );
    if (!u || u.is_active !== 1) return { branchId, role: null, permissions: [] };
    if (u.role === 'admin')
      return { branchId, role: 'org_admin', permissions: [...ROLE_PERMISSIONS.org_admin] };
    const role = branchRoleOf(this.db, userId, branchId);
    return { branchId, role, permissions: role ? [...ROLE_PERMISSIONS[role]] : [] };
  }

  private require(ctx: ActionContext, permission: Permission, branchId?: string) {
    const a = this.access(ctx.actor.id, branchId);
    if (!a.permissions.includes(permission)) {
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'auth.authorization_failed',
        entityType: 'branch',
        entityId: a.branchId,
        summary: `Denied ${permission} at branch ${a.branchId}`,
        at: ctx.now,
      });
      throw new AppError('FORBIDDEN', 'You are not authorised to do this at this branch.');
    }
  }

  structure(ctx: ActionContext): OrganizationStructure {
    const org = one<{ id: string; name: string }>(this.db, 'SELECT id, name FROM organizations');
    if (!org) throw new AppError('UNAVAILABLE', 'This database has no organization identity yet.');
    const local = this.local();
    const access = this.access(ctx.actor.id, local.id);
    // Branch staff see only branches they are authorised for; administrators see all.
    const visible =
      access.role === 'org_admin'
        ? all<BranchRow>(this.db, 'SELECT * FROM branches ORDER BY is_local DESC, code')
        : all<BranchRow>(
            this.db,
            `SELECT b.* FROM branches b JOIN user_branch_roles r ON r.branch_id = b.id
              WHERE r.user_id = ? ORDER BY b.is_local DESC, b.code`,
            ctx.actor.id,
          );
    const ids = visible.map((b) => b.id);
    const counters = all<CounterRow>(this.db, 'SELECT * FROM counters ORDER BY branch_id, code')
      .filter((c) => ids.includes(c.branch_id))
      .map(toCounter);
    return {
      organization: org,
      localBranchId: local.id,
      localCounterId: one<{ id: string }>(this.db, 'SELECT id FROM counters WHERE is_local = 1')!
        .id,
      branches: visible.map(toBranch),
      counters,
      access,
    };
  }

  renameOrganization(ctx: ActionContext, name: string) {
    this.require(ctx, 'org.manage');
    transaction(this.db, () => {
      const org = one<{ id: string; name: string }>(this.db, 'SELECT id, name FROM organizations')!;
      run(
        this.db,
        'UPDATE organizations SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?',
        name.trim(),
        ctx.now.toISOString(),
        ctx.actor.id,
        org.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'org.renamed',
        entityType: 'organization',
        entityId: org.id,
        summary: `Organization renamed from "${org.name}" to "${name.trim()}"`,
        at: ctx.now,
      });
    });
    return this.structure(ctx);
  }

  /** Registers another branch of the organization. It never transacts in this database. */
  createBranch(ctx: ActionContext, input: { code: string; name: string }) {
    const id = `br_${randomUUID().replaceAll('-', '')}`;
    this.require(ctx, 'branch.create');
    transaction(this.db, () => {
      const code = input.code.trim().toUpperCase();
      if (one(this.db, 'SELECT 1 FROM branches WHERE code = ?', code))
        throw validationError({ code: 'This branch code is already used' });
      if (one(this.db, 'SELECT 1 FROM branches WHERE lower(name) = lower(?)', input.name.trim()))
        throw validationError({ name: 'A branch with this name already exists' });
      const org = one<{ id: string }>(this.db, 'SELECT id FROM organizations')!;
      const now = ctx.now.toISOString();
      run(
        this.db,
        `INSERT INTO branches (id, organization_id, code, name, status, is_local, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, 'active', 0, ?, ?, ?, ?)`,
        id,
        org.id,
        code,
        input.name.trim(),
        now,
        ctx.actor.id,
        now,
        ctx.actor.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'branch.created',
        entityType: 'branch',
        entityId: id,
        summary: `Branch ${code} "${input.name.trim()}" registered`,
        at: ctx.now,
      });
    });
    return this.structure(ctx);
  }

  renameBranch(ctx: ActionContext, input: { branchId: string; name: string }) {
    this.require(ctx, 'branch.manage', this.branch(input.branchId).id);
    transaction(this.db, () => {
      const b = this.branch(input.branchId);
      const name = input.name.trim();
      if (
        one(this.db, 'SELECT 1 FROM branches WHERE lower(name) = lower(?) AND id <> ?', name, b.id)
      )
        throw validationError({ name: 'A branch with this name already exists' });
      run(
        this.db,
        'UPDATE branches SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?',
        name,
        ctx.now.toISOString(),
        ctx.actor.id,
        b.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'branch.renamed',
        entityType: 'branch',
        entityId: b.id,
        summary: `Branch ${b.code} renamed from "${b.name}" to "${name}"`,
        at: ctx.now,
      });
    });
    return this.structure(ctx);
  }

  /**
   * Deactivates or reactivates a REMOTE branch. This database's own branch can never be
   * deactivated here: checkout, records, backups and recovery must keep working.
   */
  setBranchActive(ctx: ActionContext, input: { branchId: string; active: boolean }) {
    this.require(ctx, 'branch.create');
    transaction(this.db, () => {
      const b = this.branch(input.branchId);
      if (b.is_local === 1)
        throw new AppError(
          'CONFLICT',
          'This computer’s own branch cannot be deactivated. Branch closure and data migration are a supervised procedure (docs/M6_MIGRATION_PLAN.md).',
        );
      const status = input.active ? 'active' : 'inactive';
      if (b.status === status) return;
      run(
        this.db,
        'UPDATE branches SET status = ?, updated_at = ?, updated_by = ? WHERE id = ?',
        status,
        ctx.now.toISOString(),
        ctx.actor.id,
        b.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: input.active ? 'branch.reactivated' : 'branch.deactivated',
        entityType: 'branch',
        entityId: b.id,
        summary: `Branch ${b.code} ${input.active ? 'reactivated' : 'deactivated'}`,
        at: ctx.now,
      });
    });
    return this.structure(ctx);
  }

  /** Adds a checkout counter to this branch, pending LAN pairing (M6B). */
  createCounter(ctx: ActionContext, input: { code: string; name: string }) {
    const id = `ctr_${randomUUID().replaceAll('-', '')}`;
    this.require(ctx, 'counter.manage', this.local().id);
    transaction(this.db, () => {
      const b = this.local();
      const code = input.code.trim().toUpperCase();
      if (one(this.db, 'SELECT 1 FROM counters WHERE branch_id = ? AND code = ?', b.id, code))
        throw validationError({ code: 'This counter number is already used at this branch' });
      const now = ctx.now.toISOString();
      run(
        this.db,
        `INSERT INTO counters (id, branch_id, code, name, kind, status, is_local, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, 'client', 'pending', 0, ?, ?, ?, ?)`,
        id,
        b.id,
        code,
        input.name.trim(),
        now,
        ctx.actor.id,
        now,
        ctx.actor.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'counter.created',
        entityType: 'counter',
        entityId: id,
        summary: `Counter ${code} "${input.name.trim()}" added to branch ${b.code} (pending pairing)`,
        at: ctx.now,
      });
    });
    return this.structure(ctx);
  }

  renameCounter(ctx: ActionContext, input: { counterId: string; name: string }) {
    this.require(ctx, 'counter.manage', this.counter(input.counterId).branch_id);
    transaction(this.db, () => {
      const c = this.counter(input.counterId);
      run(
        this.db,
        'UPDATE counters SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?',
        input.name.trim(),
        ctx.now.toISOString(),
        ctx.actor.id,
        c.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'counter.renamed',
        entityType: 'counter',
        entityId: c.id,
        summary: `Counter ${c.code} renamed from "${c.name}" to "${input.name.trim()}"`,
        at: ctx.now,
      });
    });
    return this.structure(ctx);
  }

  /** Revocation is final. The main counter (the branch engine's own PC) cannot be revoked. */
  revokeCounter(ctx: ActionContext, input: { counterId: string; reason: string }) {
    this.require(ctx, 'counter.manage', this.counter(input.counterId).branch_id);
    transaction(this.db, () => {
      const c = this.counter(input.counterId);
      if (c.kind === 'main')
        throw new AppError(
          'CONFLICT',
          'The main counter hosts this branch’s records and cannot be revoked. Replacing the main PC is a supervised procedure (docs/M6_DEPLOYMENT_OPTION_A.md).',
        );
      if (c.status === 'revoked') return;
      const now = ctx.now.toISOString();
      run(
        this.db,
        "UPDATE counters SET status = 'revoked', revoked_at = ?, updated_at = ?, updated_by = ? WHERE id = ?",
        now,
        now,
        ctx.actor.id,
        c.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'counter.revoked',
        entityType: 'counter',
        entityId: c.id,
        summary: `Counter ${c.code} "${c.name}" revoked: ${input.reason.trim()}`,
        at: ctx.now,
      });
    });
    return this.structure(ctx);
  }

  /**
   * Grants, changes or removes a user's role at a branch. Branch managers may manage cashiers of
   * their own branch only; making someone a branch manager needs an organization administrator.
   * Administrators hold every branch implicitly and get no row.
   */
  setUserBranchRole(
    ctx: ActionContext,
    input: { userId: string; branchId: string; role: BranchRole | null },
  ) {
    const b = this.branch(input.branchId);
    {
      const target = one<{ role: string }>(
        this.db,
        'SELECT role FROM users WHERE id = ?',
        input.userId,
      );
      const current = target ? branchRoleOf(this.db, input.userId, b.id) : null;
      const touchesManager = input.role === 'branch_manager' || current === 'branch_manager';
      this.require(ctx, touchesManager ? 'staff.assign_manager' : 'staff.assign_cashier', b.id);
    }
    transaction(this.db, () => {
      const target = one<{ id: string; username: string; role: string }>(
        this.db,
        'SELECT id, username, role FROM users WHERE id = ?',
        input.userId,
      );
      if (!target) throw new AppError('NOT_FOUND', 'User was not found.');
      if (target.role === 'admin')
        throw new AppError(
          'CONFLICT',
          'Organization administrators are authorised for every branch already.',
        );
      const current = branchRoleOf(this.db, target.id, b.id);
      if (current === input.role) return;
      if (input.role === null)
        run(
          this.db,
          'DELETE FROM user_branch_roles WHERE user_id = ? AND branch_id = ?',
          target.id,
          b.id,
        );
      else
        run(
          this.db,
          `INSERT INTO user_branch_roles (user_id, branch_id, role, granted_at, granted_by)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, branch_id) DO UPDATE SET role = excluded.role,
             granted_at = excluded.granted_at, granted_by = excluded.granted_by`,
          target.id,
          b.id,
          input.role,
          ctx.now.toISOString(),
          ctx.actor.id,
        );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'staff.branch_role_changed',
        entityType: 'user',
        entityId: target.id,
        summary: `"${target.username}" at branch ${b.code}: ${current ?? 'no access'} → ${input.role ?? 'no access'}`,
        details: { branchId: b.id, from: current, to: input.role },
        at: ctx.now,
      });
    });
    return this.structure(ctx);
  }
}
