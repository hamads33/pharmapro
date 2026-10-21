import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SYNC_PROTOCOL_VERSION, SYNC_SPEC_VERSION } from '@pharmapro/contracts';
import type { SyncEvent } from '@pharmapro/contracts';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import type { IngestHook } from './service';
import { SyncService } from './service';
import { freshDatabase } from './test-db';

const testDb = process.env['TEST_DATABASE_URL'];
const INSTALLATION = 'a'.repeat(32);

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function setup(afterSyncEvent?: IngestHook) {
  const db = await freshDatabase();
  const app: FastifyInstance = await buildApp({
    config: loadConfig({ NODE_ENV: 'test' }),
    pool: db.pool,
    ...(afterSyncEvent ? { afterSyncEvent } : {}),
  });
  cleanup.push(db.drop, () => app.close());
  const service = new SyncService(db.pool);
  const post = (url: string, body: unknown, token?: string) =>
    app.inject({
      method: 'POST',
      url,
      payload: body as object,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  const enroll = async (installationId = INSTALLATION) => {
    const { code } = await service.createPairingCode();
    const r = await post('/sync/v1/enroll', {
      pairingCode: code,
      installationId,
      deviceName: 'Checkout PC',
      appVersion: '0.1.0',
    });
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as { deviceId: string; token: string; expectedSeq: number };
  };
  return { db, app, service, post, enroll };
}

const id = () => randomBytes(16).toString('hex');
let movementBalance = new Map<string, number>();
function product(seq: number, name = `P${seq}`): SyncEvent {
  return {
    seq,
    eventId: id(),
    table: 'products',
    op: 'upsert',
    key: `prod-${seq}`,
    data: {
      id: `prod-${seq}`,
      brand_name: name,
      strength: '500 mg',
      dosage_form: 'Tablet',
      generic_name: null,
      manufacturer: null,
      sku: null,
      base_unit_plural: 'tablets',
      default_unit_id: 'u1',
      low_stock_threshold_base: null,
      is_active: 1,
      created_at: '2026-10-21T05:00:00Z',
      created_by: 'u',
      updated_at: '2026-10-21T05:00:00Z',
      updated_by: 'u',
    },
    origin: 'snapshot',
    createdAt: '2026-10-21T05:00:00.000Z',
  };
}
function movement(
  seq: number,
  movementId: number,
  batch: string,
  qty: number,
  after?: number,
): SyncEvent {
  const bal = (movementBalance.get(batch) ?? 0) + qty;
  movementBalance.set(batch, bal);
  return {
    seq,
    eventId: id(),
    table: 'stock_movements',
    op: 'insert',
    key: String(movementId),
    data: {
      id: movementId,
      product_id: 'prod-1',
      batch_id: batch,
      kind: qty > 0 ? 'opening' : 'sale',
      quantity_base: qty,
      balance_after_base: after ?? bal,
      source_id: 's',
      unit_id: 'u1',
      unit_quantity: qty,
      reason: null,
      user_id: 'u',
      occurred_at: '2026-10-21T05:00:00Z',
    },
    origin: 'live',
    createdAt: '2026-10-21T05:00:00.000Z',
  };
}
const batch = (events: SyncEvent[], extra: object = {}) => ({
  protocol: SYNC_PROTOCOL_VERSION,
  specVersion: SYNC_SPEC_VERSION,
  installationId: INSTALLATION,
  localSchemaVersion: 6,
  appVersion: '0.1.0',
  snapshotThroughSeq: 1,
  events,
  ...extra,
});

describe.skipIf(!testDb)('M3A sync API (real PostgreSQL)', () => {
  it('pairs once with a one-time code; refuses wrong, reused and expired codes, a second device and a second installation', async () => {
    const t = await setup();
    const bad = await t.post('/sync/v1/enroll', {
      pairingCode: 'AAAA-BBBB-CCCC',
      installationId: INSTALLATION,
      deviceName: 'X',
      appVersion: '0',
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toMatchObject({ error: 'pairing_failed' });

    const { code } = await t.service.createPairingCode();
    const ok = await t.post('/sync/v1/enroll', {
      pairingCode: code,
      installationId: INSTALLATION,
      deviceName: 'PC',
      appVersion: '0',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({
      expectedSeq: 1,
      token: expect.stringMatching(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/),
    });
    // The secret is never stored in clear.
    const stored = await t.db.pool.query('SELECT secret_hash FROM sync_devices');
    expect(JSON.stringify(stored.rows)).not.toContain(ok.json().token.split('.')[1]);

    const reuse = await t.post('/sync/v1/enroll', {
      pairingCode: code,
      installationId: INSTALLATION,
      deviceName: 'PC',
      appVersion: '0',
    });
    expect(reuse.json()).toMatchObject({ error: 'pairing_failed' });
    const second = await t.service.createPairingCode();
    expect(
      (
        await t.post('/sync/v1/enroll', {
          pairingCode: second.code,
          installationId: INSTALLATION,
          deviceName: 'PC2',
          appVersion: '0',
        })
      ).json(),
    ).toMatchObject({ error: 'already_enrolled' });
    await t.service.revoke('active');
    expect(
      (
        await t.post('/sync/v1/enroll', {
          pairingCode: second.code,
          installationId: 'b'.repeat(32),
          deviceName: 'PC2',
          appVersion: '0',
        })
      ).json(),
    ).toMatchObject({ error: 'installation_mismatch' });
    const expired = await t.service.createPairingCode(-1);
    expect(
      (
        await t.post('/sync/v1/enroll', {
          pairingCode: expired.code,
          installationId: INSTALLATION,
          deviceName: 'PC2',
          appVersion: '0',
        })
      ).json(),
    ).toMatchObject({ error: 'pairing_failed' });
  });

  it('limits pairing attempts', async () => {
    const t = await setup();
    for (let i = 0; i < 5; i++)
      await t.post('/sync/v1/enroll', {
        pairingCode: 'AAAA-BBBB-CCC' + i,
        installationId: INSTALLATION,
        deviceName: 'X',
        appVersion: '0',
      });
    const { code } = await t.service.createPairingCode();
    const r = await t.post('/sync/v1/enroll', {
      pairingCode: code,
      installationId: INSTALLATION,
      deviceName: 'X',
      appVersion: '0',
    });
    expect(r.statusCode).toBe(429);
  });

  it('stores a batch once: retries of a lost response are recognised; gaps and changed duplicates are refused', async () => {
    const t = await setup();
    const { token } = await t.enroll();
    const events = [product(1), product(2), product(3)];
    const first = await t.post('/sync/v1/batches', batch(events), token);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual({ acceptedThroughSeq: 3, stored: 3, duplicates: 0 });
    // Same batch again (the desktop never saw the answer).
    expect((await t.post('/sync/v1/batches', batch(events), token)).json()).toEqual({
      acceptedThroughSeq: 3,
      stored: 0,
      duplicates: 3,
    });
    // Overlapping batch: 2..4 → only 4 is new.
    expect(
      (await t.post('/sync/v1/batches', batch([events[1]!, events[2]!, product(4)]), token)).json(),
    ).toEqual({
      acceptedThroughSeq: 4,
      stored: 1,
      duplicates: 2,
    });
    // A gap (6 without 5) is refused with the expected sequence.
    const gap = await t.post('/sync/v1/batches', batch([product(6)]), token);
    expect(gap.statusCode).toBe(409);
    expect(gap.json()).toMatchObject({ error: 'sequence_gap', expectedSeq: 5 });
    // Out of order inside a batch.
    expect(
      (await t.post('/sync/v1/batches', batch([product(6), product(5)]), token)).json(),
    ).toMatchObject({
      error: 'invalid_request',
    });
    // Same seq with different content: conflict, kept for investigation.
    const changed = { ...events[0]!, data: { ...events[0]!.data, brand_name: 'Tampered' } };
    const conflict = await t.post('/sync/v1/batches', batch([changed]), token);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({ error: 'event_conflict', seq: 1 });
    expect(
      (await t.db.pool.query('SELECT count(*)::int AS n FROM store_products')).rows[0],
    ).toEqual({ n: 4 });
    expect(
      (await t.db.pool.query("SELECT brand_name FROM store_products WHERE id = 'prod-1'")).rows[0],
    ).toEqual({
      brand_name: 'P1',
    });
    expect(
      (
        await t.db.pool.query(
          "SELECT count(*)::int AS n FROM sync_rejected_events WHERE code = 'event_conflict'",
        )
      ).rows[0],
    ).toEqual({ n: 1 });
    // The event log is immutable.
    await expect(t.db.pool.query('DELETE FROM sync_events')).rejects.toThrow(/immutable/);
  });

  it('mutable records keep the latest version; immutable records cannot be changed by a later event', async () => {
    const t = await setup();
    const { token } = await t.enroll();
    const p1 = product(1, 'Old');
    const p2 = {
      ...product(2, 'New'),
      key: 'prod-1',
      data: { ...product(2, 'New').data, id: 'prod-1' },
    };
    await t.post('/sync/v1/batches', batch([p1, p2]), token);
    expect(
      (await t.db.pool.query("SELECT brand_name, _seq FROM store_products WHERE id = 'prod-1'"))
        .rows[0],
    ).toEqual({
      brand_name: 'New',
      _seq: 2,
    });
    movementBalance = new Map();
    const m = movement(3, 1, 'B1', 10);
    const again = { ...movement(4, 1, 'B1', 99), key: '1' };
    expect((await t.post('/sync/v1/batches', batch([m]), token)).statusCode).toBe(200);
    const r = await t.post('/sync/v1/batches', batch([again]), token);
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ error: 'event_conflict' });
  });

  it('rejects malicious and malformed events without storing anything, and keeps them for investigation', async () => {
    const t = await setup();
    const { token } = await t.enroll();
    const cases: Array<[string, SyncEvent]> = [
      ['unknown table', { ...product(1), table: 'pg_authid' }],
      [
        'users credential column',
        { ...product(1), table: 'users', data: { id: 'x', password_hash: 'h' } },
      ],
      [
        'SQL in column name',
        {
          ...product(1),
          data: { ...product(1).data, 'brand_name"; DROP TABLE store_sales; --': 'x' },
        },
      ],
      ['wrong type', { ...product(1), data: { ...product(1).data, is_active: '1' } }],
      ['key mismatch', { ...product(1), key: 'other' }],
      ['update of immutable', { ...movement(1, 1, 'B', 1), op: 'upsert' }],
      ['delete of non-deletable', { ...product(1), op: 'delete', data: null }],
      [
        'unsafe integer',
        {
          ...movement(1, 1, 'B', 1),
          data: { ...movement(1, 1, 'B', 1).data, quantity_base: 2 ** 60 },
        },
      ],
      [
        'oversized',
        { ...product(1), data: { ...product(1).data, brand_name: 'x'.repeat(70_000) } },
      ],
    ];
    for (const [label, e] of cases) {
      const r = await t.post('/sync/v1/batches', batch([e]), token);
      expect([400, 413, 422], label).toContain(r.statusCode);
    }
    expect((await t.db.pool.query('SELECT count(*)::int AS n FROM sync_events')).rows[0]).toEqual({
      n: 0,
    });
    expect(
      (await t.db.pool.query('SELECT count(*)::int AS n FROM sync_rejected_events')).rows[0]!.n,
    ).toBeGreaterThanOrEqual(6);
    expect((await t.db.pool.query("SELECT to_regclass('store_sales')::text AS t")).rows[0]).toEqual(
      { t: 'store_sales' },
    );
    // A body over the limit is refused before parsing.
    const huge = await t.post(
      '/sync/v1/batches',
      batch(
        Array.from({ length: 500 }, (_, i) => ({
          ...product(i + 1),
          data: { ...product(i + 1).data, brand_name: 'x'.repeat(5000) },
        })),
      ),
      token,
    );
    expect(huge.statusCode).toBe(413);
  });

  it('refuses unsupported protocol or table-spec versions with a clear code', async () => {
    const t = await setup();
    const { token } = await t.enroll();
    for (const extra of [{ protocol: 2 }, { specVersion: SYNC_SPEC_VERSION + 1 }]) {
      const r = await t.post('/sync/v1/batches', batch([product(1)], extra), token);
      expect(r.statusCode).toBe(422);
      expect(r.json()).toMatchObject({ error: 'unsupported_version' });
    }
  });

  it('authenticates every request; a revoked device is refused at once', async () => {
    const t = await setup();
    const { token, deviceId } = await t.enroll();
    expect((await t.post('/sync/v1/batches', batch([product(1)]))).statusCode).toBe(401);
    expect(
      (await t.post('/sync/v1/batches', batch([product(1)]), `${deviceId}.${'A'.repeat(43)}`))
        .statusCode,
    ).toBe(401);
    expect((await t.post('/sync/v1/batches', batch([product(1)]), token)).statusCode).toBe(200);
    await t.service.revoke(deviceId);
    const r = await t.post('/sync/v1/batches', batch([product(2)]), token);
    expect(r.statusCode).toBe(403);
    expect(r.json()).toMatchObject({ error: 'revoked' });
  });

  it('rotates credentials safely: the old token works until the new one is used, then stops', async () => {
    const t = await setup();
    const { token } = await t.enroll();
    const rot = await t.post('/sync/v1/rotate', {}, token);
    const next = (rot.json() as { token: string }).token;
    expect(next).not.toBe(token);
    // Desktop crashed before saving the new token: the old one still works.
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/sync/v1/device',
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode,
    ).toBe(200);
    // First use of the new token promotes it; the old one stops working.
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/sync/v1/device',
          headers: { authorization: `Bearer ${next}` },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/sync/v1/device',
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('concurrent retries of the same batch store it exactly once', async () => {
    const t = await setup();
    const { token } = await t.enroll();
    const events = Array.from({ length: 50 }, (_, i) => product(i + 1));
    const results = await Promise.all(
      Array.from({ length: 6 }, () => t.post('/sync/v1/batches', batch(events), token)),
    );
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(results.reduce((s, r) => s + (r.json() as { stored: number }).stored, 0)).toBe(50);
    expect((await t.db.pool.query('SELECT count(*)::int AS n FROM sync_events')).rows[0]).toEqual({
      n: 50,
    });
  });

  it('a crash in the middle of ingestion stores nothing; the retry stores everything once', async () => {
    let crash = true;
    const t = await setup((seq) => {
      if (crash && seq === 3)
        throw Object.assign(new Error('connection terminated'), { code: 'ECONNRESET' });
    });
    const { token } = await t.enroll();
    const events = Array.from({ length: 5 }, (_, i) => product(i + 1));
    const r = await t.post('/sync/v1/batches', batch(events), token);
    expect(r.statusCode).toBe(503);
    expect((await t.db.pool.query('SELECT count(*)::int AS n FROM sync_events')).rows[0]).toEqual({
      n: 0,
    });
    expect(
      (await t.db.pool.query('SELECT count(*)::int AS n FROM store_products')).rows[0],
    ).toEqual({ n: 0 });
    crash = false;
    expect((await t.post('/sync/v1/batches', batch(events), token)).json()).toMatchObject({
      acceptedThroughSeq: 5,
      stored: 5,
    });
  });

  it('computes stock from movements and flags (never hides) a disagreement', async () => {
    const t = await setup();
    const { token } = await t.enroll();
    movementBalance = new Map();
    await t.post(
      '/sync/v1/batches',
      batch([movement(1, 1, 'B1', 100), movement(2, 2, 'B1', -30), movement(3, 3, 'B2', 5)]),
      token,
    );
    expect(
      (
        await t.db.pool.query(
          'SELECT batch_id, quantity_base FROM store_batch_balances ORDER BY batch_id',
        )
      ).rows,
    ).toEqual([
      { batch_id: 'B1', quantity_base: 70 },
      { batch_id: 'B2', quantity_base: 5 },
    ]);
    expect((await t.app.inject({ method: 'GET', url: '/sync/v1/status' })).json()).toMatchObject({
      status: 'receiving',
    });
    await t.post('/sync/v1/batches', batch([movement(4, 4, 'B1', -10, 999)]), token);
    expect(
      (await t.db.pool.query('SELECT problem FROM sync_integrity_issues')).rows[0]!.problem,
    ).toMatch(/desktop recorded 999/);
    expect((await t.app.inject({ method: 'GET', url: '/sync/v1/status' })).json()).toMatchObject({
      status: 'inconsistent',
    });
    const health = await t.app.inject({ method: 'GET', url: '/health' });
    expect(health.json().checks.sync).toMatchObject({ status: 'inconsistent' });
  });

  it('reports freshness honestly before pairing and during the initial upload', async () => {
    const t = await setup();
    expect((await t.app.inject({ method: 'GET', url: '/sync/v1/status' })).json()).toMatchObject({
      status: 'not_enrolled',
      initialSyncComplete: false,
    });
    const { token } = await t.enroll();
    await t.post('/sync/v1/batches', batch([product(1)], { snapshotThroughSeq: 3 }), token);
    expect((await t.app.inject({ method: 'GET', url: '/sync/v1/status' })).json()).toMatchObject({
      status: 'stale',
      initialSyncComplete: false,
      detail: expect.stringContaining('Initial upload'),
    });
  });
});
