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

    const dates = { from: range.from, to: range.to };
    const detail = await api.read<{ receiptNo: string; lines: unknown[] }>(
      'sales/' + sales.items[0]!.id,
    );
    expect(detail.receiptNo).toBe(sales.items[0]!.receiptNo);
    expect(detail.lines.length).toBeGreaterThan(0);
    const product = await api.read<{ product: { productId: string } }>(
      'inventory/products/' + all.items[0]!.productId,
    );
    expect(product.product.productId).toBe(all.items[0]!.productId);
    for (const route of ['returns', 'inventory/movements', 'purchases']) {
      const list = await api.read<{ items: { id: string }[] }>(route, dates);
      expect(Array.isArray(list.items)).toBe(true);
      if (route !== 'inventory/movements' && list.items[0]) {
        const item = await api.read<{ id: string; lines: unknown[] }>(
          route + '/' + list.items[0].id,
        );
        expect(item.id).toBe(list.items[0].id);
        expect(item.lines.length).toBeGreaterThan(0);
      }
    }
    for (const route of ['suppliers', 'quarantine']) {
      expect(Array.isArray((await api.read<{ items: unknown[] }>(route)).items)).toBe(true);
    }
    for (const granularity of ['day', 'week', 'month']) {
      const report = await api.read<{ points: { netPaisa: number }[] }>('reports/series', {
        ...dates,
        granularity,
      });
      expect(report.points.reduce((a, b) => a + b.netPaisa, 0)).toBe(o.netSalesPaisa);
    }
    const me = await api.me();
    if (me?.features.cashierReports) {
      const cashiers = await api.read<{ items: { grossPaisa: number }[] }>(
        'reports/cashiers',
        dates,
      );
      expect(cashiers.items.reduce((a, b) => a + b.grossPaisa, 0)).toBe(o.sales.grossPaisa);
    }
    await api.logout();
    await expect(api.overview(range.from, range.to)).rejects.toMatchObject({ status: 401 });
  });

  it('reports an unreachable server clearly', async () => {
    const api = new OwnerApi('http://127.0.0.1:9', fetch, 2000);
    await expect(api.login(EMAIL, PASSWORD)).rejects.toMatchObject({ code: 'network' });
  });
});
