import { it, expect, vi } from 'vitest';
import { createSupplier, makeBackend, productInput, signInAdmin } from '../test/fixtures';
it('validates packs and quantities, escapes notes and leaves inventory unchanged', async () => {
  const savePdf = vi.fn(async (_html: string) => 'demand.pdf');
  const printDemand = vi.fn(async (_html: string) => true);
  const t = makeBackend(undefined, undefined, { savePdf, printDemand });
  await signInAdmin(t);
  const p = productInput();
  await t.ok('saveProduct', p);
  const supplier = await createSupplier(t);
  const line = { productId: p.id, unitId: p.unitIds.box, quantity: 17 };
  const manual = { name: 'Gauze <sterile>', unit: 'Box & wrap', quantity: 8 };
  const demand = {
    supplierId: supplier.id,
    notes: '<script>test</script>',
    format: 'pdf' as const,
    lines: [line, manual],
  };
  for (const lines of [
    [],
    [line, line],
    [{ ...manual, name: '  ' }],
    [{ ...manual, quantity: -1 }],
    [{ ...manual, unit: 'a'.repeat(97) }],
    [{ ...line, quantity: 0 }],
    [{ ...line, quantity: 1.5 }],
    [{ ...line, unitId: supplier.id }],
  ]) {
    expect(
      (await t.call('exportDocument', { kind: 'demand', demand: { ...demand, lines } })).ok,
    ).toBe(false);
  }
  expect(savePdf).not.toHaveBeenCalled();
  await t.ok('exportDocument', { kind: 'demand', demand });
  const id = crypto.randomUUID();
  const saved = await t.ok('saveDemand', { ...demand, id, revision: 0 });
  expect(saved.revision).toBe(1);
  expect((await t.ok('listDemands', { supplierId: supplier.id, query: 'gauze' })).total).toBe(1);
  expect((await t.ok('listDemands', { supplierId: crypto.randomUUID() })).total).toBe(0);
  const updated = await t.ok('saveDemand', {
    ...demand,
    id,
    revision: 1,
    notes: 'Please deliver tomorrow',
  });
  expect(updated.revision).toBe(2);
  expect((await t.call('saveDemand', { ...demand, id, revision: 1 })).ok).toBe(false);
  expect((await t.ok('getDemand', { id })).notes).toBe('Please deliver tomorrow');
  await t.ok('exportDocument', { kind: 'demand', savedDemand: { id, revision: 2, format: '58' } });
  expect(printDemand.mock.calls[0]![0]).toContain('Please deliver tomorrow');
  const html = savePdf.mock.calls[0]![0];
  expect(html).toContain('Paramol');
  expect(html).toContain('Gauze &#60;sterile&#62;');
  expect(html).toContain('Box &#38; wrap');
  expect(t.db.prepare('SELECT count(*) AS n FROM products').get()).toMatchObject({ n: 1 });
  await t.ok('exportDocument', {
    kind: 'demand',
    demand: { ...demand, lines: [{ ...manual, unit: '' }] },
  });
  expect(savePdf.mock.calls.at(-1)![0]).toContain('Piece');
  expect(html).toContain('>17<');
  expect(html).not.toContain('<script>');
  for (const format of ['58', '80'] as const) {
    expect(
      (await t.ok('exportDocument', { kind: 'demand', demand: { ...demand, format } })).printed,
    ).toBe(true);
    expect(printDemand.mock.calls.at(-1)![0]).toContain('Gauze &#60;sterile&#62;');
    expect(printDemand.mock.calls.at(-1)![0]).toContain(format === '58' ? '48mm' : '70mm');
  }
  for (const table of ['purchases', 'stock_movements', 'stock_balances'])
    expect(t.db.prepare('SELECT count(*) AS n FROM ' + table).get()).toMatchObject({ n: 0 });
});
