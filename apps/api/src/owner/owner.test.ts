import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { owner } from '@pharmapro/contracts';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { SyncService } from '../sync/service';
import { freshDatabase } from '../sync/test-db';
import { OwnerAuth } from './auth';
import { buildFixture, ingestFixture } from './fixture';
import type { FixtureExpected } from './fixture';

const testDb = process.env['TEST_DATABASE_URL'];
const ORIGIN = 'http://localhost:5174';
const FAST = { N: 1024, r: 8, p: 1 };
const TODAY = '2026-10-21';
const NOW = new Date('2026-10-21T08:00:00Z'); // 13:00 in Karachi

type DB = Awaited<ReturnType<typeof freshDatabase>>;
let db: DB;
let app: Awaited<ReturnType<typeof buildApp>>;
let expected: FixtureExpected;
let cookie = '';
let csrf = '';

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url,
    payload: body as object,
    headers: { origin: ORIGIN, 'x-requested-with': 'pharmapro-dashboard', ...headers },
  });
const get = (url: string, c = cookie) =>
  app.inject({ method: 'GET', url, headers: c ? { cookie: c } : {} });
const json = async <T>(url: string) => {
  const r = await get(url);
  expect(r.statusCode, `${url}: ${r.body}`).toBe(200);
  return r.json() as T;
};
const cookieOf = (setCookie: string | string[] | undefined) => String(setCookie).split(';')[0]!;

async function createOwner(email: string, password: string) {
  const auth = new OwnerAuth(db.pool, FAST);
  const { token } = await auth.invite(email, 'Owner Person');
  await auth.usePasswordToken(token, password, null);
  return auth;
}
async function login(email: string, password: string) {
  const r = await post('/owner/v1/auth/login', { email, password });
  expect(r.statusCode, r.body).toBe(200);
  return {
    cookie: cookieOf(r.headers['set-cookie']),
    csrf: (r.json() as owner.OwnerMe).csrfToken,
    raw: r,
  };
}

beforeAll(async () => {
  if (!testDb) return;
  db = await freshDatabase();
  const fx = buildFixture({ products: 40, days: 60, salesPerDay: 12, endDate: TODAY, seed: 11 });
  expected = fx.expected;
  // A sale at 00:30 Karachi time (19:30 UTC the day before) belongs to the new business day.
  const boundary = randomUUID();
  const boundaryItem = randomUUID();
  fx.rows.push(
    {
      table: 'sales',
      op: 'insert',
      key: boundary,
      data: {
        id: boundary,
        receipt_seq: 999_999,
        receipt_no: 'AB12-999999',
        business_date: TODAY,
        cashier_id: 'u-cash',
        line_count: 1,
        subtotal_paisa: 12_300,
        discount_paisa: 0,
        tax_paisa: 0,
        total_paisa: 12_300,
        payment_method: 'cash',
        tendered_paisa: 20_000,
        change_paisa: 7_700,
        completed_at: '2026-10-20T19:30:00.000Z',
      },
    },
    {
      table: 'sale_items',
      op: 'insert',
      key: boundaryItem,
      data: {
        id: boundaryItem,
        sale_id: boundary,
        line_no: 1,
        product_id: 'p1',
        unit_id: 'p1-tab',
        brand_name: 'Amoxil 1',
        strength: '500 mg',
        dosage_form: 'Tablet',
        generic_name: null,
        unit_label: 'Tablet',
        base_units_per_unit: 1,
        base_unit_plural: 'tablets',
        quantity: 1,
        base_quantity: 1,
        unit_price_paisa: 12_300,
        line_total_paisa: 12_300,
        pinned_batch_id: null,
      },
    },
    {
      table: 'payments',
      op: 'insert',
      key: `pay-${boundary}`,
      data: {
        id: `pay-${boundary}`,
        sale_id: boundary,
        method: 'cash',
        amount_paisa: 12_300,
        tendered_paisa: 20_000,
        change_paisa: 7_700,
        received_at: '2026-10-20T19:30:00.000Z',
        received_by: 'u-cash',
      },
    },
  );
  expected.salesCount++;
  expected.grossPaisa += 12_300;
  expected.cashReceivedPaisa += 12_300;
  const day = expected.byDay.get(TODAY) ?? { count: 0, gross: 0, refunded: 0 };
  day.count++;
  day.gross += 12_300;
  expected.byDay.set(TODAY, day);
  expected.soldBaseByProduct.set('p1', (expected.soldBaseByProduct.get('p1') ?? 0) + 1);
  expected.revenueByProduct.set('p1', (expected.revenueByProduct.get('p1') ?? 0) + 12_300);
  await ingestFixture(new SyncService(db.pool), fx.rows);
  app = await buildApp({
    config: loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: ORIGIN, OWNER_COOKIE_SECURE: '0' }),
    pool: db.pool,
    ownerScrypt: FAST,
    now: () => NOW,
  });
  await createOwner('owner@example.com', 'correct horse battery');
  ({ cookie, csrf } = await login('owner@example.com', 'correct horse battery'));
}, 120_000);
afterAll(async () => {
  await app?.close();
  await db?.drop();
});

