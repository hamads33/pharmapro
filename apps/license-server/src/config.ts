import { z } from 'zod';

const flag = z
  .enum(['0', '1'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '1'));

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LICENSE_DATABASE_URL: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || /^postgres(ql)?:\/\//.test(v), {
      message: 'must be a postgres:// or postgresql:// connection string',
    }),
  LICENSE_ADMIN_ORIGINS: z
    .string()
    .default('http://localhost:5175')
    .transform((v) =>
      v
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url())),
  LICENSE_SESSION_SECRET: z.string().min(32).optional(),
  LICENSE_MFA_KEY: z.string().min(32).optional(),
  LICENSE_OWNER_CONNECTIONS: z.string().optional(),
  LICENSE_SIGNING_KEY_FILE: z.string().min(1).optional(),
  LICENSE_SIGNING_KID: z
    .string()
    .regex(/^[A-Za-z0-9_-]{4,64}$/)
    .optional(),
  /** Release (update manifest) signing key: SEPARATE from the licence key. */
  LICENSE_RELEASE_KEY_FILE: z.string().min(1).optional(),
  LICENSE_RELEASE_KID: z
    .string()
    .regex(/^[A-Za-z0-9_-]{4,64}$/)
    .optional(),
  LICENSE_COOKIE_SECURE: flag,
  TRUST_PROXY: flag,
});

export type LicenseConfig = Omit<
  z.infer<typeof ConfigSchema>,
  'LICENSE_COOKIE_SECURE' | 'TRUST_PROXY'
> & { LICENSE_COOKIE_SECURE: boolean; TRUST_PROXY: boolean };

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Validates the environment; messages name variables but never echo values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): LicenseConfig {
  const r = ConfigSchema.safeParse(env);
  const fail = (lines: string[]) => {
    throw new ConfigError(`Invalid licensing server configuration:\n${lines.join('\n')}`);
  };
  if (!r.success)
    fail(r.error.issues.map((i) => `  - ${i.path.join('.') || 'config'}: ${i.message}`));
  const c = r.data!;
  const production = c.NODE_ENV === 'production';
  if (production) {
    const missing = [
      'LICENSE_DATABASE_URL',
      'LICENSE_SESSION_SECRET',
      'LICENSE_MFA_KEY',
      'LICENSE_SIGNING_KEY_FILE',
      'LICENSE_SIGNING_KID',
    ].filter((k) => !c[k as keyof typeof c]);
    if (missing.length) fail(missing.map((k) => `  - ${k}: required when NODE_ENV=production`));
    if (c.LICENSE_SESSION_SECRET === c.LICENSE_MFA_KEY)
      fail(['  - LICENSE_MFA_KEY: must differ from LICENSE_SESSION_SECRET']);
    if (c.LICENSE_COOKIE_SECURE === false)
      fail(['  - LICENSE_COOKIE_SECURE: cannot be 0 in production']);
  }
  return {
    ...c,
    LICENSE_COOKIE_SECURE: c.LICENSE_COOKIE_SECURE ?? true,
    TRUST_PROXY: c.TRUST_PROXY ?? false,
  };
}
