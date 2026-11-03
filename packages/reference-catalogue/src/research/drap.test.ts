import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDrapDate, parseDrapPage, rupeesToPaisa } from './drap.ts';

const FIXTURE = readFileSync(join(__dirname, '__fixtures__/drap-page-566.html'), 'utf8');

describe('DRAP price index parser', () => {
  it('transcribes a real page (cached fixture): registration keeps zeros, money in paisa', () => {
    const { rows, maxPage } = parseDrapPage(FIXTURE);
    expect(rows.length).toBe(20);
    expect(maxPage).toBeGreaterThan(1000);
    const mik = rows.find((r) => r.productName === 'Mikaton 100mg Injection')!;
    expect(mik).toMatchObject({
      registrationNumber: '081864',
      manufacturer: 'MTI MEDICAL (PVT.) LTD',
      licence: 'DML: 000801',
      category: 'Essential Drugs',
      packSize: "2ml*1's vial",
      pricePaisa: 7444,
      effectiveDate: '2026-10-06',
    });
  });
  it('dates and money are strict; anything else is null, never zero', () => {
    expect(parseDrapDate('06 Oct, 2026')).toBe('2026-10-06');
    expect(parseDrapDate('soon')).toBeNull();
    expect(rupeesToPaisa('1,234.5')).toBe(123450);
    expect(rupeesToPaisa('N/A')).toBeNull();
  });
});
