/**
 * PKR money is stored and calculated as integer paisa (1 rupee = 100 paisa).
 * Floating-point values are never used for money (PRD §3.4 money rule, invariant 8).
 */
export type Paisa = number & { readonly __brand: 'Paisa' };

export class MoneyError extends Error {
  override name = 'MoneyError';
}

export function paisa(value: number): Paisa {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`Money must be a safe integer number of paisa, got ${value}`);
  }
  return value as Paisa;
}

export const ZERO_PAISA = paisa(0);

const RUPEE_INPUT = /^\s*(-)?(?:Rs\.?|PKR)?\s*(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{0,2}))?\s*$/i;

/**
 * Parses cashier/admin input such as "1,250.5", "Rs 99", "PKR 1200.00" into paisa,
 * using string arithmetic only. Returns null for anything ambiguous (e.g. 3 decimals).
 */
export function parseRupees(input: string): Paisa | null {
  const match = RUPEE_INPUT.exec(input);
  if (!match) return null;
  const [, sign, wholeRaw, fraction] = match;
  if (wholeRaw === undefined && (fraction === undefined || fraction === '')) return null;
  const whole = Number((wholeRaw ?? '0').replace(/,/g, ''));
  const frac = Number((fraction ?? '').padEnd(2, '0'));
  const value = whole * 100 + frac;
  if (!Number.isSafeInteger(value)) return null;
  return paisa(sign ? -value : value);
}

export function addPaisa(...values: Paisa[]): Paisa {
  return paisa(values.reduce<number>((sum, v) => sum + v, 0));
}

export function subtractPaisa(a: Paisa, b: Paisa): Paisa {
  return paisa(a - b);
}

/** Line total = unit price x integer quantity. */
export function multiplyPaisa(unitPrice: Paisa, quantity: number): Paisa {
  if (!Number.isSafeInteger(quantity)) {
    throw new MoneyError(`Quantity must be an integer, got ${quantity}`);
  }
  return paisa(unitPrice * quantity);
}

/** Change to return for a cash tender; null when tender does not cover the total. */
export function cashChange(total: Paisa, tendered: Paisa): Paisa | null {
  return tendered >= total ? paisa(tendered - total) : null;
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Deterministic display, independent of OS locale: "Rs 1,234.50".
 * Always two decimals so cashier-facing columns line up (UX-13).
 */
export function formatPaisa(value: Paisa, options: { symbol?: 'Rs' | 'PKR' | null } = {}): string {
  const symbol = options.symbol === undefined ? 'Rs' : options.symbol;
  const negative = value < 0;
  const abs = Math.abs(value);
  const rupees = Math.trunc(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  const amount = `${groupThousands(String(rupees))}.${fraction}`;
  const prefix = symbol ? `${symbol} ` : '';
  return negative ? `-${prefix}${amount}` : `${prefix}${amount}`;
}
