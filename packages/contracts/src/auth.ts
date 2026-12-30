import { z } from 'zod';
import { Id } from './common';

export const Role = z.enum(['admin', 'cashier']);
export type Role = z.infer<typeof Role>;

export const Username = z
  .string()
  .trim()
  .min(3, 'Use at least 3 characters')
  .max(32, 'Use at most 32 characters')
  .regex(/^[A-Za-z0-9._-]+$/, 'Use letters, numbers, dot, dash or underscore');

/** Provisional policy (Q-09): 8+ characters for every role; no complexity rules. */
export const NewPassword = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters');

export const SessionUser = z.object({
  id: Id,
  username: z.string(),
  displayName: z.string(),
  role: Role,
});
export type SessionUser = z.infer<typeof SessionUser>;

export const AuthState = z.object({ needsSetup: z.boolean(), session: SessionUser.nullable() });
export type AuthState = z.infer<typeof AuthState>;

const passwordsMatch = (v: { password: string; confirmPassword: string }) =>
  v.password === v.confirmPassword;
const mismatch = { path: ['confirmPassword'], message: 'Passwords do not match' };
const DisplayName = z.string().trim().min(1, 'Name is required').max(60);

export const SetupFirstAdminInput = z
  .object({
    username: Username,
    displayName: DisplayName,
    password: NewPassword,
    confirmPassword: z.string(),
  })
  .refine(passwordsMatch, mismatch);
export type SetupFirstAdminInput = z.input<typeof SetupFirstAdminInput>;

export const SignInInput = z.object({
  username: z.string().trim().min(1, 'Enter your username').max(64),
  password: z.string().min(1, 'Enter your password').max(128),
});
export type SignInInput = z.input<typeof SignInInput>;

export const CreateUserInput = z
  .object({
    username: Username,
    displayName: DisplayName,
    role: Role,
    password: NewPassword,
    confirmPassword: z.string(),
  })
  .refine(passwordsMatch, mismatch);
export type CreateUserInput = z.input<typeof CreateUserInput>;

export const ChangeOwnPasswordInput = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: NewPassword,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });
export type ChangeOwnPasswordInput = z.input<typeof ChangeOwnPasswordInput>;

export const SetUserActiveInput = z.object({ userId: Id, isActive: z.boolean() });

export const UserSummary = z.object({
  id: Id,
  username: z.string(),
  displayName: z.string(),
  role: Role,
  isActive: z.boolean(),
  createdAt: z.string(),
  /** Role at this computer's branch (M6A); null for administrators or unassigned staff. */
  branchRole: z.enum(['cashier', 'branch_manager']).nullable().optional(),
});
export type UserSummary = z.infer<typeof UserSummary>;

export const ResetUserPasswordInput = z
  .object({ userId: Id, password: NewPassword, confirmPassword: z.string() })
  .refine(passwordsMatch, mismatch);
export type ResetUserPasswordInput = z.input<typeof ResetUserPasswordInput>;

/** Administrator recovery phrase (shown once; only a slow hash is kept). */
export const RecoveryPhrase = z.object({ phrase: z.string(), createdAt: z.string() });
export type RecoveryPhrase = z.infer<typeof RecoveryPhrase>;
export const RecoveryStatus = z.object({
  hasPhrase: z.boolean(),
  createdAt: z.string().nullable(),
});
export type RecoveryStatus = z.infer<typeof RecoveryStatus>;
export const RecoverWithPhraseInput = z
  .object({
    username: z.string().trim().max(64),
    newUsername: Username.optional(),
    phrase: z.string().trim().min(1, 'Enter the recovery phrase').max(200),
    password: NewPassword,
    confirmPassword: z.string(),
  })
  .refine((v) => !!v.username || !!v.newUsername, {
    path: ['newUsername'],
    message: 'Enter a new username if you forgot your current one.',
  })
  .refine(passwordsMatch, mismatch);
export type RecoverWithPhraseInput = z.input<typeof RecoverWithPhraseInput>;
