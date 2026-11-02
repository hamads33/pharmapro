import { describe, expect, it } from 'vitest';
import { ApiError, OwnerApi } from './api';
import { karachiToday, rangeOf } from './format';

/**
 * Runs against the LOCAL demo owner server (apps/api `demo:owner`): the real API, a throw-away
 * PostgreSQL database with generated records. Set OWNER_API_URL to run it.
 */
const url = process.env['OWNER_API_URL'];
const EMAIL = 'owner@demo.pharmapro.test';
const PASSWORD = 'Shifa-Demo-2026!';

describe.skipIf(!url)('owner API (local demo server)', () => {
  it('refuses a wrong password', async () => {
    const api = new OwnerApi(url!);
    await expect(api.login(EMAIL, 'wrong-password-1')).rejects.toBeInstanceOf(ApiError);
    expect(await api.me()).toBeNull();
  });

  it('signs in, reads every screen, signs out', async () => {
    const api = new OwnerApi(url!);
    const r = await api.login(EMAIL, PASSWORD);
    expect(r.kind).toBe('signed_in');
    expect((await api.me())?.account.email).toBe(EMAIL);

    const range = rangeOf('30d', karachiToday());
    const o = await api.overview(range.from, range.to);
    expect(o.sales.count).toBeGreaterThan(0);
    expect(o.netSalesPaisa).toBe(o.sales.grossPaisa - o.returns.refundedPaisa);
    expect(o.daily.length).toBeGreaterThan(0);
    expect(o.freshness.status).toBe('receiving');

    const sales = await api.sales(range.from, range.to);
    expect(sales.items.length).toBeGreaterThan(0);
    expect(sales.items[0]!.receiptNo).toBeTruthy();
    const page2 = await api.sales(range.from, range.to, 2);
    expect(page2.items[0]?.id).not.toBe(sales.items[0]!.id);

    const top = await api.topMedicines(range.from, range.to);
    expect(top.items.length).toBeGreaterThan(0);
    const all = await api.products('all');
    expect(all.items.length).toBeGreaterThan(0);
    await api.products('low');
    await api.batches('expiring');
    await api.batches('expired');
    const sync = await api.sync();
    expect(sync.freshness).toBeTruthy();

    await api.logout();
    await expect(api.overview(range.from, range.to)).rejects.toMatchObject({ status: 401 });
  });

  it('reports an unreachable server clearly', async () => {
    const api = new OwnerApi('http://127.0.0.1:9', fetch, 2000);
    await expect(api.login(EMAIL, PASSWORD)).rejects.toMatchObject({ code: 'network' });
  });
});