/** The whole fixture history (first business day is part of the pre-M3A snapshot). */
const ALL = `from=2026-08-23&to=${TODAY}`;

describe.skipIf(!testDb)('M3B owner authentication and access control (real PostgreSQL)', () => {
  it('every report refuses requests without a valid session', async () => {
    const routes = app.printRoutes({ commonPrefix: false });
    const reports = [
      '/owner/v1/overview?from=2026-10-01&to=2026-10-21',
      '/owner/v1/sales?from=2026-10-01&to=2026-10-21',
      `/owner/v1/sales/${randomUUID()}`,
      '/owner/v1/reports/series?from=2026-10-01&to=2026-10-21',
      '/owner/v1/reports/top-medicines?from=2026-10-01&to=2026-10-21',
      '/owner/v1/inventory/products',
      '/owner/v1/inventory/products/p1',
      '/owner/v1/inventory/batches',
      '/owner/v1/inventory/movements?from=2026-10-01&to=2026-10-21',
      '/owner/v1/purchases?from=2026-01-01&to=2026-10-21',
      '/owner/v1/suppliers',
      '/owner/v1/returns?from=2026-10-01&to=2026-10-21',
      '/owner/v1/quarantine',
      '/owner/v1/sync',
      '/owner/v1/auth/me',
    ];
    expect(routes).toContain('overview');
    for (const url of reports) {
      for (const c of ['', 'pp_owner=forged', `pp_owner=${'A'.repeat(43)}`]) {
        const r = await get(url, c);
        expect(r.statusCode, `${url} with "${c}"`).toBe(401);
        expect(r.body).not.toContain('store_');
      }
    }
  });

  it('sets a hardened cookie, never stores the session value, and exposes no secrets', async () => {
    const { raw } = await login('owner@example.com', 'correct horse battery');
    const set = String(raw.headers['set-cookie']);
    expect(set).toMatch(
      /^pp_owner=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+/,
    );
    const value = set.split(';')[0]!.split('=')[1]!;
    const sessions = JSON.stringify((await db.pool.query('SELECT * FROM owner_sessions')).rows);
    expect(sessions).not.toContain(value);
    expect(raw.body).not.toMatch(/password|scrypt|hash/i);
    const me = await json<owner.OwnerMe>('/owner/v1/auth/me');
    expect(me.account.email).toBe('owner@example.com');
    expect(JSON.stringify(me)).not.toMatch(/scrypt|password/);
  });

  it('rejects wrong passwords, locks after repeated failures and does not reveal which accounts exist', async () => {
    await createOwner('lock@example.com', 'another good password');
    const unknown = await post('/owner/v1/auth/login', {
      email: 'nobody@example.com',
      password: 'x'.repeat(12),
    });
    const wrong = await post('/owner/v1/auth/login', {
      email: 'lock@example.com',
      password: 'x'.repeat(12),
    });
    expect(unknown.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
    expect(unknown.json().message).toBe(wrong.json().message);
    for (let i = 0; i < 4; i++)
      await post('/owner/v1/auth/login', {
        email: 'lock@example.com',
        password: `wrong-${i}-password`,
      });
    const locked = await post('/owner/v1/auth/login', {
      email: 'lock@example.com',
      password: 'another good password',
    });
    expect(locked.statusCode).toBe(429);
  });

  it('blocks cross-site requests and requires the CSRF token for state changes', async () => {
    const evil = await app.inject({
      method: 'POST',
      url: '/owner/v1/auth/login',
      payload: { email: 'owner@example.com', password: 'correct horse battery' },
      headers: { origin: 'https://evil.example', 'x-requested-with': 'pharmapro-dashboard' },
    });
    expect(evil.statusCode).toBe(403);
    const form = await app.inject({
      method: 'POST',
      url: '/owner/v1/auth/login',
      payload: { email: 'owner@example.com', password: 'correct horse battery' },
      headers: { origin: ORIGIN },
    });
    expect(form.statusCode).toBe(403);
    const s = await login('owner@example.com', 'correct horse battery');
    expect((await post('/owner/v1/auth/logout', {}, { cookie: s.cookie })).statusCode).toBe(403);
    expect(
      (await post('/owner/v1/auth/logout', {}, { cookie: s.cookie, 'x-csrf-token': csrf }))
        .statusCode,
    ).toBe(403);
    expect(
      (await post('/owner/v1/auth/logout', {}, { cookie: s.cookie, 'x-csrf-token': s.csrf }))
        .statusCode,
    ).toBe(200);
    expect((await get('/owner/v1/auth/me', s.cookie)).statusCode).toBe(401);
  });

  it('one-time password links work once; weak passwords are refused; MFA accounts get only a challenge; changing the password ends other sessions', async () => {
    const auth = new OwnerAuth(db.pool, FAST);
    const { token } = await auth.invite('new@example.com', 'New Owner');
    expect(
      (await post('/owner/v1/auth/password-token', { token, password: 'short' })).statusCode,
    ).toBe(400);
    expect(
      (await post('/owner/v1/auth/password-token', { token, password: 'a long enough secret' }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await post('/owner/v1/auth/password-token', { token, password: 'a long enough secret' })
      ).json(),
    ).toMatchObject({ error: 'invalid_token' });
    const a = await login('new@example.com', 'a long enough secret');
    const b = await login('new@example.com', 'a long enough secret');
    const changed = await post(
      '/owner/v1/auth/change-password',
      { currentPassword: 'a long enough secret', newPassword: 'an even longer secret' },
      { cookie: a.cookie, 'x-csrf-token': a.csrf },
    );
    expect(changed.statusCode).toBe(200);
    expect((await get('/owner/v1/auth/me', a.cookie)).statusCode).toBe(200);
    expect((await get('/owner/v1/auth/me', b.cookie)).statusCode).toBe(401);
    // With two-step verification on, the password alone yields a challenge, never a session.
    await db.pool.query(
      "UPDATE owner_accounts SET mfa_enabled = true, mfa_totp_secret = '\\x00'::bytea WHERE email = 'new@example.com'",
    );
    const half = await post('/owner/v1/auth/login', {
      email: 'new@example.com',
      password: 'an even longer secret',
    });
    expect(half.statusCode).toBe(200);
    expect(half.json()).toMatchObject({ mfaRequired: true, challenge: expect.any(String) });
    expect(half.headers['set-cookie']).toBeUndefined();
    await auth.disable('new@example.com');
    expect((await get('/owner/v1/auth/me', a.cookie)).statusCode).toBe(401);
  });

  it('offers only authentication and signed read-only support POSTs, and reading never changes pharmacy data', async () => {
    const routes = app.printRoutes({ commonPrefix: false });
    const ownerPosts = routes
      .split('\n')
      .filter((l) => l.includes('/owner/') && l.includes('POST'));
    for (const l of ownerPosts)
      expect(l).toMatch(
        /auth\/(login|logout|password-token|change-password|support\/(grants|revoke)|mfa\/(verify|setup|enable|disable|recovery-codes))|\/owner\/v1\/support\/read \(POST\)/,
      );
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const)
      expect(
        (await app.inject({ method, url: '/owner/v1/sales', headers: { cookie } })).statusCode,
      ).toBe(404);
    const fingerprint = async () =>
      (
        await db.pool.query<{ t: string }>(
          `SELECT string_agg(t || ':' || n, ',' ORDER BY t) AS t FROM (
             SELECT 'sales' AS t, count(*) || ':' || coalesce(sum(total_paisa), 0) AS n FROM store_sales
             UNION ALL SELECT 'balances', count(*) || ':' || coalesce(sum(quantity_base), 0) FROM store_batch_balances
             UNION ALL SELECT 'movements', count(*)::text FROM store_stock_movements
             UNION ALL SELECT 'events', count(*)::text FROM sync_events
             UNION ALL SELECT 'returns', count(*) || ':' || coalesce(sum(refund_paisa), 0) FROM store_returns) x`,
        )
      ).rows[0]!.t;
    const before = await fingerprint();
    for (const url of [
      `/owner/v1/overview?${ALL}`,
      `/owner/v1/sales?${ALL}`,
      '/owner/v1/inventory/products',
      '/owner/v1/inventory/batches?filter=expired',
      `/owner/v1/returns?${ALL}`,
      '/owner/v1/quarantine',
      '/owner/v1/sync',
    ])
      await json(url);
    expect(await fingerprint()).toBe(before);
  });
});

describe.skipIf(!testDb)('M3B financial reports reconcile with the synchronized records', () => {
  it('overview: gross, refunds, net, cash and counts equal the independently computed history (including pre-M3A snapshot records)', async () => {
    const o = await json<owner.Overview>(`/owner/v1/overview?${ALL}`);
    expect(o.sales).toEqual({ count: expected.salesCount, grossPaisa: expected.grossPaisa });
    expect(o.returns).toMatchObject({
      count: expected.returnsCount,
      refundedPaisa: expected.refundedPaisa,
      inventoryOnlyCount: expected.inventoryOnlyCount,
    });
    expect(o.netSalesPaisa).toBe(expected.grossPaisa - expected.refundedPaisa);
    expect(o.cash).toEqual({
      receivedPaisa: expected.cashReceivedPaisa,
      refundedPaisa: expected.refundedPaisa,
      netPaisa: expected.cashReceivedPaisa - expected.refundedPaisa,
    });
    expect(o.daily).toHaveLength(60);
    for (const point of o.daily) {
      const d = expected.byDay.get(point.bucket) ?? { count: 0, gross: 0, refunded: 0 };
      expect([point.bucket, point.salesCount, point.grossPaisa, point.refundedPaisa]).toEqual([
        point.bucket,
        d.count,
        d.gross,
        d.refunded,
      ]);
    }
    // The first business day was uploaded as part of the initial snapshot: it is reported.
    expect(o.daily[0]!.bucket).toBe(expected.firstDate);
    expect(o.daily[0]!.salesCount).toBeGreaterThan(0);
    expect(o.freshness.status).toBe('receiving');
    expect(o.problems).toEqual([]);
  });

  it('weekly and monthly totals equal the daily totals; a sale at 00:30 Karachi time counts on the new day', async () => {
    const days = (
      await json<{ points: owner.SeriesPoint[] }>(`/owner/v1/reports/series?${ALL}&granularity=day`)
    ).points;
    for (const g of ['week', 'month']) {
      const pts = (
        await json<{ points: owner.SeriesPoint[] }>(
          `/owner/v1/reports/series?${ALL}&granularity=${g}`,
        )
      ).points;
      expect(pts.reduce((s, p) => s + p.grossPaisa, 0)).toBe(expected.grossPaisa);
      expect(pts.reduce((s, p) => s + p.refundedPaisa, 0)).toBe(expected.refundedPaisa);
    }
    expect(days.find((p) => p.bucket === TODAY)!.grossPaisa).toBe(expected.byDay.get(TODAY)!.gross);
    const todaySales = await json<owner.Page<owner.SaleRow>>(
      `/owner/v1/sales?from=${TODAY}&to=${TODAY}&q=999999`,
    );
    expect(todaySales.items[0]).toMatchObject({ receiptNo: 'AB12-999999', businessDate: TODAY });
    const yesterday = await json<owner.Page<owner.SaleRow>>(
      `/owner/v1/sales?from=2026-10-20&to=2026-10-20&q=999999`,
    );
    expect(yesterday.total).toBe(0);
  });

  it('top medicines by revenue and by quantity match the sale lines, in base units', async () => {
    const top = await json<{ items: owner.TopMedicine[] }>(
      `/owner/v1/reports/top-medicines?${ALL}&by=revenue&limit=5`,
    );
    const best = [...expected.revenueByProduct.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0]!;
    expect(top.items[0]).toMatchObject({
      productId: best[0],
      revenuePaisa: best[1],
      baseUnitPlural: 'tablets',
    });
    const byQty = await json<{ items: owner.TopMedicine[] }>(
      `/owner/v1/reports/top-medicines?${ALL}&by=quantity&limit=50`,
    );
    for (const item of byQty.items)
      expect(item.soldBase).toBe(expected.soldBaseByProduct.get(item.productId));
  });

  it('sales history paginates, filters and shows the original receipt, payment and returns', async () => {
    const p1 = await json<
      owner.Page<owner.SaleRow> & { totals: { count: number; grossPaisa: number } }
    >(`/owner/v1/sales?${ALL}&pageSize=20&page=1`);
    const p2 = await json<owner.Page<owner.SaleRow>>(`/owner/v1/sales?${ALL}&pageSize=20&page=2`);
    expect(p1.items).toHaveLength(20);
    expect(p1.total).toBe(expected.salesCount);
    expect(p1.totals.grossPaisa).toBe(expected.grossPaisa);
    expect(new Set([...p1.items, ...p2.items].map((s) => s.id)).size).toBe(40);
    expect(p1.items.every((s) => s.cashierName === null)).toBe(true); // not approved for cloud use (Q-50)
    const withReturn = (await json<owner.Page<owner.SaleRow>>(`/owner/v1/sales?${ALL}&q=000007`))
      .items[0]!;
    const detail = await json<owner.SaleDetail>(`/owner/v1/sales/${withReturn.id}`);
    expect(detail.receiptNo).toBe('AB12-000007');
    expect(detail.lines.reduce((s, l) => s + l.lineTotalPaisa, 0)).toBe(detail.totalPaisa);
    expect(detail.payments[0]!.amountPaisa).toBe(detail.totalPaisa);
    expect(detail.returns).toHaveLength(1);
    expect(detail.lines[0]!.returnedQuantity).toBe(1);
    expect((await get(`/owner/v1/sales/${randomUUID()}`)).statusCode).toBe(404);
  });

  it('refuses invalid dates, reversed or oversized ranges and oversized pages', async () => {
    for (const q of [
      'from=2026-02-30&to=2026-03-01',
      'from=2026-10-21&to=2026-10-01',
      'from=2020-01-01&to=2026-10-21',
      'from=2026-10-01&to=2026-10-21&pageSize=1000',
      'from=x&to=y',
    ]) {
      const r = await get(`/owner/v1/sales?${q}`);
      expect(r.statusCode, q).toBe(400);
      expect(r.json()).toMatchObject({ error: 'invalid_request' });
    }
    expect(
      (await get('/owner/v1/reports/series?from=2025-01-01&to=2026-10-21&granularity=day'))
        .statusCode,
    ).toBe(400);
    expect((await get('/owner/v1/reports/cashiers?from=2026-10-01&to=2026-10-21')).statusCode).toBe(
      403,
    );
  });
});

describe.skipIf(!testDb)('M3B inventory reporting', () => {
  it('batch stock equals the movements; expired and returned stock are never sellable; valuation uses the recorded batch costs', async () => {
    let page = 1;
    const products: owner.ProductStock[] = [];
    for (;;) {
      const r = await json<owner.Page<owner.ProductStock>>(
        `/owner/v1/inventory/products?pageSize=100&page=${page}`,
      );
      products.push(...r.items);
      if (products.length >= r.total) break;
      page++;
    }
    expect(products).toHaveLength(40);
    let expectedValue = 0;
    let unvaluedExpected = false;
    for (const p of products) {
      const batches = [...expected.batchProduct.entries()]
        .filter(([, pid]) => pid === p.productId)
        .map(([b]) => b);
      const onHand = batches.reduce((s, b) => s + expected.batchBalance.get(b)!, 0);
      const fresh = batches
        .filter((b) => expected.batchExpiry.get(b)! >= TODAY)
        .reduce((s, b) => s + expected.batchBalance.get(b)!, 0);
      expect(p.onHandBase, p.productId).toBe(onHand);
      expect(p.sellableBase, p.productId).toBe(expected.productActive.get(p.productId) ? fresh : 0);
      expect(p.expiredBase).toBe(onHand - fresh);
      if (!expected.productActive.get(p.productId)) expect(p.status).toBe('disabled');
      for (const b of batches)
        if (
          expected.batchExpiry.get(b)! >= TODAY &&
          expected.productActive.get(p.productId) &&
          expected.batchBalance.get(b)! > 0
        ) {
          const c = expected.batchCost.get(b);
          if (c === null) unvaluedExpected = true;
          else expectedValue += expected.batchBalance.get(b)! * c!;
        }
    }
    expect(unvaluedExpected).toBe(false); // the cost-less batches in the fixture are expired
    const o = await json<owner.Overview>(`/owner/v1/overview?${ALL}`);
    expect(o.valuation.sellablePaisa).toBe(expectedValue);
    // Batches with stock whose receipt had no cost are counted as unvalued, never guessed.
    const unvalued = [...expected.batchCost.entries()].filter(
      ([b, c]) => c === null && expected.batchBalance.get(b)! > 0,
    ).length;
    expect(o.valuation.unvaluedBatches).toBe(unvalued);
    // Returned (quarantined) stock is reported separately and is not part of on-hand stock.
    expect(products.reduce((s, p) => s + p.quarantineBase, 0)).toBe(expected.quarantineHeld);
  });

  it('lists expired and near-expiry batches separately', async () => {
    const expired = await json<owner.Page<owner.BatchRow>>(
      '/owner/v1/inventory/batches?filter=expired&pageSize=100',
    );
    const exp = [...expected.batchExpiry.entries()].filter(
      ([b, d]) => d < TODAY && expected.batchBalance.get(b)! > 0,
    );
    expect(expired.total).toBe(exp.length);
    expect(expired.items.every((b) => b.status === 'expired' && b.expiryDate < TODAY)).toBe(true);
    const expiring = await json<owner.Page<owner.BatchRow>>(
      '/owner/v1/inventory/batches?filter=expiring&pageSize=100',
    );
    expect(
      expiring.items.every(
        (b) => b.status === 'expiring' && b.daysToExpiry >= 0 && b.daysToExpiry <= 90,
      ),
    ).toBe(true);
    expect(expiring.total).toBeGreaterThan(0);
    const detail = await json<owner.ProductDetail>('/owner/v1/inventory/products/p0');
    const statusOf = (b: string) => {
      const bal = expected.batchBalance.get(b)!;
      const exp = expected.batchExpiry.get(b)!;
      const days = (Date.parse(exp) - Date.parse(TODAY)) / 86_400_000;
      return bal <= 0 ? 'empty' : exp < TODAY ? 'expired' : days <= 90 ? 'expiring' : 'ok';
    };
    const p0 = [...expected.batchProduct.entries()].filter(([, p]) => p === 'p0').map(([b]) => b);
    expect(detail.batches.map((b) => [b.batchId, b.status])).toEqual(
      expect.arrayContaining(p0.map((b) => [b, statusOf(b)])),
    );
    expect(detail.batches.map((b) => b.status)).toContain('expiring');
  });

  it('movements, purchases, suppliers, returns and returned stock are readable and consistent', async () => {
    const adj = await json<owner.Page<owner.MovementRow>>(
      `/owner/v1/inventory/movements?${ALL}&kind=adjustment`,
    );
    expect(adj.total).toBeGreaterThan(0);
    expect(adj.items[0]!.reason).toMatch(/damaged/);
    const purchases = await json<owner.Page<owner.PurchaseRow> & { totalCostPaisa: number }>(
      '/owner/v1/purchases?from=2026-01-01&to=2026-10-21&pageSize=100',
    );
    const detail = await json<owner.PurchaseDetail>(
      `/owner/v1/purchases/${purchases.items[0]!.id}`,
    );
    expect(detail.lines.reduce((s, l) => s + l.lineCostPaisa, 0)).toBe(detail.totalCostPaisa);
    const suppliers = await json<{ items: owner.SupplierRow[] }>('/owner/v1/suppliers');
    expect(suppliers.items[0]!.totalCostPaisa).toBe(purchases.totalCostPaisa);
    const rets = await json<owner.Page<owner.ReturnRow> & { refundedPaisa: number }>(
      `/owner/v1/returns?${ALL}&pageSize=100`,
    );
    expect(rets.total).toBe(expected.returnsCount);
    expect(rets.refundedPaisa).toBe(expected.refundedPaisa);
    const inv = rets.items.find((r) => r.kind === 'inventory_only')!;
    expect(inv.refundPaisa).toBe(0);
    const rd = await json<owner.ReturnDetail>(`/owner/v1/returns/${rets.items[0]!.id}`);
    expect(rd.originalReceiptNo).toMatch(/^AB12-/);
    expect(rd.quarantine).toHaveLength(1);
    const held = await json<owner.Page<owner.QuarantineRow>>(
      '/owner/v1/quarantine?filter=held&pageSize=100',
    );
    expect(held.items.reduce((s, l) => s + l.heldBase, 0)).toBe(expected.quarantineHeld);
    const all = await json<owner.Page<owner.QuarantineRow>>(
      '/owner/v1/quarantine?filter=all&pageSize=100',
    );
    expect(all.items.some((l) => l.dispositions.some((d) => d.decision === 'dispose'))).toBe(true);
  });
});

describe.skipIf(!testDb)('M3B data health: stale, inconsistent and corrupted cloud data', () => {
  it('shows stale data when the pharmacy computer has not sent anything recently', async () => {
    await db.pool.query("UPDATE sync_installation SET last_batch_at = now() - interval '3 hours'");
    const o = await json<owner.Overview>(`/owner/v1/overview?${ALL}`);
    expect(o.freshness.status).toBe('stale');
    expect(o.freshness.detail).toMatch(/No data received for/);
    const s = await json<owner.SyncOverview>('/owner/v1/sync');
    expect(s.acceptedThroughSeq).toBeGreaterThan(0);
    expect(s.device).toMatchObject({ name: 'Fixture PC', status: 'active' });
    await db.pool.query('UPDATE sync_installation SET last_batch_at = now()');
  });

  it('a deliberately corrupted projection makes every report say the data is unreliable', async () => {
    await db.pool.query(
      'UPDATE store_payments SET amount_paisa = amount_paisa + 100 WHERE sale_id = (SELECT id FROM store_sales WHERE receipt_seq = 3)',
    );
    await app.close();
    app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: ORIGIN, OWNER_COOKIE_SECURE: '0' }),
      pool: db.pool,
      ownerScrypt: FAST,
      now: () => NOW,
    });
    ({ cookie } = await login('owner@example.com', 'correct horse battery'));
    const o = await json<owner.Overview>(`/owner/v1/overview?${ALL}`);
    expect(o.freshness.status).toBe('inconsistent');
    expect(o.problems.join(' ')).toMatch(/AB12-000003: payments do not equal the total/);
    expect(o.cash.receivedPaisa).toBe(expected.cashReceivedPaisa + 100);
    const p = await json<owner.Page<owner.ProductStock> & owner.DataStatus>(
      '/owner/v1/inventory/products',
    );
    expect(p.freshness.status).toBe('inconsistent');
  });
});
