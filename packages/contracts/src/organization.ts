import { z } from 'zod';
import { Id } from './common';

/**
 * Organization → branches → counters (M6A). Identifiers are immutable prefixed ids
 * (org_…, br_…, ctr_…); display names are never keys. See docs/adr/ADR-M6.md.
 */
export const BranchId = z.string().regex(/^br_[0-9a-z]{4,61}$/, 'Invalid branch');
export const CounterId = z.string().regex(/^ctr_[0-9a-z]{4,60}$/, 'Invalid counter');

export const BranchRole = z.enum(['cashier', 'branch_manager']);
export type BranchRole = z.infer<typeof BranchRole>;

export const Permission = z.enum([
  'org.manage',
  'branch.create',
  'branch.manage',
  'branch.view',
  'counter.manage',
  'staff.assign_cashier',
  'staff.assign_manager',
  'sales.sell',
]);
export type Permission = z.infer<typeof Permission>;

export const EffectiveAccess = z.object({
  branchId: z.string(),
  /** null: not authorised at this branch. */
  role: z.enum(['org_admin', 'cashier', 'branch_manager']).nullable(),
  permissions: z.array(Permission),
});
export type EffectiveAccess = z.infer<typeof EffectiveAccess>;

export const BranchSummary = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  status: z.enum(['active', 'inactive']),
  /** The branch this computer's database belongs to (the only one it transacts for). */
  isLocal: z.boolean(),
  createdAt: z.string(),
});
export type BranchSummary = z.infer<typeof BranchSummary>;

export const CounterSummary = z.object({
  id: z.string(),
  branchId: z.string(),
  code: z.string(),
  name: z.string(),
  /** main: hosts the branch transaction engine (Option A). client: LAN checkout (M6B). */
  kind: z.enum(['main', 'client']),
  status: z.enum(['active', 'pending', 'revoked']),
  isLocal: z.boolean(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type CounterSummary = z.infer<typeof CounterSummary>;

export const OrganizationStructure = z.object({
  organization: z.object({ id: z.string(), name: z.string() }),
  localBranchId: z.string(),
  localCounterId: z.string(),
  /** Only branches the signed-in user is authorised for (all for an administrator). */
  branches: z.array(BranchSummary),
  counters: z.array(CounterSummary),
  access: EffectiveAccess,
});
export type OrganizationStructure = z.infer<typeof OrganizationStructure>;

const Name = (max: number) => z.string().trim().min(1, 'Name is required').max(max);
const Code = (max: number, what: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      new RegExp(`^[0-9A-Z]{${max === 8 ? 2 : 1},${max}}$`),
      `${what}: letters and digits only`,
    );

export const RenameOrganizationInput = z.object({ name: Name(80) }).strict();
export const CreateBranchInput = z
  .object({ code: Code(8, 'Branch code'), name: Name(80) })
  .strict();
export const RenameBranchInput = z.object({ branchId: BranchId, name: Name(80) }).strict();
export const SetBranchActiveInput = z.object({ branchId: BranchId, active: z.boolean() }).strict();
export const CreateCounterInput = z
  .object({ code: Code(4, 'Counter number'), name: Name(60) })
  .strict();
export const RenameCounterInput = z.object({ counterId: CounterId, name: Name(60) }).strict();
export const RevokeCounterInput = z
  .object({ counterId: CounterId, reason: z.string().trim().min(3, 'Give a reason').max(200) })
  .strict();
export const SetUserBranchRoleInput = z
  .object({ userId: Id, branchId: BranchId, role: BranchRole.nullable() })
  .strict();
