// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

const json = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

describe('owner dashboard sign-in gate', () => {
  it('cloud unreachable: says so and shows no figures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    render(<App />);
    await waitFor(() => expect(screen.getByText('Cannot reach the PharmaPro cloud')).toBeTruthy());
    expect(document.body.textContent).not.toMatch(/Rs\s?\d/);
  });

  it('no session: shows the sign-in page, never a report', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(json(401, { error: 'unauthenticated', message: 'Sign in to continue.' }));
    vi.stubGlobal('fetch', fetch);
    window.location.hash = '#/sales';
    render(<App />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy());
    expect(fetch.mock.calls.every(([url]) => String(url).endsWith('/owner/v1/auth/me'))).toBe(true);
  });

  it('signs in with credentials included and the anti-forgery header', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        json(401, { error: 'invalid_credentials', message: 'E-mail or password is incorrect.' }),
      );
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    await waitFor(() => screen.getByRole('heading', { name: 'Sign in' }));
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'o@x.pk' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a long password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('incorrect'));
    const [url, init] = fetch.mock.calls.find(([u]) => String(u).endsWith('/auth/login'))!;
    expect(url).toBe('http://localhost:4000/owner/v1/auth/login');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: { 'x-requested-with': 'pharmapro-dashboard' },
    });
  });
});
