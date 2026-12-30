import { parseScan } from '@pharmapro/domain';

// Keyboard wedges have no connection signal. Count rapid single-character insertions
// through Enter, keeping only timing and length, never a second copy of a barcode.
export function observeScanner(onScan: () => void): () => void {
  let field = '';
  let count = 0;
  let last = 0;
  const reset = () => {
    field = '';
    count = 0;
  };
  const handle = (e: Event) => {
    const input = e.target;
    if (
      !(input instanceof HTMLInputElement) ||
      (input.id !== 'medicine-search' && input.id !== 'scanner-test') ||
      input.type === 'password'
    ) {
      reset();
      return;
    }
    if (field !== input.id || e.timeStamp - last > 60) reset();
    if (e instanceof InputEvent) {
      if (e.inputType !== 'insertText' || e.isComposing || e.data?.length !== 1) {
        reset();
        return;
      }
      count++;
      field = input.id;
      last = e.timeStamp;
    } else if (e instanceof KeyboardEvent && e.key === 'Enter') {
      // Checkout can forward the first key from outside the search field.
      const complete =
        count >= 7 && count >= input.value.length - (input.id === 'medicine-search' ? 1 : 0);
      reset();
      if (!complete || e.isComposing || e.repeat) return;
      const scan = parseScan(input.value);
      if (scan.kind === 'gs1' || (scan.kind === 'linear' && scan.gtin14)) onScan();
    }
  };
  document.addEventListener('input', handle, true);
  document.addEventListener('keydown', handle, true);
  document.addEventListener('focusout', reset, true);
  return () => {
    document.removeEventListener('input', handle, true);
    document.removeEventListener('keydown', handle, true);
    document.removeEventListener('focusout', reset, true);
  };
}
