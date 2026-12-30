// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { observeScanner } from './scannerActivity';

let stop: () => void;
afterEach(() => {
  stop();
  document.body.replaceChildren();
});
function enter(id: string, text: string, gap = 8, type = 'text', paste = false) {
  const input = document.createElement('input');
  input.type = type;
  input.id = id;
  document.body.append(input);
  let time = 100;
  function dispatch(event: Event) {
    Object.defineProperty(event, 'timeStamp', { value: time });
    input.dispatchEvent(event);
    time += gap;
  }
  for (const data of paste ? [text] : text) {
    input.value += data;
    dispatch(
      new InputEvent('input', { data, inputType: paste ? 'insertFromPaste' : 'insertText' }),
    );
  }
  dispatch(new KeyboardEvent('keydown', { key: 'Enter' }));
}

it('detects valid rapid scanner input at checkout and in scanner settings and supports cleanup', () => {
  const seen = vi.fn();
  stop = observeScanner(seen);
  enter('medicine-search', '4006381333931');
  enter('scanner-test', '96385074');
  enter('medicine-search', '(01)04006381333931(17)270131');
  expect(seen).toHaveBeenCalledTimes(3);
  stop();
  enter('medicine-search', '4006381333931');
  expect(seen).toHaveBeenCalledTimes(3);
});
it('ignores slow typing, paste, other fields, passwords, bad checksums and product names', () => {
  const seen = vi.fn();
  stop = observeScanner(seen);
  enter('medicine-search', '4006381333931', 120);
  enter('scanner-test', '4006381333931', 5, 'text', true);
  enter('unrelated', '4006381333931');
  enter('scanner-test', '4006381333931', 5, 'password');
  enter('medicine-search', '4006381333932');
  enter('medicine-search', 'Vitamin C');
  expect(seen).not.toHaveBeenCalled();
});
