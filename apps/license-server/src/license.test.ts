import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import {
  b64u,
  createActivationRequest,
  deviceSign,
  encodeRequestText,
  evaluateLicense,
  fromB64u,
  generateDeviceKeyPair,
  rawPublicKey,
  verifyLicense,
} from '@pharmapro/licensing';
import type { DeviceKeyPair, EntitlementPayload, SignedLicense } from '@pharmapro/licensing';
import { buildLicenseApp } from './app';
import { base32Decode, stepOf, totpAt } from './auth/totp';
import { VendorAuth } from './auth/vendor-auth';
import { mfaKey } from './auth/totp';
import { loadConfig } from './config';
import type { Signer } from './licensing/signer';
import { freshLicenseDatabase } from './test-db';

const testDb = process.env['TEST_DATABASE_URL'];
const ORIGIN = 'http://localhost:5175';
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

function newSigner(kid: string): Signer {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    kid,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: b64u(rawPublicKey(publicKey)),
  };
}

const FAST = { N: 1024, r: 8, p: 1 };

async function setup(opts: { registerKey?: boolean; signer?: Signer } = {}) {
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
    NODE_ENV: 'test',
    LICENSE_ADMIN_ORIGINS: ORIGIN,
    LICENSE_SESSION_SECRET: 's'.repeat(40),
    LICENSE_MFA_KEY: 'm'.repeat(40),
  });
  const start = async () => {
    const app = await buildLicenseApp({ config, pool: db.pool, signer, scrypt: FAST, now });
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
    trusted: { [signer.kid]: signer.publicKey } as Record<string, string>,
    auth,
    tick: (ms: number) => (clock += ms),
    now,
  };
}
type Env = Awaited<ReturnType<typeof setup>>;

