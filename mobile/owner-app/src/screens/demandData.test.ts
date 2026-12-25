import { describe, expect, it } from 'vitest';
import {
  demandHtml,
  demandProblem,
  matching,
  newDemand,
  readHistory,
  restockQuantity,
  revise,
  saveDemand,
  storageScope,
} from './demandData';
import type { StorageAdapter } from './demandData';
const draft = {
  ...newDemand(),
  supplier: 'Demo <Supplier>',
  notes: 'Before noon',
  lines: [{ name: 'Cotton rolls & swabs', unit: 'Bag', quantity: '002' }],
};
const store = () => {
  const data = new Map<string, string>();
  const adapter: StorageAdapter = {
    get: async (key) => data.get(key) ?? null,
    put: async (key, value) => {
      data.set(key, value);
    },
    remove: async (key) => {
      data.delete(key);
    },
  };
  return { data, adapter };
};
describe('local demands', () => {
  it('suggests the smallest quantity above the threshold and rounds packs up', () => {
    const low = { status: 'low' as const, sellableBase: 50, lowStockThresholdBase: 100 };
    expect(restockQuantity(low)).toBe('51');
    expect(restockQuantity(low, 10)).toBe('6');
    expect(restockQuantity({ ...low, sellableBase: 100 }, 100)).toBe('1');
    expect(restockQuantity({ ...low, sellableBase: 0, status: 'out' }, 20)).toBe('6');
    expect(restockQuantity({ ...low, status: 'disabled' })).toBe('');
    expect(restockQuantity({ ...low, lowStockThresholdBase: null })).toBe('');
    expect(restockQuantity({ ...low, lowStockThresholdBase: 9000000 })).toBe('');
    expect(restockQuantity(low, 0)).toBe('');
  });
  it('rejects incomplete, fractional or negative quantities and blank supplier names', () => {
    for (const quantity of ['', '0', '-4', '2.2', '1000000'])
      expect(demandProblem({ ...draft, lines: [{ ...draft.lines[0]!, quantity }] })).toBeTruthy();
    expect(demandProblem({ ...draft, supplier: ' ' })).toBeTruthy();
    expect(demandProblem({ ...draft, lines: [] })).toBeTruthy();
  });
  it('generates escaped snapshots and Pakistan dates for printable widths', () => {
    const d = revise([], draft, new Date('2026-12-21T22:00:00Z'))[0]!;
    for (const [paper, expected] of [
      ['58', '48mm'],
      ['80', '70mm'],
      ['A4', '<table>'],
    ] as const) {
      const html = demandHtml(d, paper);
      expect(html).toContain('Cotton rolls &#38; swabs');
      expect(html).not.toContain('<Supplier>');
      expect(html).toContain('2026-12-22');
      expect(html).toContain(expected);
    }
  });
  it('stores large Unicode snapshots, filters by supplier and keeps accounts separate', async () => {
    const { adapter, data } = store();
    const key = storageScope('https://a', 'one');
    const [d] = await saveDemand(adapter, key, {
      ...draft,
      notes: '💊'.repeat(200),
      lines: Array(25).fill(draft.lines[0]),
    });
    expect(data.size).toBeGreaterThan(2);
    expect((await readHistory(adapter, key))[0]).toEqual(d);
    expect(await readHistory(adapter, storageScope('https://a', 'two'))).toEqual([]);
    expect(await readHistory(adapter, storageScope('https://b', 'one'))).toEqual([]);
    const history = await saveDemand(adapter, key, { ...draft, supplier: 'Other' });
    expect(matching(history, draft.supplier, 'cotton')).toHaveLength(1);
    expect(matching(history, '', 'before noon')).toHaveLength(1);
    const updated = await saveDemand(adapter, key, { ...d!, notes: 'Updated' });
    expect(updated[0]?.version).toBe(2);
    expect(updated).toHaveLength(2);
    await expect(saveDemand(adapter, key, d!)).rejects.toThrow('changed');
  });
  it('refuses to overwrite damaged indices and duplicate demand IDs', async () => {
    const { adapter, data } = store();
    const record = revise([], draft)[0];
    data.set('demo.saved.0', JSON.stringify([record, record]));
    for (const head of ['', 'saved:1:extra', 'saved:1']) {
      data.set('demo', head);
      await expect(saveDemand(adapter, 'demo', draft)).rejects.toThrow();
      expect(data.get('demo')).toBe(head);
    }
  });
  it('retains the previous complete revision if a save fails', async () => {
    const { adapter } = store();
    const [d] = await saveDemand(adapter, 'demo', draft);
    const broken = {
      ...adapter,
      put: async (k: string, v: string) => {
        if (k === 'demo') throw Error('Disk full');
        await adapter.put(k, v);
      },
    };
    await expect(saveDemand(broken, 'demo', { ...d!, notes: 'Edit' })).rejects.toThrow('Disk full');
    expect(await readHistory(adapter, 'demo')).toEqual([d]);
  });
});
