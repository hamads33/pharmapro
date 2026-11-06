import { createHmac, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { freshDatabase } from '../sync/test-db';
import { OwnerAuth } from '../owner/auth';
import { base32Decode, stepOf, totpAt } from '../owner/totp';
import { SupportConsent } from '../owner/support-consent';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});
const SECRET = 'local-owner-support-test-secret-123456789';
const ORIGIN = 'http://localhost:5174',
  PASSWORD = 'correct horse battery';
async function setup(enabled = true) {
  const db = await freshDatabase();
  cleanup.push(db.drop);
  await db.pool.query("INSERT INTO sync_installation(installation_id) VALUES('installation-A')");
  const app = await buildApp({
    pool: db.pool,
    ownerScrypt: { N: 1024, r: 8, p: 1 },
    config: loadConfig({
      NODE_ENV: 'test',
      OWNER_SUPPORT_ENABLED: enabled ? '1' : '0',
      OWNER_SUPPORT_SECRET: SECRET,
      OWNER_SUPPORT_CUSTOMER_ID: 'customer-A',
    }),
  });
  cleanup.push(() => app.close());
  const auth = new OwnerAuth(db.pool, { N: 1024, r: 8, p: 1 });
  const { accountId, token } = await auth.invite('owner@example.test', 'Owner A');
  await auth.usePasswordToken(token, PASSWORD, null);
  const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { origin: ORIGIN, 'x-requested-with': 'pharmapro-dashboard', ...headers },
    });
  const login = await post('/owner/v1/auth/login', {
    email: 'owner@example.test',
    password: PASSWORD,
  });
  const headers = {
    cookie: String(login.headers['set-cookie']).split(';')[0]!,
    'x-csrf-token': login.json().csrfToken as string,
  };
  const mfa = await post('/owner/v1/auth/mfa/setup', { password: PASSWORD }, headers);
  const confirm = await post(
    '/owner/v1/auth/mfa/enable',
    { code: totpAt(base32Decode(mfa.json().secret), stepOf(new Date())) },
    headers,
  );
  expect(confirm.statusCode, confirm.body).toBe(200);
  const operatorId = randomUUID();
  const grant = async (scopes = ['accounts', 'overview']) => {
    const r = await post(
      '/owner/v1/auth/support/grants',
      { operatorId, scopes, minutes: 15, purpose: 'Owner requested investigation' },
      headers,
    );
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as { id: string; installationId: string };
  };
  const body = (grantId: string) => ({
    grantId,
    installationId: 'installation-A',
    customerId: 'customer-A',
    operatorId,
    operatorName: 'Named vendor operator',
    ownerId: accountId,
    reason: 'Owner requested investigation',
    action: 'overview',
    expiresAt: Date.now() + 30000,
    nonce: randomUUID(),
  });
  const send = (b: ReturnType<typeof body>, valid = true) =>
    app.inject({
      method: 'POST',
      url: '/owner/v1/support/read',
      payload: b,
      headers: {
        'x-pharmapro-support-signature': valid
          ? createHmac('sha256', SECRET).update(JSON.stringify(b)).digest('hex')
          : '0'.repeat(64),
      },
    });
  return { db, app, accountId, post, headers, operatorId, grant, body, send };
}
describe.skipIf(!process.env.TEST_DATABASE_URL)('M7A owner consent (real PostgreSQL)', () => {
  it('reviews a purpose-bound vendor request without exposing data; approval cannot broaden or replay it', async () => {
    const t = await setup();
    const request = {
      ...t.body(randomUUID()),
      action: 'request',
      minutes: 15,
      scopes: ['accounts'],
    };
    const payload = { ...request, grantId: undefined, ownerId: undefined };
    const sendRequest = (b: object) =>
      t.app.inject({
        method: 'POST',
        url: '/owner/v1/support/read',
        payload: b,
        headers: {
          'x-pharmapro-support-signature': createHmac('sha256', SECRET)
            .update(JSON.stringify(b))
            .digest('hex'),
        },
      });
    const r = await sendRequest(payload);
    expect(r.statusCode, r.body).toBe(200);
    expect(Object.keys(r.json()).sort()).toEqual(['expiresAt', 'requestId']);
    expect((await sendRequest(payload)).statusCode).toBe(403);
    const state = await t.app.inject({
      method: 'GET',
      url: '/owner/v1/auth/support/grants',
      headers: t.headers,
    });
    expect(state.json().requests).toHaveLength(1);
    expect(state.json().requests[0].purpose).toBe(payload.reason);
    const approval = {
      operatorId: t.operatorId,
      purpose: payload.reason,
      scopes: ['accounts'],
      minutes: 10,
      requestId: r.json().requestId,
    };
    for (const extra of [
      { purpose: 'Unapproved purpose' },
      { minutes: 60 },
      { scopes: ['accounts', 'overview'] },
      { operatorId: randomUUID() },
    ])
      expect(
        (await t.post('/owner/v1/auth/support/grants', { ...approval, ...extra }, t.headers))
          .statusCode,
      ).toBe(403);
    const approvals = await Promise.all([
      t.post('/owner/v1/auth/support/grants', approval, t.headers),
      t.post('/owner/v1/auth/support/grants', approval, t.headers),
    ]);
    expect(approvals.map((r) => r.statusCode).sort()).toEqual([200, 403]);
    const g = approvals.find((r) => r.statusCode === 200)!;
    expect(g.statusCode, g.body).toBe(200);
    expect((await t.post('/owner/v1/auth/support/grants', approval, t.headers)).statusCode).toBe(
      403,
    );
    expect(
      (await t.send({ ...t.body(g.json().id), action: 'accounts', reason: 'Different purpose' }))
        .statusCode,
    ).toBe(403);
    expect((await t.send({ ...t.body(g.json().id), action: 'accounts' })).statusCode).toBe(200);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/owner/v1/auth/support/grants',
          headers: t.headers,
        })
      ).json().requests,
    ).toEqual([]);
    await expect(
      t.db.pool.query('UPDATE owner_support_access_requests SET minutes=60'),
    ).rejects.toThrow(/immutable/);
    await expect(
      t.db.pool.query("UPDATE owner_support_grants SET purpose='Changed purpose'"),
    ).rejects.toThrow(/cannot be changed/);
  });
  it('rejects future-start grants, expired requests and missing purpose; rate-limits pending requests', async () => {
    const t = await setup();
    expect(
      (
        await t.post(
          '/owner/v1/auth/support/grants',
          { operatorId: t.operatorId, scopes: ['accounts'], minutes: 15 },
          t.headers,
        )
      ).statusCode,
    ).toBe(400);
    const c = new SupportConsent(t.db.pool, 'customer-A');
    const request = { ...t.body(randomUUID()), scopes: ['accounts'], minutes: 15 };
    for (let i = 0; i < 3; i++) await c.request(request);
    await expect(c.request(request)).rejects.toThrow(/Too many/);
    await expect(c.request({ ...request, installationId: 'wrong' })).rejects.toThrow(
      /installation/,
    );
    const expired = randomUUID();
    await t.db.pool.query(
      `INSERT INTO owner_support_access_requests(id,customer_id,installation_id,operator_id,operator_name,purpose,scopes,minutes,created_at,expires_at) VALUES($1,'customer-A','installation-A',$2,'Vendor','Owner requested investigation',ARRAY['accounts'],15,now()-interval '1 hour',now()-interval '1 minute')`,
      [expired, t.operatorId],
    );
    expect(
      (
        await t.post(
          '/owner/v1/auth/support/grants',
          {
            operatorId: t.operatorId,
            purpose: request.reason,
            scopes: ['accounts'],
            minutes: 10,
            requestId: expired,
          },
          t.headers,
        )
      ).statusCode,
    ).toBe(403);
    const future = randomUUID();
    await t.db.pool.query(
      `INSERT INTO owner_support_grants(id,account_id,customer_id,installation_id,operator_id,scopes,purpose,created_at,expires_at) VALUES($1,$2,'customer-A','installation-A',$3,ARRAY['accounts'],'Owner requested investigation',now()+interval '1 minute',now()+interval '16 minutes')`,
      [future, t.accountId, t.operatorId],
    );
    expect((await t.send({ ...t.body(future), action: 'accounts' })).statusCode).toBe(403);
  });
  it('requires explicit owner consent, MFA and CSRF; configured credentials alone grant nothing', async () => {
    const t = await setup();
    expect((await t.send(t.body(randomUUID()))).statusCode).toBe(403);
    expect(
      (
        await t.post('/owner/v1/auth/support/grants', {
          operatorId: t.operatorId,
          scopes: ['overview'],
          minutes: 15,
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await t.post(
          '/owner/v1/auth/support/grants',
          { operatorId: t.operatorId, scopes: ['overview'], minutes: 15 },
          { cookie: t.headers.cookie },
        )
      ).statusCode,
    ).toBe(403);
    await t.db.pool.query('UPDATE owner_accounts SET mfa_enabled=false WHERE id=$1', [t.accountId]);
    expect(
      (
        await t.post(
          '/owner/v1/auth/support/grants',
          { operatorId: t.operatorId, scopes: ['overview'], minutes: 15 },
          t.headers,
        )
      ).statusCode,
    ).toBe(403);
  });
  it('defaults off even with the old secret and customer mapping configured', async () => {
    const t = await setup(false);
    expect((await t.send(t.body(randomUUID()))).statusCode).toBe(503);
    expect(
      (
        await t.post(
          '/owner/v1/auth/support/grants',
          { operatorId: t.operatorId, scopes: ['overview'], minutes: 15 },
          t.headers,
        )
      ).statusCode,
    ).toBe(503);
  });
  it('enforces signatures, exact tenant/installation/operator/owner and replay', async () => {
    const t = await setup(),
      g = await t.grant(),
      b = t.body(g.id);
    for (const changed of [
      { customerId: 'customer-B' },
      { installationId: 'installation-B' },
      { operatorId: randomUUID() },
      { ownerId: randomUUID() },
      { grantId: randomUUID() },
      { expiresAt: Date.now() - 1 },
    ])
      expect((await t.send({ ...b, nonce: randomUUID(), ...changed })).statusCode).toBe(403);
    expect((await t.send({ ...b, nonce: randomUUID() }, false)).statusCode).toBe(403);
    const r = await t.send(b);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().owner.id).toBe(t.accountId);
    expect((await t.send(b)).statusCode).toBe(403);
    const accounts = await t.send({ ...t.body(g.id), action: 'accounts' });
    expect(accounts.json().accounts.map((a: { id: string }) => a.id)).toEqual([t.accountId]);
    expect((await t.db.pool.query('SELECT count(*) n FROM store_sales')).rows[0].n).toBe(0);
  });
  it('enforces scope, expiry and immediate revocation on every new read', async () => {
    const t = await setup(),
      limited = await t.grant(['accounts']);
    expect((await t.send(t.body(limited.id))).statusCode).toBe(403);
    const g = await t.grant();
    expect((await t.send(t.body(g.id))).statusCode).toBe(200);
    expect(
      (await t.post('/owner/v1/auth/support/revoke', { grantId: g.id }, t.headers)).statusCode,
    ).toBe(200);
    expect((await t.send(t.body(g.id))).statusCode).toBe(403);
    const expired = await t.grant();
    await t.db.pool.query(
      "UPDATE owner_support_grants SET expires_at=created_at+interval '1 millisecond' WHERE id=$1",
      [expired.id],
    );
    expect((await t.send(t.body(expired.id))).statusCode).toBe(403);
  });
  it('does not let a grant be expanded, reactivated or revoked by another owner', async () => {
    const t = await setup(),
      g = await t.grant(['accounts']);
    await expect(
      t.db.pool.query(
        "UPDATE owner_support_grants SET scopes=ARRAY['accounts','overview'] WHERE id=$1",
        [g.id],
      ),
    ).rejects.toThrow(/cannot be expanded/);
    await expect(
      t.db.pool.query(
        "UPDATE owner_support_grants SET expires_at=expires_at+interval '1 minute' WHERE id=$1",
        [g.id],
      ),
    ).rejects.toThrow(/cannot be expanded/);
    const consent = new SupportConsent(t.db.pool, 'customer-A');
    await expect(consent.revoke(randomUUID(), g.id)).rejects.toThrow(/not found/);
    await consent.revoke(t.accountId, g.id);
    await expect(
      t.db.pool.query('UPDATE owner_support_grants SET revoked_at=NULL WHERE id=$1', [g.id]),
    ).rejects.toThrow(/reactivated/);
    await expect(t.db.pool.query('TRUNCATE owner_support_audit')).rejects.toThrow(/append-only/);
  });
  it('revokes on account security changes and protects audit rows against alteration', async () => {
    const t = await setup(),
      g = await t.grant();
    await t.send(t.body(g.id));
    await t.db.pool.query("UPDATE owner_accounts SET status='disabled' WHERE id=$1", [t.accountId]);
    expect((await t.send(t.body(g.id))).statusCode).toBe(403);
    expect(
      (await t.db.pool.query('SELECT revoked_at FROM owner_support_grants WHERE id=$1', [g.id]))
        .rows[0].revoked_at,
    ).not.toBeNull();
    await expect(t.db.pool.query("UPDATE owner_support_audit SET action='hidden'")).rejects.toThrow(
      /append-only/,
    );
    await expect(t.db.pool.query('DELETE FROM owner_support_audit')).rejects.toThrow(/append-only/);
  });
  it('serializes revocation with an in-flight read and denies reads after revoke completes', async () => {
    const t = await setup(),
      g = await t.grant(),
      consent = new SupportConsent(t.db.pool, 'customer-A');
    let entered!: () => void, release!: () => void;
    const ready = new Promise<void>((r) => (entered = r)),
      wait = new Promise<void>((r) => (release = r));
    const read = consent.read({ ...t.body(g.id), action: 'overview' }, async () => {
      entered();
      await wait;
      return { safe: true };
    });
    await ready;
    let revoked = false;
    const revoke = consent.revoke(t.accountId, g.id).then(() => {
      revoked = true;
    });
    await t.db.pool.query('SELECT 1');
    expect(revoked).toBe(false);
    release();
    await read;
    await revoke;
    expect((await t.send(t.body(g.id))).statusCode).toBe(403);
  });
});
