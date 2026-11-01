import { z } from 'zod';
import { isValidIsoDate } from '@pharmapro/domain';

export const Id = z.uuid({ message: 'Invalid identifier' });

/** Trimmed text with a maximum length; empty string allowed. */
export const Text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters`);
/** Trimmed text that must not be empty. */
export const RequiredText = (max: number, label = 'This field') =>
  z.string().trim().min(1, `${label} is required`).max(max, `Use at most ${max} characters`);
/** Optional text: empty input becomes null. */
export const OptionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable();

export const IsoDate = z.string().refine(isValidIsoDate, 'Enter a valid date');
export const Paisa = z
  .number({ message: 'Enter an amount' })
  .int('Amount must be in whole paisa')
  .min(0, 'Amount cannot be negative')
  .max(100_000_000_00, 'Amount is too large');
export const Quantity = z
  .number({ message: 'Enter a quantity' })
  .int('Use whole numbers')
  .min(1, 'Quantity must be at least 1')
  .max(1_000_000, 'Quantity is too large');

export const PageInput = {
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
};

export const ErrorCode = z.enum([
  'VALIDATION',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  // A safety check stopped the action until someone fixes the cause (e.g. PC clock went back).
  'BLOCKED',
  // The commercial licence does not allow this (new sales/purchases, first setup) right now.
  'LICENSE_REQUIRED',
  // M6B: a LAN counter sent a sale/return but could not learn whether the main counter saved it.
  // The bill is kept with the same id; completing it again can never record it twice.
  'OUTCOME_UNKNOWN',
  'UNAVAILABLE',
  'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const IpcError = z.object({
  code: ErrorCode,
  /** Plain-language message suitable for staff (UX-11). */
  message: z.string(),
  /** Field path ("lines.2.expiryDate") -> message, for form validation. */
  fieldErrors: z.record(z.string(), z.string()).optional(),
});
export type IpcError = z.infer<typeof IpcError>;

export type IpcResponse<T> = { ok: true; data: T } | { ok: false; error: IpcError };

/** Converts zod issues to a flat field-error map (first message per path). */
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.') || '_';
    out[key] ??= issue.message;
  }
  return out;
}
