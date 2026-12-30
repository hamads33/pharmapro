// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ReportsPage } from './ReportsPage';
import { useAuth } from '../lib/auth';
vi.mock('../lib/auth', () => ({ useAuth: vi.fn() }));
afterEach(() => {
  cleanup();
  delete window.pharmacy;
});
function mount(admin = true, returns = false) {
  vi.mocked(useAuth).mockReturnValue({ isAdmin: admin } as ReturnType<typeof useAuth>);
  const data = {
    from: '2026-12-01',
    to: '2026-12-02',
    previousRevenuePaisa: 0,
    previousSalesCount: 0,
    salesCount: returns ? 0 : 1,
    revenuePaisa: returns ? 0 : 12300,
    returnsCount: returns ? 1 : 0,
    averageBillPaisa: returns ? 0 : 12300,
    refundsPaisa: returns ? 400 : 0,
    topProducts: [],
    recent: [],
    byCashier: [],
    stock: { lowStock: 0, expiredBatches: 1, nearExpiryBatches: 0, activeProducts: 1 },
    series: [1, 2].map((day) => ({
      label: day + ' Dec',
      date: '2026-12-0' + day,
      salesCount: day === 2 && !returns ? 1 : 0,
      revenuePaisa: day === 2 && !returns ? 12300 : 0,
      refundsPaisa: day === 2 && returns ? 400 : 0,
    })),
  };
  const overview = vi.fn(async () => ({ ok: true, data }));
  const reorder = vi.fn(async () => ({ ok: true, data: { items: [], estimatedTotalPaisa: 0 } }));
  window.pharmacy = { getReportsOverview: overview, getReorderList: reorder };
  const { container } = render(<ReportsPage />);
  return { container, overview, reorder, user: userEvent.setup() };
}
it('keeps period and shares report requests when navigating with the keyboard', async () => {
  const { user, overview, reorder, container } = mount();
  await screen.findByText('Average bill');
  expect(container.querySelectorAll('[data-bar="gross"]')).toHaveLength(1);
  expect(container.querySelector('[data-bar="refund"]')).toBeNull();
  await user.click(screen.getByRole('tab', { name: 'Today' }));
  await screen.findByText('Average bill');
  await user.click(screen.getByRole('tab', { name: 'Summary' }));
  await user.keyboard('{ArrowRight}');
  expect(document.activeElement?.textContent).toBe('Product sales & reorder');
  expect(screen.getByRole('tab', { name: 'Today' }).getAttribute('aria-selected')).toBe('true');
  expect(overview).toHaveBeenCalledTimes(2);
  expect(reorder).toHaveBeenCalledTimes(1);
});
it('keeps product sales available without requesting reorder or offering restricted exports', async () => {
  const { user, reorder } = mount(false);
  await user.click(screen.getByRole('tab', { name: 'Product sales' }));
  await screen.findByText('No products sold in this period');
  await user.click(screen.getByText('Export PDF'));
  expect(screen.getAllByRole('menuitem')).toHaveLength(1);
  expect(screen.queryByTestId('reorder-list')).toBeNull();
  expect(reorder).not.toHaveBeenCalled();
});
it('renders refunds without sales and excludes zero bars', async () => {
  const { container } = mount(true, true);
  await screen.findByText('1 return');
  expect(container.querySelectorAll('[data-bar="refund"]')).toHaveLength(1);
  expect(container.querySelector('[data-bar="gross"]')).toBeNull();
  expect(screen.queryByText('No sales or returns in this period')).toBeNull();
});
it('hides old figures while loading, retains reorder and retries without losing the period or tab', async () => {
  const { user, overview } = mount();
  await screen.findByText('Average bill');
  let fail!: () => void;
  overview.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error('Offline fixture'));
      }),
  );
  await user.click(screen.getByRole('tab', { name: 'This week' }));
  await waitFor(() => expect(overview).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Average bill')).toBeNull();
  await user.click(screen.getByRole('tab', { name: 'Product sales & reorder' }));
  fail();
  await screen.findByText('Couldn’t load sales and stock');
  expect(screen.getByText('No products need reordering.')).toBeTruthy();
  await user.click(screen.getByText('Retry'));
  await screen.findByText('No products sold in this period');
  expect(screen.getByRole('tab', { name: 'This week' }).getAttribute('aria-selected')).toBe('true');
});
