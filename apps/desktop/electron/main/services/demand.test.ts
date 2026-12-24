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
  const demand = {
    supplierId: supplier.id,
    notes: '<script>test</script>',
    format: 'pdf' as const,
    lines: [line],
  };
  for (const lines of [
    [],
    [line, line],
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
  const html = savePdf.mock.calls[0]![0];
  expect(html).toContain('Paramol');
  expect(html).toContain('>17<');
  expect(html).not.toContain('<script>');
  for (const format of ['58', '80'] as const) {
    expect(
      (await t.ok('exportDocument', { kind: 'demand', demand: { ...demand, format } })).printed,
    ).toBe(true);
    expect(printDemand.mock.calls.at(-1)![0]).toContain(format === '58' ? '48mm' : '70mm');
  }
  for (const table of ['purchases', 'stock_movements', 'stock_balances'])
    expect(t.db.prepare('SELECT count(*) AS n FROM ' + table).get()).toMatchObject({ n: 0 });
});
