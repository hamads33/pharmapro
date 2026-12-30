// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, it, expect, vi } from 'vitest';
import { CounterSection } from './CounterSection';
vi.mock('../../components/Toast', () => ({ useToast: () => vi.fn() }));
afterEach(() => {
  cleanup();
  delete window.pharmacy;
});
function mount(section: 'numbering' | 'racks' | 'picks') {
  const data = {
    numbering: {
      prefix: 'AB',
      includeYear: false,
      digits: 4,
      nextNumber: 12,
      year: '2026',
      separator: '-',
    },
    racks: [{ name: 'A2', count: 1 }],
    pins: [],
  };
  const save = vi.fn(async () => ({ ok: true, data }));
  window.pharmacy = {
    getCounterSettings: async () => ({ ok: true, data }),
    saveCounterSettings: save,
    listProducts: async () => ({
      ok: true,
      data: { items: [{ id: 'p', brandName: 'Sample', strength: '10' }] },
    }),
  };
  render(<CounterSection section={section} />);
  return { user: userEvent.setup(), save };
}
it('previews the exact sequence and sends the original counter', async () => {
  const { user, save } = mount('numbering');
  await screen.findByText('AB-0012');
  await user.click(screen.getByRole('checkbox'));
  expect(screen.getByText('AB-2026-0012')).toBeTruthy();
  await user.click(screen.getByText('Save numbering'));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'number', expectedNext: 12, includeYear: true }),
  );
});
it('protects used locations and submits renames', async () => {
  const { user, save } = mount('racks');
  expect((await screen.findByText('Remove')).closest('button')?.disabled).toBe(true);
  await user.click(screen.getByText('Rename'));
  await user.type(screen.getByRole('textbox'), 'B');
  await user.click(screen.getByText('Save name'));
  expect(save).toHaveBeenCalledWith({ kind: 'rack', previous: 'A2', name: 'A2B' });
});
it('pins a search result', async () => {
  const { user, save } = mount('picks');
  await user.type(await screen.findByRole('textbox'), 'Sample');
  await user.click(await screen.findByText('Sample 10'));
  await user.click(screen.getByText('Save quick picks'));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ kind: 'pins', ids: ['p'] }));
});
