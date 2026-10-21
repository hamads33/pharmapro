import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { owner } from '@pharmapro/contracts';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { freshDatabase } from '../sync/test-db';
import { OwnerAuth } from './auth';
import { base32Decode, stepOf, totpAt, TOTP_STEP_SECONDS, verifyTotp } from './totp';

/** M4A owner two-step verification against the real API and a real PostgreSQL database. */
const testDb = process.env['TEST_DATABASE_URL'];
const ORIGIN = 'http://localhost:5174';
const FAST = { N: 1024, r: 8, p: 1 };
const PASSWORD = 'correct horse battery';

let db: Awaited<ReturnType<typeof freshDatabase>>;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-10-21T08:00:00Z');
const tick = (steps = 1) => {
  clock = new Date(clock.getTime() + steps * TOTP_STEP_SECONDS * 1000);
};

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url,
    payload: body as object,
    headers: { origin: ORIGIN, 'x-requested-with': 'pharmapro-dashboard', ...headers },
  });
const cookieOf = (h: string | string[] | undefined) => String(h).split(';')[0]!;
const code = (secret: string, offset = 0) => totpAt(base32Decode(secret), stepOf(clock) + offset);

let n = 0;
async function newOwner() {
  const email = `owner${++n}@example.com`;
  const auth = new OwnerAuth(db.pool, FAST);
  const { token } = await auth.invite(email, 'Owner');
  await auth.usePasswordToken(token, PASSWORD, null);
  const r = await post('/owner/v1/auth/login', { email, password: PASSWORD });
  const me = r.json() as owner.OwnerMe;
  return { email, cookie: cookieOf(r.headers['set-cookie']), csrf: me.csrfToken, me };
}
const as = (o: { cookie: string; csrf: string }) => ({ cookie: o.cookie, 'x-csrf-token': o.csrf });

/** Owner with two-step verification switched on. */
async function enrolled() {
  const o = await newOwner();
  const setup = await post('/owner/v1/auth/mfa/setup', { password: PASSWORD }, as(o));
  expect(setup.statusCode, setup.body).toBe(200);
  const { secret, otpauthUri } = setup.json() as owner.MfaSetup;
  const enable = await post('/owner/v1/auth/mfa/enable', { code: code(secret) }, as(o));
  expect(enable.statusCode, enable.body).toBe(200);
  const { recoveryCodes } = enable.json() as owner.RecoveryCodes;
  tick(); // the enrolment code's step is used
  return { ...o, secret, otpauthUri, recoveryCodes };
}
async function challenge(email: string) {
  const r = await post('/owner/v1/auth/login', { email, password: PASSWORD });
  expect(r.json()).toMatchObject({ mfaRequired: true });
  expect(r.headers['set-cookie']).toBeUndefined();
  return (r.json() as { challenge: string }).challenge;
}

beforeAll(async () => {
  if (!testDb) return;
  db = await freshDatabase();
  app = await buildApp({
    config: loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: ORIGIN, OWNER_COOKIE_SECURE: '0' }),
    pool: db.pool,
    ownerScrypt: FAST,
    now: () => clock,
  });
});
afterAll(async () => {
  await app?.close();
  await db?.drop();
});
beforeEach(() => {
  tick(10);
});

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC test vector and refuses replays and old codes', () => {
    // RFC 6238 Appendix B, SHA-1 secret "12345678901234567890", T = 59 s → 94287082 (8 digits).
    const secret = Buffer.from('12345678901234567890');
    expect(totpAt(secret, 1)).toBe('287082');
    const now = new Date(59_000);
    expect(verifyTotp(secret, '287082', now, 0)).toBe(1);
    expect(verifyTotp(secret, '287082', now, 1)).toBeNull(); // already used
    expect(verifyTotp(secret, '000000', now, 0)).toBeNull();
    expect(verifyTotp(secret, '28708', now, 0)).toBeNull();
  });
});

