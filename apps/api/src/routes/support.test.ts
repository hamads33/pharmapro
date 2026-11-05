import { createHmac, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { freshDatabase } from '../sync/test-db';
import { OwnerAuth } from '../owner/auth';
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
describe.skipIf(!process.env.TEST_DATABASE_URL)('signed read-only owner impersonation', () => {
  it('enforces tenant binding, signatures, expiry, replay protection, target state, and a read-only audit', async () => {
    const db = await freshDatabase();
    cleanup.push(db.drop);
    const secret = 'local-test-owner-support-secret-123456789';
    const app = await buildApp({
      pool: db.pool,
      config: loadConfig({
        NODE_ENV: 'test',
        OWNER_SUPPORT_SECRET: secret,
        OWNER_SUPPORT_CUSTOMER_ID: 'customer-1',
      }),
    });
    cleanup.push(() => app.close());
    const auth = new OwnerAuth(db.pool, { N: 1024, r: 8, p: 1 });
    const { accountId } = await auth.invite('support-owner@example.test', 'Owner');
    await db.pool.query("UPDATE owner_accounts SET status='active' WHERE id=$1", [accountId]);
    const body = {
      customerId: 'customer-1',
      operatorId: randomUUID(),
      operatorName: 'Support Admin',
      ownerId: accountId,
      reason: 'Investigate owner reports',
      action: 'overview',
      expiresAt: Date.now() + 30000,
      nonce: randomUUID(),
    };
    const send = (b: typeof body, sign = true) =>
      app.inject({
        method: 'POST',
        url: '/owner/v1/support/read',
        payload: b,
        headers: {
          'x-pharmapro-support-signature': sign
            ? createHmac('sha256', secret).update(JSON.stringify(b)).digest('hex')
            : '0'.repeat(64),
        },
      });
    expect((await send(body, false)).statusCode).toBe(403);
    expect((await send({ ...body, customerId: 'other-customer' })).statusCode).toBe(403);
    expect((await send({ ...body, expiresAt: Date.now() - 1 })).statusCode).toBe(403);
    expect((await send({ ...body, nonce: randomUUID(), ownerId: randomUUID() })).statusCode).toBe(
      404,
    );
    const result = await send(body);
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().owner.id).toBe(accountId);
    expect((await send(body)).statusCode).toBe(403);
    expect((await send({ ...body, nonce: randomUUID(), action: 'delete' })).statusCode).toBe(400);
    expect(
      Number(
        (await db.pool.query("SELECT count(*) n FROM owner_audit WHERE action='support.overview'"))
          .rows[0].n,
      ),
    ).toBe(1);
    expect(Number((await db.pool.query('SELECT count(*) n FROM store_sales')).rows[0].n)).toBe(0);
  });
});