/** A signed-in vendor admin (password + mandatory two-step enrolment + code). */
async function vendor(
  env: Env,
  role: 'owner' | 'admin' | 'support' = 'admin',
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

async function customerWithLicense(
  env: Env,
  v: Awaited<ReturnType<typeof vendor>>,
  issue: Record<string, unknown> = { type: 'annual' },
) {
  const c = await v.post('/vendor/v1/customers', {
    businessName: 'Shifa Pharmacy',
    contactName: 'Ali',
    phone: '0300-1234567',
    city: 'Lahore',
  });
  expect(c.statusCode, c.body).toBe(200);
  const l = await v.post('/vendor/v1/licenses', { customerId: c.json().id, ...issue });
  expect(l.statusCode, l.body).toBe(200);
  return {
    customerId: c.json().id as string,
    licenseId: l.json().licenseId as string,
    licenseKey: l.json().licenseKey as string,
  };
}

const request = (env: Env, device: DeviceKeyPair, licenseKey: string | null, label = 'Counter 1') =>
  createActivationRequest(device, { licenseKey, appVersion: '0.1.0', label, now: env.now() });

async function activate(env: Env, req: unknown, app = env.app) {
  return app.inject({ method: 'POST', url: '/license/v1/activate', payload: { request: req } });
}

function refreshBody(env: Env, device: DeviceKeyPair, licenseId: string) {
  const at = env.now().toISOString();
  return {
    licenseId,
    deviceId: device.deviceId,
    at,
    signature: deviceSign(device.privateKeyPem, 'refresh', `${licenseId}:${device.deviceId}:${at}`),
  };
}
const refresh = (env: Env, device: DeviceKeyPair, licenseId: string) =>
  env.app.inject({
    method: 'POST',
    url: '/license/v1/refresh',
    payload: refreshBody(env, device, licenseId),
  });

function payloadOf(env: Env, lic: SignedLicense): EntitlementPayload {
  const r = verifyLicense(lic, env.trusted);
  if (!r.ok) throw new Error(`licence did not verify: ${r.reason}`);
  return r.payload;
}

describe.skipIf(!testDb)('M5 licensing server (real PostgreSQL)', () => {
  it('online activation: a signed entitlement bound to this device, verified with the trusted key only', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseId, licenseKey } = await customerWithLicense(env, v);
    const device = generateDeviceKeyPair();
    const r = await activate(env, request(env, device, licenseKey.toLowerCase()));
    expect(r.statusCode, r.body).toBe(200);
    const p = payloadOf(env, r.json().license);
    expect(p).toMatchObject({
      licenseId,
      deviceId: device.deviceId,
      devicePublicKey: device.publicKey,
      type: 'annual',
      status: 'active',
      maxDevices: 1,
      sequence: 1,
      customerName: 'Shifa Pharmacy',
    });
    expect(evaluateLicense(p, { deviceId: device.deviceId, now: env.now() }).state).toBe(
      'activated',
    );
    expect(
      evaluateLicense(p, { deviceId: generateDeviceKeyPair().deviceId, now: env.now() }).state,
    ).toBe('activation_required');
    expect(verifyLicense(r.json().license, { [env.signer.kid]: newSigner('x').publicKey })).toEqual(
      { ok: false, reason: 'bad_signature' },
    );
    // The key is never stored, only its hash and last 5 characters.
    const dump = JSON.stringify((await env.db.pool.query('SELECT * FROM licenses')).rows);
    expect(dump).not.toContain(licenseKey);
    expect(dump).toContain(licenseKey.slice(-5));
  });

  it('activation is idempotent per request; a reinstall (same device key) re-issues without using a second slot', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseId, licenseKey } = await customerWithLicense(env, v);
    const device = generateDeviceKeyPair();
    const req = request(env, device, licenseKey);
    const a = await activate(env, req);
    // Lost response / API restarted: the same request on a NEW server instance returns the same file.
    const again = await activate(env, req, await env.start());
    expect(again.json().license).toEqual(a.json().license);
    // App reinstalled or pharmacy database deleted: the device key in %APPDATA% is unchanged.
    env.tick(60_000);
    const reinstall = await activate(env, request(env, device, licenseKey));
    expect(reinstall.statusCode).toBe(200);
    expect(payloadOf(env, reinstall.json().license).sequence).toBe(2);
    const n = await env.db.pool.query(
      "SELECT count(*)::int AS n FROM installations WHERE license_id = $1 AND status = 'active'",
      [licenseId],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('a copied request cannot activate another computer; tampered, expired and unknown-key requests are refused generically', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseKey } = await customerWithLicense(env, v);
    const device = generateDeviceKeyPair();
    const req = request(env, device, licenseKey);
    expect((await activate(env, req)).statusCode).toBe(200);
    // An attacker reuses the request id with their own key.
    const other = generateDeviceKeyPair();
    const body = JSON.parse(fromB64u(req.body)!.toString());
    const forged = { ...body, deviceId: other.deviceId, devicePublicKey: other.publicKey };
    const forgedBody = b64u(Buffer.from(JSON.stringify(forged)));
    const forgedReq = {
      body: forgedBody,
      signature: deviceSign(other.privateKeyPem, 'activation-request', forgedBody),
    };
    expect((await activate(env, forgedReq)).json()).toMatchObject({ error: 'request_reused' });
    // Tampered body (signature no longer matches).
    expect((await activate(env, { ...req, body: forgedBody })).json()).toMatchObject({
      error: 'invalid_request',
    });
    // Too old.
    env.tick(15 * 86_400_000);
    expect((await activate(env, request(env, other, licenseKey))).json().error).toBe(
      'device_limit',
    );
    const old = createActivationRequest(other, {
      licenseKey,
      appVersion: '0',
      label: '',
      now: new Date(env.now().getTime() - 20 * 86_400_000),
    });
    expect((await activate(env, old)).json()).toMatchObject({ error: 'invalid_request' });
    // Unknown and mistyped keys get the same answer (no enumeration).
    const unknown = await activate(env, request(env, other, 'PPRO-00000-00000-00000-00000-00000'));
    const missing = await activate(env, request(env, other, null));
    expect(unknown.json()).toEqual(missing.json());
    expect(unknown.json().error).toBe('invalid_key');
  });

  it('two computers activating the same single-device licence at the same moment: exactly one succeeds', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseId, licenseKey } = await customerWithLicense(env, v);
    const devices = Array.from({ length: 6 }, () => generateDeviceKeyPair());
    const results = await Promise.all(
      devices.map((d) => activate(env, request(env, d, licenseKey))),
    );
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(results.filter((r) => r.json().error === 'device_limit')).toHaveLength(5);
    const n = await env.db.pool.query(
      "SELECT count(*)::int AS n FROM installations WHERE license_id = $1 AND status = 'active'",
      [licenseId],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('a burst of activations larger than the connection pool completes (no pool deadlock under the row lock)', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseKey } = await customerWithLicense(env, v);
    // A deliberately small pool: every connection can end up waiting on the licence row lock,
    // so the lock holder must not need another connection to finish (signing-key check).
    const small = new pg.Pool({ connectionString: env.db.url, max: 2 });
    cleanup.push(() => small.end());
    const app = await buildLicenseApp({
      config: loadConfig({
        NODE_ENV: 'test',
        LICENSE_ADMIN_ORIGINS: ORIGIN,
        LICENSE_SESSION_SECRET: 's'.repeat(40),
        LICENSE_MFA_KEY: 'm'.repeat(40),
      }),
      pool: small,
      signer: env.signer,
      scrypt: FAST,
      now: env.now,
    });
    cleanup.push(() => app.close());
    const burst = Promise.all(
      Array.from({ length: 8 }, () =>
        activate(env, request(env, generateDeviceKeyPair(), licenseKey), app),
      ),
    );
    const results = await Promise.race([
      burst,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('activations hung: pool deadlock')), 4000),
      ),
    ]);
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(results.filter((r) => r.json().error === 'device_limit')).toHaveLength(7);
  }, 10_000);

  it('renewal, suspension, reinstatement and revocation reach the device through signed refreshes', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseId, licenseKey } = await customerWithLicense(env, v, { type: 'monthly' });
    const device = generateDeviceKeyPair();
    const first = payloadOf(
      env,
      (await activate(env, request(env, device, licenseKey))).json().license,
    );
    const renewed = await v.post(`/vendor/v1/licenses/${licenseId}/renew`, {
      extendDays: 31,
      reason: 'Paid for November',
    });
    expect(renewed.statusCode, renewed.body).toBe(200);
    const r1 = payloadOf(env, (await refresh(env, device, licenseId)).json().license);
    expect(Date.parse(r1.expiresAt!) - Date.parse(first.expiresAt!)).toBe(31 * 86_400_000);
    expect(r1.sequence).toBeGreaterThan(first.sequence);
    expect(
      (
        await v.post(`/vendor/v1/licenses/${licenseId}/status`, {
          status: 'suspended',
          reason: 'Unpaid invoice',
        })
      ).statusCode,
    ).toBe(200);
    const r2 = payloadOf(env, (await refresh(env, device, licenseId)).json().license);
    expect(evaluateLicense(r2, { deviceId: device.deviceId, now: env.now() })).toMatchObject({
      state: 'suspended',
      commercialUse: false,
    });
    expect(
      (await activate(env, request(env, generateDeviceKeyPair(), licenseKey))).json().error,
    ).toBe('suspended');
    await v.post(`/vendor/v1/licenses/${licenseId}/status`, { status: 'active', reason: 'Paid' });
    expect(payloadOf(env, (await refresh(env, device, licenseId)).json().license).status).toBe(
      'active',
    );
    await v.post(`/vendor/v1/licenses/${licenseId}/status`, {
      status: 'revoked',
      reason: 'Chargeback / fraud',
    });
    expect(payloadOf(env, (await refresh(env, device, licenseId)).json().license).status).toBe(
      'revoked',
    );
    const back = await v.post(`/vendor/v1/licenses/${licenseId}/status`, {
      status: 'active',
      reason: 'try',
    });
    expect(back.json().error).toBe('revoked');
    await expect(
      env.db.pool.query("UPDATE licenses SET status = 'active' WHERE id = $1", [licenseId]),
    ).rejects.toThrow(/cannot be reinstated/);
    const detail = (await v.get(`/vendor/v1/licenses/${licenseId}`)).json();
    expect(detail.changes.map((c: { change: string }) => c.change)).toEqual([
      'revoked',
      'reinstated',
      'suspended',
      'renewed',
      'issued',
    ]);
  });

  it('refresh needs the device key registered at activation, and a sane clock', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseId, licenseKey } = await customerWithLicense(env, v);
    const device = generateDeviceKeyPair();
    await activate(env, request(env, device, licenseKey));
    const copy = { ...device, privateKeyPem: generateDeviceKeyPair().privateKeyPem }; // copied files, other key
    expect((await refresh(env, copy, licenseId)).json()).toMatchObject({
      error: 'unknown_installation',
    });
    const stale = { ...refreshBody(env, device, licenseId) };
    env.tick(30 * 60_000);
    expect(
      (await env.app.inject({ method: 'POST', url: '/license/v1/refresh', payload: stale })).json()
        .error,
    ).toBe('clock');
  });

  it('trials: vendor-issued, one per device, convertible to paid on the same computer', async () => {
    const env = await setup();
    const v = await vendor(env);
    const t1 = await customerWithLicense(env, v, { type: 'trial', durationDays: 14 });
    const device = generateDeviceKeyPair();
    const p = payloadOf(
      env,
      (await activate(env, request(env, device, t1.licenseKey))).json().license,
    );
    expect(p).toMatchObject({ type: 'trial', policy: { graceDays: 0, emergencyDays: 0 } });
    expect(
      evaluateLicense(p, {
        deviceId: device.deviceId,
        now: new Date(Date.parse(p.expiresAt!) + 1000),
      }).state,
    ).toBe('expired');
    // A second trial on the same computer (reinstall, deleted database: same device key) is refused.
    const t2 = await v.post('/vendor/v1/licenses', { customerId: t1.customerId, type: 'trial' });
    expect((await activate(env, request(env, device, t2.json().licenseKey))).json().error).toBe(
      'trial_used',
    );
    // Conversion keeps the installation (and the pharmacy's data, which licensing never touches).
    const conv = await v.post(`/vendor/v1/licenses/${t1.licenseId}/convert`, {
      type: 'annual',
      reason: 'Bought annual',
    });
    expect(conv.statusCode, conv.body).toBe(200);
    const paid = payloadOf(env, (await refresh(env, device, t1.licenseId)).json().license);
    expect(paid).toMatchObject({
      type: 'annual',
      deviceId: device.deviceId,
      policy: { graceDays: 30 },
    });
  });

  it('lifetime licences: no expiry is ever signed, renewal is refused, and decades later refresh is still active', async () => {
    const env = await setup();
    const v = await vendor(env);
    const l = await customerWithLicense(env, v, { type: 'lifetime' });
    const device = generateDeviceKeyPair();
    const first = payloadOf(
      env,
      (await activate(env, request(env, device, l.licenseKey))).json().license,
    );
    expect(first).toMatchObject({ type: 'lifetime', expiresAt: null });
    const renew = await v.post(`/vendor/v1/licenses/${l.licenseId}/renew`, {
      extendDays: 365,
      reason: 'Attempted renewal of a lifetime licence',
    });
    expect(renew.statusCode).toBe(409);
    env.tick(40 * 365 * 86_400_000);
    const later = payloadOf(env, (await refresh(env, device, l.licenseId)).json().license);
    expect(later).toMatchObject({ type: 'lifetime', status: 'active', expiresAt: null });
    expect(evaluateLicense(later, { deviceId: device.deviceId, now: env.now() })).toMatchObject({
      state: 'activated',
      commercialUse: true,
      graceEndsAt: null,
      emergencyEndsAt: null,
    });
  });

  it('self-service trials are disabled: there is no public endpoint that issues a licence or trial', async () => {
    const env = await setup();
    for (const url of ['/license/v1/trial', '/license/v1/trials', '/license/v1/issue'])
      expect((await env.app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(404);
    const routes = env.app.printRoutes({ commonPrefix: false });
    expect(routes).not.toMatch(/trial/);
  });

  it('transfer: the new computer asks, the vendor verifies identity and approves; the old one learns it was released', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseId, licenseKey } = await customerWithLicense(env, v);
    const oldPc = generateDeviceKeyPair();
    const newPc = generateDeviceKeyPair();
    await activate(env, request(env, oldPc, licenseKey));
    expect((await activate(env, request(env, newPc, licenseKey))).json().error).toBe(
      'device_limit',
    );
    const tr = await env.app.inject({
      method: 'POST',
      url: '/license/v1/transfer-request',
      payload: { request: request(env, newPc, licenseKey), reason: 'Old PC hard disk failed' },
    });
    expect(tr.statusCode, tr.body).toBe(200);
    // Asking twice does not create a second request.
    const again = await env.app.inject({
      method: 'POST',
      url: '/license/v1/transfer-request',
      payload: { request: request(env, newPc, licenseKey), reason: 'again' },
    });
    expect(again.json().id).toBe(tr.json().id);
    const list = (await v.get('/vendor/v1/transfers?status=requested')).json().transfers;
    expect(list).toHaveLength(1);
    expect(
      (
        await v.post(`/vendor/v1/transfers/${tr.json().id}/decision`, {
          approve: true,
          identityCheck: 'x',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await v.post(`/vendor/v1/transfers/${tr.json().id}/decision`, {
          approve: true,
          identityCheck: 'Called owner on registered number',
        })
      ).statusCode,
    ).toBe(200);
    const newLic = await activate(env, request(env, newPc, licenseKey));
    expect(newLic.statusCode).toBe(200);
    const old = payloadOf(env, (await refresh(env, oldPc, licenseId)).json().license);
    expect(evaluateLicense(old, { deviceId: oldPc.deviceId, now: env.now() })).toMatchObject({
      state: 'activation_required',
      reason: 'transferred',
    });
    const detail = (await v.get(`/vendor/v1/licenses/${licenseId}`)).json();
    expect(detail.installations.map((i: { status: string }) => i.status).sort()).toEqual([
      'active',
      'released',
    ]);
    expect(detail.transfers[0]).toMatchObject({
      status: 'approved',
      identityCheck: 'Called owner on registered number',
    });
  });

  it('offline activation by the vendor: request text in, signed file out; replay returns the same file', async () => {
    const env = await setup();
    const v = await vendor(env);
    const { licenseId } = await customerWithLicense(env, v);
    const device = generateDeviceKeyPair();
    const text = encodeRequestText(request(env, device, null, 'Back office'));
    const r = await v.post('/vendor/v1/offline-activations', { request: text, licenseId });
    expect(r.statusCode, r.body).toBe(200);
    const p = payloadOf(env, r.json().license);
    expect(p.requestId).toMatch(/^req_/);
    expect(p.deviceId).toBe(device.deviceId);
    const replay = await v.post('/vendor/v1/offline-activations', { request: text, licenseId });
    expect(replay.json()).toMatchObject({ reused: true, license: r.json().license });
    expect(
      (
        await v.post('/vendor/v1/offline-activations', {
          request: text.slice(0, -3) + 'AAA',
          licenseId,
        })
      ).json().error,
    ).toBe('invalid_request');
    // Offline renewal delivery: the current entitlement of that computer as a new file.
    const ins = (await v.get(`/vendor/v1/licenses/${licenseId}`)).json().installations[0];
    const file = await v.post(`/vendor/v1/installations/${ins.id}/entitlement`);
    expect(payloadOf(env, file.json().license).sequence).toBe(2);
  });

  it('vendor administration security: mandatory MFA, lockout, CSRF/origin, roles, no access for others', async () => {
    const env = await setup();
    const admin = await vendor(env, 'admin');
    const support = await vendor(env, 'support');
    // Unauthenticated and cross-site requests.
    expect((await env.app.inject({ method: 'GET', url: '/vendor/v1/customers' })).statusCode).toBe(
      401,
    );
    const noCsrf = await env.app.inject({
      method: 'POST',
      url: '/vendor/v1/customers',
      payload: { businessName: 'X' },
      headers: {
        origin: ORIGIN,
        'x-requested-with': 'pharmapro-license-admin',
        cookie: 'pp_vendor=nope',
      },
    });
    expect(noCsrf.statusCode).toBe(401);
    const evil = await admin.rawPost(env.app, '/vendor/v1/auth/login', {
      email: admin.email,
      password: admin.password,
    });
    expect(evil.json().mfaRequired).toBe(true); // password alone never gives a session
    const cross = await env.app.inject({
      method: 'POST',
      url: '/vendor/v1/auth/login',
      payload: { email: admin.email, password: admin.password },
      headers: { origin: 'https://evil.example', 'x-requested-with': 'pharmapro-license-admin' },
    });
    expect(cross.statusCode).toBe(403);
    // Support staff can read and add notes, but never issue or change licences.
    const { customerId, licenseId } = await customerWithLicense(env, admin);
    expect(
      (await support.post('/vendor/v1/licenses', { customerId, type: 'lifetime' })).statusCode,
    ).toBe(403);
    expect(
      (
        await support.post(`/vendor/v1/licenses/${licenseId}/status`, {
          status: 'revoked',
          reason: 'nope',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await support.post(`/vendor/v1/customers/${customerId}/notes`, {
          body: 'Called about renewal',
        })
      ).statusCode,
    ).toBe(200);
    expect((await support.get(`/vendor/v1/customers/${customerId}`)).json().notes[0].body).toBe(
      'Called about renewal',
    );
    expect((await admin.get('/vendor/v1/admins')).statusCode).toBe(403);
    // Wrong codes lock the account even when the password is right each time.
    for (let i = 0; i < 5; i++) {
      const l = await admin.rawPost(env.app, '/vendor/v1/auth/login', {
        email: admin.email,
        password: admin.password,
      });
      await admin.rawPost(env.app, '/vendor/v1/auth/mfa/verify', {
        challenge: l.json().challenge,
        code: '000000',
      });
    }
    const locked = await admin.rawPost(env.app, '/vendor/v1/auth/login', {
      email: admin.email,
      password: admin.password,
    });
    expect(locked.statusCode).toBe(429);
    const events = (
      await env.db.pool.query("SELECT action FROM license_audit WHERE action LIKE 'vendor.%'")
    ).rows.map((r) => r.action);
    expect(events).toContain('vendor.mfa.locked');
  });

  it('a correct code completes sign-in once; a replayed code is refused', async () => {
    const env = await setup();
    const a = await vendor(env, 'owner');
    env.tick(31_000);
    const l = await a.rawPost(env.app, '/vendor/v1/auth/login', {
      email: a.email,
      password: a.password,
    });
    const code = totpAt(a.secret, stepOf(env.now()));
    const ok = await a.rawPost(env.app, '/vendor/v1/auth/mfa/verify', {
      challenge: l.json().challenge,
      code,
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().admin.role).toBe('owner');
    const l2 = await a.rawPost(env.app, '/vendor/v1/auth/login', {
      email: a.email,
      password: a.password,
    });
    expect(
      (
        await a.rawPost(env.app, '/vendor/v1/auth/mfa/verify', {
          challenge: l2.json().challenge,
          code,
        })
      ).statusCode,
    ).toBe(401);
    expect((await a.get('/vendor/v1/admins')).json().admins[0]).toMatchObject({
      role: 'owner',
      mfaEnabled: true,
    });
  });

  it('signing keys: no signing with an unregistered or non-active key; rotation keeps old licences valid', async () => {
    const unregistered = await setup({ registerKey: false });
    const v0 = await vendor(unregistered);
    const lic0 = await customerWithLicense(unregistered, v0);
    const r0 = await activate(
      unregistered,
      request(unregistered, generateDeviceKeyPair(), lic0.licenseKey),
    );
    expect(r0.statusCode).toBe(503);
    expect(r0.body).not.toMatch(/key|pem|signing/i);

    const env = await setup();
    const v = await vendor(env);
    const { licenseId, licenseKey } = await customerWithLicense(env, v);
    const device = generateDeviceKeyPair();
    const oldLic = (await activate(env, request(env, device, licenseKey))).json().license;
    const next = newSigner('k2027a');
    await env.db.pool.query(
      "INSERT INTO signing_keys (kid, public_key, status) VALUES ($1, $2, 'retiring')",
      [next.kid, next.publicKey],
    );
    await env.db.pool.query("UPDATE signing_keys SET status = 'retiring' WHERE kid = $1", [
      env.signer.kid,
    ]);
    await env.db.pool.query("UPDATE signing_keys SET status = 'active' WHERE kid = $1", [next.kid]);
    const rotated = await buildLicenseApp({
      config: loadConfig({ NODE_ENV: 'test', LICENSE_ADMIN_ORIGINS: ORIGIN }),
      pool: env.db.pool,
      signer: next,
      scrypt: FAST,
      now: env.now,
    });
    cleanup.push(() => rotated.close());
    const at = env.now().toISOString();
    const newLic = (
      await rotated.inject({
        method: 'POST',
        url: '/license/v1/refresh',
        payload: {
          licenseId,
          deviceId: device.deviceId,
          at,
          signature: deviceSign(
            device.privateKeyPem,
            'refresh',
            `${licenseId}:${device.deviceId}:${at}`,
          ),
        },
      })
    ).json().license;
    expect(newLic.kid).toBe('k2027a');
    const both = { [env.signer.kid]: env.signer.publicKey, [next.kid]: next.publicKey };
    expect(verifyLicense(oldLic, both).ok).toBe(true);
    expect(verifyLicense(newLic, both).ok).toBe(true);
    // The old server process (old key, now 'retiring') can no longer sign.
    const stale = await (
      await env.start()
    ).inject({
      method: 'POST',
      url: '/license/v1/refresh',
      payload: refreshBody(env, device, licenseId),
    });
    expect(stale.statusCode).toBe(503);
    // Only one key may be active.
    await expect(
      env.db.pool.query("UPDATE signing_keys SET status = 'active' WHERE kid = $1", [
        env.signer.kid,
      ]),
    ).rejects.toThrow();
  });

  it('activation failures are rate-limited per address (durably); the audit log is append-only; no pharmacy data here', async () => {
    const env = await setup();
    for (let i = 0; i < 20; i++) await activate(env, { body: 'x', signature: 'y' });
    const blocked = await activate(env, { body: 'x', signature: 'y' });
    expect(blocked.statusCode).toBe(429);
    expect((await env.start()).inject).toBeDefined();
    expect((await activate(env, { body: 'x', signature: 'y' }, await env.start())).statusCode).toBe(
      429,
    );
    await expect(env.db.pool.query('DELETE FROM license_audit')).rejects.toThrow(/append-only/);
    await expect(env.db.pool.query("UPDATE license_audit SET action = 'x.y.z'")).rejects.toThrow(
      /append-only/,
    );
    await env.db.pool.query('UPDATE license_audit SET ip_hash = NULL'); // retention is allowed
    const tables = (
      await env.db.pool.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
      )
    ).rows.map((r) => r.table_name as string);
    expect(tables.filter((t) => /sale|stock|payment|purchase|store_|sync/.test(t))).toEqual([]);
  });
});
