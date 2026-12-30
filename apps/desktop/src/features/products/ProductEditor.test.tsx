// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ProductEditor } from './ProductEditor';

afterEach(() => {
  cleanup();
  delete window.pharmacy;
});

async function pickPack(totalUnits: string | null) {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  const medicine = { medicineId: 'medicine', productName: 'Sample Brand', packCount: 1 };
  window.pharmacy = {
    searchReference: async () => ({
      ok: true,
      data: { status: { state: 'ready' }, items: [medicine] },
    }),
    getReferenceMedicine: async () => ({
      ok: true,
      data: {
        medicine: { product_name: medicine.productName },
        packs: [{ id: 'p1', unit_kind: 'tablet', total_units: totalUnits }],
        prices: [
          {
            pack_id: 'p1',
            price_type: 'drap_published_retail',
            effective_date: '2025-01-01',
            price_basis: 'listed_pack',
            basis_quantity: '1',
            currency: 'PKR',
            amount_paisa: 123456,
          },
        ],
        links: [],
        reviewIssues: [],
        sources: [],
      },
    }),
  };
  const user = userEvent.setup();
  render(
    <ProductEditor open product={null} readOnly={false} onSaved={vi.fn()} onClose={vi.fn()} />,
  );
  await user.type(screen.getByLabelText(/Brand, generic, company/), 'Sample');
  await user.click(await screen.findByText('Sample Brand'));
  await user.click(await screen.findByRole('button', { name: 'Use this pack' }));
  return user;
}

it('offers the exact listed price without filling it until forward Tab, then permits edits', async () => {
  const user = await pickPack('10');
  const base = screen.getByLabelText<HTMLInputElement>('Price per Tablet');
  const pack = screen.getByLabelText<HTMLInputElement>('Price per Pack');
  expect(pack.value).toBe('');
  expect(pack.placeholder).toBe('1234.56');
  await user.click(base);
  await user.tab();
  expect(base.value).toBe('');
  await user.click(pack);
  await user.tab({ shift: true });
  expect(pack.value).toBe('');
  await user.click(pack);
  await user.tab();
  expect(pack.value).toBe('1234.56');
  expect(document.activeElement).toBe(screen.getByLabelText('Pack is sold'));
  await user.clear(pack);
  await user.type(pack, '999.99');
  await user.tab();
  expect(pack.value).toBe('999.99');
});

it('withdraws the suggestion after a pack size edit', async () => {
  const user = await pickPack('10');
  const count = screen.getByLabelText(/Pack contains how many/);
  await user.clear(count);
  await user.type(count, '20');
  const pack = screen.getByLabelText<HTMLInputElement>('Price per Pack');
  await user.click(pack);
  await user.tab();
  expect(pack.value).toBe('');
});

it('does not treat a pack of unknown size as one tablet', async () => {
  const user = await pickPack(null);
  expect(screen.queryByLabelText('Price per Tablet')).toBeNull();
  const base = screen.getByLabelText<HTMLInputElement>('Price per Listed pack');
  expect(base.value).toBe('');
  await user.click(base);
  await user.tab();
  expect(base.value).toBe('1234.56');
  const label = screen.getByLabelText('Base unit name');
  await user.clear(base);
  await user.clear(label);
  await user.type(label, 'Tablet');
  await user.click(base);
  await user.tab();
  expect(base.value).toBe('');
});
