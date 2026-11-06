import type { ArtifactProbe } from './platform/releases';
import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';
import { b64u, rawPublicKey } from '@pharmapro/licensing';
import { buildLicenseApp } from './app';
import { base32Decode, mfaKey, stepOf, totpAt } from './auth/totp';
import type { VendorRole } from './auth/permissions';
import { VendorAuth } from './auth/vendor-auth';
import { loadConfig } from './config';
import type { Signer } from './licensing/signer';
import { freshLicenseDatabase } from './test-db';

/** Shared harness for licensing-server tests (real PostgreSQL, real sign-in with MFA). */
export const cleanup: Array<() => Promise<void>> = [];
export async function runCleanup() {
  for (const c of cleanup.splice(0).reverse()) await c();
}
export const ORIGIN = 'http://localhost:5175';

export function newSigner(kid: string): Signer {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    kid,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: b64u(rawPublicKey(publicKey)),
  };
}

export const FAST = { N: 1024, r: 8, p: 1 };

export async function setup(
  opts: {
    ownerConnections?: string;
    registerKey?: boolean;
    signer?: Signer;
    releaseSigner?: Signer | null;
    artifactProbe?: ArtifactProbe | null;
  } = {},
) {
  const releaseSigner =
    opts.releaseSigner === undefined ? newSigner('rel_dev_test') : opts.releaseSigner;
  const db = await freshLicenseDatabase();
  cleanup.push(db.drop);
  const signer = opts.signer ?? newSigner('k2026a');
  if (opts.registerKey !== false)
    await db.pool.query(
      "INSERT INTO signing_keys (kid, public_key, status, activated_at) VALUES ($1, $2, 'active', now())",
      [signer.kid, signer.publicKey],
    );
  let clock = Date.now();
  const now = () => new Date(clock);
  const config = loadConfig({
    LICENSE_OWNER_CONNECTIONS: opts.ownerConnections,
    NODE_ENV: 'test',
    LICENSE_ADMIN_ORIGINS: ORIGIN,
    LICENSE_SESSION_SECRET: 's'.repeat(40),
    LICENSE_MFA_KEY: 'm'.repeat(40),
  });
  const start = async () => {
    const app = await buildLicenseApp({
      config,
      pool: db.pool,
      signer,
      releaseSigner,
      artifactProbe: opts.artifactProbe ?? null,
      scrypt: FAST,
      now,
    });
    cleanup.push(() => app.close());
    return app;
  };
  const app = await start();
  const auth = new VendorAuth(db.pool, mfaKey('m'.repeat(40)), { scrypt: FAST, now });
  return {
    db,
    app,
    start,
    signer,
    releaseSigner,
    trusted: { [signer.kid]: signer.publicKey } as Record<string, string>,
    auth,
    tick: (ms: number) => (clock += ms),
    now,
  };
}
export type Env = Awaited<ReturnType<typeof setup>>;

/** A signed-in vendor admin (password + mandatory two-step enrolment + code). */
export async function vendor(
  env: Env,
  role: VendorRole = 'license_manager',
  email = `${role}@vendor.example`,
) {
  const { token } = await env.auth.createAdmin(email, `Vendor ${role}`, role);
  const password = 'correct horse battery staple';
  const post = (app: FastifyInstance, url: string, body: unknown, cookie?: string, csrf?: string) =>
    app.inject({
      method: 'POST',
      url,
      payload: body as object,
      headers: {
        origin: ORIGIN,
        'x-requested-with': 'pharmapro-license-admin',
        ...(cookie ? { cookie } : {}),
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
      },
    });
  expect(
    (await post(env.app, '/vendor/v1/auth/password-token', { token, password })).statusCode,
  ).toBe(200);
  const first = await post(env.app, '/vendor/v1/auth/login', { email, password });
  expect(first.json()).toMatchObject({ mfaSetupRequired: true });
  const setupCookie = String(first.headers['set-cookie']).split(';')[0]!;
  const setupCsrf = first.json().csrfToken as string;
  // The enrolment-only session cannot see anything else.
  expect(
    (
      await env.app.inject({
        method: 'GET',
        url: '/vendor/v1/customers',
        headers: { cookie: setupCookie },
      })
    ).statusCode,
  ).toBe(401);
  const start = await post(env.app, '/vendor/v1/auth/mfa/setup', {}, setupCookie, setupCsrf);
  const secret = base32Decode(start.json().secret);
  const confirmed = await post(
    env.app,
    '/vendor/v1/auth/mfa/setup/confirm',
    { code: totpAt(secret, stepOf(env.now())) },
    setupCookie,
    setupCsrf,
  );
  expect(confirmed.statusCode).toBe(200);
  const cookie = String(confirmed.headers['set-cookie']).split(';')[0]!;
  const csrf = confirmed.json().csrfToken as string;
  const client = {
    email,
    password,
    secret,
    get: (url: string) => env.app.inject({ method: 'GET', url, headers: { cookie } }),
    post: (url: string, body: unknown = {}) => post(env.app, url, body, cookie, csrf),
    rawPost: post,
  };
  return client;
}