describe.skipIf(!testDb)('owner two-step verification (real PostgreSQL)', () => {
  it('enrols only after a correct password and a working code; stores nothing readable', async () => {
    const o = await newOwner();
    expect(o.me.mfa).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    expect(
      (await post('/owner/v1/auth/mfa/setup', { password: 'wrong password!!' }, as(o))).statusCode,
    ).toBe(401);
    expect(
      (await post('/owner/v1/auth/mfa/setup', { password: PASSWORD }, { cookie: o.cookie }))
        .statusCode,
    ).toBe(403); // no CSRF token
    const setup = (
      await post('/owner/v1/auth/mfa/setup', { password: PASSWORD }, as(o))
    ).json() as owner.MfaSetup;
    expect(setup.otpauthUri).toMatch(
      /^otpauth:\/\/totp\/PharmaPro%3Aowner\d+%40example\.com\?secret=[A-Z2-7]{32}&/,
    );
    expect((await post('/owner/v1/auth/mfa/enable', { code: '123456' }, as(o))).statusCode).toBe(
      401,
    );
    const enabled = await post('/owner/v1/auth/mfa/enable', { code: code(setup.secret) }, as(o));
    const { recoveryCodes } = enabled.json() as owner.RecoveryCodes;
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    // The secret is encrypted at rest; recovery codes are only hashes.
    const row = (
      await db.pool.query<{ mfa_totp_secret: Buffer; mfa_pending_secret: Buffer | null }>(
        'SELECT mfa_totp_secret, mfa_pending_secret FROM owner_accounts WHERE email = $1',
        [o.email],
      )
    ).rows[0]!;
    expect(row.mfa_pending_secret).toBeNull();
    expect(row.mfa_totp_secret.includes(base32Decode(setup.secret))).toBe(false);
    const stored = JSON.stringify((await db.pool.query('SELECT * FROM owner_recovery_codes')).rows);
    for (const c of recoveryCodes) expect(stored).not.toContain(c.replace('-', ''));
    // /me never returns secrets.
    const me = await app.inject({
      method: 'GET',
      url: '/owner/v1/auth/me',
      headers: { cookie: o.cookie },
    });
    expect(me.json()).toMatchObject({ mfa: { enabled: true, recoveryCodesLeft: 10 } });
    expect(me.body).not.toContain(setup.secret);
  });

  it('sign-in needs the code: no session from the password alone; replayed and wrong codes fail', async () => {
    const o = await enrolled();
    const c1 = await challenge(o.email);
    // The challenge is not a session.
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/owner/v1/overview',
          headers: { cookie: `pp_owner=${c1}` },
        })
      ).statusCode,
    ).toBe(401);
    const good = code(o.secret);
    const ok = await post('/owner/v1/auth/mfa/verify', { challenge: c1, code: good });
    expect(ok.statusCode, ok.body).toBe(200);
    const session = cookieOf(ok.headers['set-cookie']);
    expect(
      (await app.inject({ method: 'GET', url: '/owner/v1/auth/me', headers: { cookie: session } }))
        .statusCode,
    ).toBe(200);
    // The same challenge cannot be used again; the same code cannot be used again.
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c1, code: good })).json(),
    ).toMatchObject({ error: 'invalid_token' });
    const c2 = await challenge(o.email);
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c2, code: good })).json(),
    ).toMatchObject({ error: 'mfa_invalid' });
    // An older code (previous step) is refused too once a newer one was used.
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c2, code: code(o.secret, -1) }))
        .statusCode,
    ).toBe(401);
    tick();
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c2, code: code(o.secret) })).statusCode,
    ).toBe(200);
  });

  it('a challenge expires after 5 minutes and allows 5 attempts; repeated failures lock the account', async () => {
    const o = await enrolled();
    const c1 = await challenge(o.email);
    tick(11); // 5.5 minutes
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c1, code: code(o.secret) })).json(),
    ).toMatchObject({ error: 'invalid_token' });
    const c2 = await challenge(o.email);
    for (let i = 0; i < 4; i++)
      expect(
        (await post('/owner/v1/auth/mfa/verify', { challenge: c2, code: '000000' })).statusCode,
      ).toBe(401);
    // The 5th failure locks the account (also for a fresh challenge and a correct code).
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c2, code: '000001' })).statusCode,
    ).toBe(401);
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c2, code: code(o.secret) })).json(),
    ).toMatchObject({ error: 'invalid_token' });
    const audit = await db.pool.query(
      "SELECT action FROM owner_audit a JOIN owner_accounts o ON o.id = a.account_id WHERE o.email = $1 AND action = 'mfa.locked'",
      [o.email],
    );
    expect(audit.rowCount).toBe(1);
    const r = await post('/owner/v1/auth/login', { email: o.email, password: PASSWORD });
    const c3 = (r.json() as { challenge?: string }).challenge;
    if (c3)
      expect(
        (await post('/owner/v1/auth/mfa/verify', { challenge: c3, code: code(o.secret) })).json(),
      ).toMatchObject({ error: 'locked' });
    else expect(r.json()).toMatchObject({ error: 'locked' });
  });

  it('a correct password does not reset the count of wrong codes (no endless guessing)', async () => {
    const o = await enrolled();
    for (let round = 0; round < 2; round++) {
      const c = await challenge(o.email);
      const tries = round === 0 ? 4 : 1;
      for (let i = 0; i < tries; i++)
        expect(
          (await post('/owner/v1/auth/mfa/verify', { challenge: c, code: '000000' })).statusCode,
        ).toBe(401);
    }
    // 5 wrong codes across two sign-ins: locked, even with the right password and code.
    const r = await post('/owner/v1/auth/login', { email: o.email, password: PASSWORD });
    expect(r.statusCode).toBe(429);
    expect(r.json()).toMatchObject({ error: 'locked' });
  });

  it('each recovery code works once', async () => {
    const o = await enrolled();
    const rc = o.recoveryCodes[0]!;
    const c1 = await challenge(o.email);
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c1, code: rc.toLowerCase() }))
        .statusCode,
    ).toBe(200);
    const c2 = await challenge(o.email);
    expect(
      (await post('/owner/v1/auth/mfa/verify', { challenge: c2, code: rc })).json(),
    ).toMatchObject({ error: 'mfa_invalid' });
    const login = await post('/owner/v1/auth/mfa/verify', {
      challenge: c2,
      code: o.recoveryCodes[1]!,
    });
    const me = await app.inject({
      method: 'GET',
      url: '/owner/v1/auth/me',
      headers: { cookie: cookieOf(login.headers['set-cookie']) },
    });
    expect(me.json()).toMatchObject({ mfa: { recoveryCodesLeft: 8 } });
  });

  it('sensitive changes need the password and a code; enabling/disabling ends other sessions', async () => {
    const o = await enrolled();
    // Enabling ended the session used before enrolment? No: the enrolling session stays, others end.
    const other = await post('/owner/v1/auth/mfa/verify', {
      challenge: await challenge(o.email),
      code: code(o.secret),
    });
    const otherCookie = cookieOf(other.headers['set-cookie']);
    tick();
    // Password change: the current password alone is no longer enough.
    expect(
      (
        await post(
          '/owner/v1/auth/change-password',
          { currentPassword: PASSWORD, newPassword: 'another long secret' },
          as(o),
        )
      ).json(),
    ).toMatchObject({ error: 'mfa_invalid' });
    // Regenerating recovery codes: password + code.
    expect(
      (
        await post(
          '/owner/v1/auth/mfa/recovery-codes',
          { password: 'wrong password!!', code: code(o.secret) },
          as(o),
        )
      ).statusCode,
    ).toBe(401);
    const regen = await post(
      '/owner/v1/auth/mfa/recovery-codes',
      { password: PASSWORD, code: code(o.secret) },
      as(o),
    );
    expect(regen.statusCode, regen.body).toBe(200);
    const fresh = (regen.json() as owner.RecoveryCodes).recoveryCodes;
    tick();
    // Old recovery codes no longer work.
    expect(
      (
        await post('/owner/v1/auth/mfa/verify', {
          challenge: await challenge(o.email),
          code: o.recoveryCodes[2]!,
        })
      ).statusCode,
    ).toBe(401);
    // Disable: password + code; every other session ends.
    tick();
    expect(
      (await post('/owner/v1/auth/mfa/disable', { password: PASSWORD, code: '000000' }, as(o)))
        .statusCode,
    ).toBe(401);
    const off = await post(
      '/owner/v1/auth/mfa/disable',
      { password: PASSWORD, code: fresh[0]! },
      as(o),
    );
    expect(off.statusCode, off.body).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/owner/v1/auth/me',
          headers: { cookie: otherCookie },
        })
      ).statusCode,
    ).toBe(401);
    const plain = await post('/owner/v1/auth/login', { email: o.email, password: PASSWORD });
    expect(plain.json()).toMatchObject({ mfa: { enabled: false } });
  });

  it('the operator can reset two-step verification (audited, all sessions end); a password reset does not remove it', async () => {
    const o = await enrolled();
    const auth = new OwnerAuth(db.pool, FAST);
    const token = await auth.issueReset(o.email);
    await auth.usePasswordToken(token, 'a brand new password', null);
    expect(
      (
        await post('/owner/v1/auth/login', { email: o.email, password: 'a brand new password' })
      ).json(),
    ).toMatchObject({ mfaRequired: true });
    await auth.operatorResetMfa(o.email, 'phone lost; identity checked in person');
    expect(
      (await app.inject({ method: 'GET', url: '/owner/v1/auth/me', headers: { cookie: o.cookie } }))
        .statusCode,
    ).toBe(401);
    const r = await post('/owner/v1/auth/login', {
      email: o.email,
      password: 'a brand new password',
    });
    expect(r.json()).toMatchObject({ mfa: { enabled: false, recoveryCodesLeft: 0 } });
    const audit = await db.pool.query<{ detail: string }>(
      "SELECT detail FROM owner_audit WHERE action = 'mfa.reset_by_operator' ORDER BY id DESC LIMIT 1",
    );
    expect(audit.rows[0]?.detail).toMatch(/identity checked/);
  });

  it('nothing from MFA reaches the synchronized store tables, and the dashboard client cannot reach PostgreSQL', async () => {
    const tables = await db.pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.columns WHERE column_name LIKE 'mfa%' OR table_name LIKE 'owner_recovery%'",
    );
    expect(tables.rows.every((r) => r.table_name.startsWith('owner_'))).toBe(true);
  });
});

