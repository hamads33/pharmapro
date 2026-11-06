import { z } from 'zod';

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  OWNER_SUPPORT_ENABLED: z.enum(['0', '1']).default('0'),
  OWNER_SUPPORT_SECRET: z.string().min(32).optional(),
  OWNER_SUPPORT_CUSTOMER_ID: z.string().min(1).max(80).optional(),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5174')
    .transform((value) =>
      value
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url())),
  DATABASE_URL: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || /^postgres(ql)?:\/\//.test(v), {
      message: 'must be a postgres:// or postgresql:// connection string',
    }),
  DATABASE_HEALTH_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(2000),
  /** HMAC key for owner-session CSRF tokens; required (≥ 32 chars) in production. */
  OWNER_SESSION_SECRET: z.string().min(32).optional(),
  /**
   * Encrypts owner two-step verification secrets and keys recovery-code hashes. Required
   * (≥ 32 chars, different from OWNER_SESSION_SECRET) in production. Keep it stable: changing it
   * makes every enrolled authenticator unusable (operator then resets two-step verification).
   */
  OWNER_MFA_KEY: z.string().min(32).optional(),
  /**
   * Two-step verification required for every owner account (Q-70). Always on in production
   * (setting 0 there is refused); off by default in development and tests.
   */
  OWNER_MFA_REQUIRED: z.enum(['0', '1']).optional(),
  /** Owner cookies are Secure (HTTPS only) unless explicitly disabled outside production. */
  OWNER_COOKIE_SECURE: z
    .enum(['0', '1'])
    .default('1')
    .transform((v) => v === '1'),
  /** Cashier names in owner reports, only after the owner approved it (DECISIONS Q-50). */
  OWNER_CASHIER_REPORTS: z
    .enum(['0', '1'])
    .default('0')
    .transform((v) => v === '1'),
  /** Set to 1 only when a TLS reverse proxy you control sits in front (client IP for limits). */
  TRUST_PROXY: z
    .enum(['0', '1'])
    .default('0')
    .transform((v) => v === '1'),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * Validates environment configuration. Error messages name the variable and the problem but
 * never echo values, so a malformed secret is not written to logs.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (i) => `  - ${i.path.join('.') || 'config'}: ${i.message}`,
    );
    throw new ConfigError(`Invalid API configuration:\n${problems.join('\n')}`);
  }
  if (result.data.NODE_ENV === 'production' && !result.data.DATABASE_URL) {
    throw new ConfigError(
      'Invalid API configuration:\n  - DATABASE_URL: required when NODE_ENV=production',
    );
  }
  if (
    result.data.NODE_ENV === 'production' &&
    (!result.data.OWNER_SESSION_SECRET || !result.data.OWNER_COOKIE_SECURE)
  ) {
    throw new ConfigError(
      'Invalid API configuration:\n  - OWNER_SESSION_SECRET (32+ characters) and OWNER_COOKIE_SECURE=1 are required when NODE_ENV=production',
    );
  }
  if (result.data.NODE_ENV === 'production' && result.data.OWNER_MFA_REQUIRED === '0') {
    throw new ConfigError(
      'Invalid API configuration:\n  - OWNER_MFA_REQUIRED: two-step verification cannot be switched off when NODE_ENV=production',
    );
  }
  if (
    result.data.NODE_ENV === 'production' &&
    (!result.data.OWNER_MFA_KEY || result.data.OWNER_MFA_KEY === result.data.OWNER_SESSION_SECRET)
  ) {
    throw new ConfigError(
      'Invalid API configuration:\n  - OWNER_MFA_KEY (32+ characters, different from OWNER_SESSION_SECRET) is required when NODE_ENV=production',
    );
  }
  return result.data;
}
