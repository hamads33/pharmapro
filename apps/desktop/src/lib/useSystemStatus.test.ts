// @vitest-environment jsdom
import { act, renderHook, waitFor, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSystemStatus } from './useSystemStatus';
afterEach(() => {
  cleanup();
  localStorage.clear();
  delete window.pharmacy;
  document.body.replaceChildren();
});
it('updates scanner and printer indicators without a restart and remembers the scan on this PC', async () => {
  let printed = false;
  window.pharmacy = {
    getDeviceStatus: vi.fn(async () => ({
      ok: true,
      data: {
        scanner: { state: 'unverified' },
        printer: { state: printed ? 'ready' : 'unverified' },
      },
    })),
  };
  const view = renderHook(() => useSystemStatus());
  await waitFor(() => expect(view.result.current.devices.state).toBe('loaded'));
  const input = document.createElement('input');
  input.id = 'medicine-search';
  document.body.append(input);
  act(() => {
    for (const char of '4006381333931') {
      input.value += char;
      input.dispatchEvent(
        new InputEvent('input', { bubbles: true, data: char, inputType: 'insertText' }),
      );
    }
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(view.result.current.devices).toMatchObject({
    value: { scanner: { state: 'ready' }, printer: { state: 'unverified' } },
  });
  printed = true;
  act(() => {
    window.dispatchEvent(new Event('pos:printer-status'));
  });
  await waitFor(() =>
    expect(view.result.current.devices).toMatchObject({
      value: { scanner: { state: 'ready' }, printer: { state: 'ready' } },
    }),
  );
  view.unmount();
  const again = renderHook(() => useSystemStatus());
  await waitFor(() =>
    expect(again.result.current.devices).toMatchObject({ value: { scanner: { state: 'ready' } } }),
  );
  expect(JSON.stringify(localStorage)).not.toContain(input.value);
});