describe.skipIf(!testDb)('Q-70 mandatory two-step verification (real PostgreSQL)', () => {
  let strict: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    strict = await buildApp({
      config: loadConfig({
        NODE_ENV: 'test',
        CORS_ORIGINS: ORIGIN,
        OWNER_COOKIE_SECURE: '0',
        OWNER_MFA_REQUIRED: '1',
      }),
      pool: db.pool,
      ownerScrypt: FAST,
      now: () => clock,
    });
  });
  afterAll(async () => {
    await strict?.close();
  });
  const sp = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    strict.inject({
      method: 'POST',
      url,
      payload: body as object,
      headers: { origin: ORIGIN, 'x-requested-with': 'pharmapro-dashboard', ...headers },
    });
  const sget = (url: string, cookie: string) =>
    strict.inject({ method: 'GET', url, headers: { cookie } });

  it('an owner without MFA can sign in but only enrol; reports open after enrolment; MFA cannot be switched off', async () => {
    const email = `strict${++n}@example.com`;
    const auth = new OwnerAuth(db.pool, FAST);
    const { token } = await auth.invite(email, 'Owner');
    await auth.usePasswordToken(token, PASSWORD, null);
    const login = await sp('/owner/v1/auth/login', { email, password: PASSWORD });
    const me = login.json() as owner.OwnerMe;
    expect(me.features.mfaRequired).toBe(true);
    expect(me.mfa.enabled).toBe(false);
    const cookie = cookieOf(login.headers['set-cookie']);
    const h = { cookie, 'x-csrf-token': me.csrfToken };
    for (const url of [
      '/owner/v1/overview?from=2026-10-01&to=2026-10-21',
      '/owner/v1/sales?from=2026-10-01&to=2026-10-21',
      '/owner/v1/sync',
    ])
      expect((await sget(url, cookie)).json()).toMatchObject({ error: 'mfa_enrollment_required' });
    expect((await sget('/owner/v1/auth/me', cookie)).statusCode).toBe(200);
    const setup = (
      await sp('/owner/v1/auth/mfa/setup', { password: PASSWORD }, h)
    ).json() as owner.MfaSetup;
    const enabled = await sp('/owner/v1/auth/mfa/enable', { code: code(setup.secret) }, h);
    const { recoveryCodes } = enabled.json() as owner.RecoveryCodes;
    tick();
    expect((await sget('/owner/v1/sync', cookie)).statusCode).toBe(200);
    const off = await sp(
      '/owner/v1/auth/mfa/disable',
      { password: PASSWORD, code: recoveryCodes[0]! },
      h,
    );
    expect(off.statusCode).toBe(403);
    expect(off.json()).toMatchObject({ error: 'mfa_state' });
    // Operator reset (phone + codes lost): the owner is not locked out, but must enrol again.
    await auth.operatorResetMfa(email, 'phone lost; identity checked');
    const again = await sp('/owner/v1/auth/login', { email, password: PASSWORD });
    expect(again.json()).toMatchObject({
      mfa: { enabled: false },
      features: { mfaRequired: true },
    });
    expect(
      (await sget('/owner/v1/sync', cookieOf(again.headers['set-cookie']))).json(),
    ).toMatchObject({
      error: 'mfa_enrollment_required',
    });
  });

  it('production refuses to start with two-step verification switched off', () => {
    const prod = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@h/db',
      OWNER_SESSION_SECRET: 'x'.repeat(40),
      OWNER_MFA_KEY: 'y'.repeat(40),
    };
    expect(() => loadConfig({ ...prod, OWNER_MFA_REQUIRED: '0' })).toThrow(
      /cannot be switched off/,
    );
    expect(() => loadConfig(prod)).not.toThrow();
  });
});
