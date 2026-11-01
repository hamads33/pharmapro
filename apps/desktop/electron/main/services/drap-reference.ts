import { existsSync, readFileSync } from 'node:fs';
import type { DrapMedicine } from '@pharmapro/contracts';

/**
 * DRAP's public price list (https://e.dra.gov.pk/public/price), shipped with every installer as a
 * READ-ONLY reference for data entry: search it, pick a medicine, and the product form is filled
 * in for the person to check and save. It never creates products or stock by itself. Prices are
 * DRAP's published retail prices on the crawl date and may have changed.
 */
type Row = [string, string, string, string, string, string, number, string];
interface Index {
  retrievedAt: string;
  rows: Row[];
  keys: string[];
}

export class DrapReference {
  private index: Index | null = null;
  private loaded = false;

  constructor(private readonly file: string | null) {}

  private load(): Index | null {
    if (this.loaded) return this.index;
    this.loaded = true;
    if (!this.file || !existsSync(this.file)) return null;
    const data = JSON.parse(readFileSync(this.file, 'utf8')) as {
      retrievedAt: string;
      rows: Row[];
    };
    this.index = {
      retrievedAt: data.retrievedAt,
      rows: data.rows,
      keys: data.rows.map((r) => `${r[0]} ${r[1]} ${r[2]}`.toLowerCase()),
    };
    return this.index;
  }

  /** Every word must match; names starting with the first word rank first. At most 25. */
  search(query: string): { available: boolean; retrievedAt: string | null; items: DrapMedicine[] } {
    const idx = this.load();
    if (!idx) return { available: false, retrievedAt: null, items: [] };
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits: Array<{ i: number; rank: number }> = [];
    for (let i = 0; i < idx.keys.length && hits.length < 400; i++) {
      const k = idx.keys[i]!;
      if (words.every((w) => k.includes(w)))
        hits.push({ i, rank: k.startsWith(words[0]!) ? 0 : 1 });
    }
    hits.sort((a, b) => a.rank - b.rank || idx.rows[a.i]![0].localeCompare(idx.rows[b.i]![0]));
    return {
      available: true,
      retrievedAt: idx.retrievedAt,
      items: hits.slice(0, 25).map(({ i }) => {
        const r = idx.rows[i]!;
        return {
          name: r[0],
          genericName: r[1],
          registrationNo: r[2],
          manufacturer: r[3],
          category: r[4],
          packSize: r[5],
          pricePaisa: r[6],
          effectiveFrom: r[7],
        };
      }),
    };
  }
}
