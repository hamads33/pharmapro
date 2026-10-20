import { describe, expect, it } from 'vitest';
import {
  addPaisa,
  cashChange,
  formatPaisa,
  MoneyError,
  multiplyPaisa,
  paisa,
  parseRupees,
} from './money';

describe('money (integer paisa)', () => {
  it('rejects non-integer paisa', () => {
    expect(() => paisa(10.5)).toThrow(MoneyError);
    expect(() => paisa(Number.MAX_SAFE_INTEGER + 1)).toThrow(MoneyError);
  });

  it('parses rupee input exactly without floating point drift', () => {
    expect(parseRupees('0.1')).toBe(10);
    expect(parseRupees('0.29')).toBe(29);
    expect(parseRupees('1,250.5')).toBe(125050);
    expect(parseRupees('Rs 99')).toBe(9900);
    expect(parseRupees('PKR 1200.00')).toBe(120000);
    expect(parseRupees('.75')).toBe(75);
    expect(parseRupees('-5')).toBe(-500);
  });

  it('rejects ambiguous rupee input', () => {
    for (const bad of ['', '.', '1.234', 'abc', '1,23', '12..5', 'Rs']) {
      expect(parseRupees(bad)).toBeNull();
    }
  });

  it('adds what floats get wrong', () => {
    // 0.1 + 0.2 !== 0.3 in floating point; in paisa it is exact.
    expect(addPaisa(paisa(10), paisa(20))).toBe(30);
  });

  it('multiplies by integer quantities only', () => {
    expect(multiplyPaisa(paisa(4550), 3)).toBe(13650);
    expect(() => multiplyPaisa(paisa(100), 1.5)).toThrow(MoneyError);
  });

  it('computes cash change exactly or returns null when short', () => {
    expect(cashChange(paisa(123456), paisa(150000))).toBe(26544);
    expect(cashChange(paisa(1000), paisa(999))).toBeNull();
    expect(cashChange(paisa(1000), paisa(1000))).toBe(0);
  });

  it('formats deterministically with grouping and two decimals', () => {
    expect(formatPaisa(paisa(0))).toBe('Rs 0.00');
    expect(formatPaisa(paisa(5))).toBe('Rs 0.05');
    expect(formatPaisa(paisa(123456789))).toBe('Rs 1,234,567.89');
    expect(formatPaisa(paisa(-2550), { symbol: 'PKR' })).toBe('-PKR 25.50');
    expect(formatPaisa(paisa(100000), { symbol: null })).toBe('1,000.00');
  });
});
