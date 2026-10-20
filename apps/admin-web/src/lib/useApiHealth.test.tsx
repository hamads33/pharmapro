// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const health = (database: unknown) => ({
  service: 'pharmapro-api',
  version: '0.1.0',
  status: 'degraded',
  time: new Date().toISOString(),
  uptimeSeconds: 3,
  checks: { database, sync: { status: 'not_implemented', detail: 'M3' } },
});

describe('owner dashboard connection states', () => {
  it('shows unreachable API honestly and no figures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    render(<App />);
    await waitFor(() =>
      expect(screen.getAllByText('Cloud API unreachable').length).toBeGreaterThan(0),
    );
    expect(screen.getByText('Cannot reach the PharmaPro cloud API')).toBeTruthy();
    expect(screen.getByLabelText('Sales today: no data')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Rs\s?\d/);
  });

  it('reads a 503 health body and reports the unconfigured database', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: async () => health({ status: 'not_configured', detail: 'DATABASE_URL is not set' }),
      }),
    );
    render(<App />);
    await waitFor(() => expect(screen.getByText('Cloud database not set up')).toBeTruthy());
    expect(screen.getByText(/Last sync from checkout desktop/)).toBeTruthy();
    expect(screen.getByText('never')).toBeTruthy();
  });

  it('rejects responses that are not a PharmaPro health report', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ ok: true }) }));
    render(<App />);
    await waitFor(() => expect(screen.getByText('Unexpected API response')).toBeTruthy());
  });
});
