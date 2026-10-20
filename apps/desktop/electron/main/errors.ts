import type { ErrorCode } from '@pharmapro/contracts';

/** An expected, staff-presentable failure. Anything else is reported as INTERNAL. */
export class AppError extends Error {
  override name = 'AppError';
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

export const validationError = (
  fieldErrors: Record<string, string>,
  message = 'Please correct the highlighted fields.',
) => new AppError('VALIDATION', message, fieldErrors);
export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} was not found.`);
