import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { brandKey, checkAgainst, parseMakerPage } from './highnoon.ts';
import type { FieldCheck, MakerPage } from './highnoon.ts';

/**
 * node --experimental-strip-types src/research/run-highnoon.ts <outDir> <bundle.sqlite>
 * Resumable: each product page is checkpointed (pages/<slug>.json with sha256). 2 s between
 * requests, 30 s timeout, 2 MB cap; 401/403/429 stop the run.
 */
const [outDir, bundle] = process.argv.slice(2);
if (!outDir || !bundle) {
  console.error('usage: run-highnoon.ts <outDir> <bundle.sqlite>');
  process.exit(2);
}
const UA = 'PharmaPro-reference-research/1.0 (vendor catalogue maintenance; low rate)';
mkdirSync(join(outDir, 'pages'), { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = async (url: string) => {
  const r = await fetch(url, {
    headers: { 'user-agent': UA },
    signal: AbortSignal.timeout(30_000),
  });
  if ([401, 403, 429].includes(r.status)) throw new Error(`STOP ${r.status} ${url}`);
  const t = await r.text();
  return { status: r.status, text: t.length > 2_000_000 ? '' : t };
};
const sitemap = (await get('https://highnoon-labs.com/hi_products-sitemap.xml')).text;
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map((m) => m[1]!)
  .filter((u) => /\/hi_products\/[^/]+\/?$/.test(u));
const pages: MakerPage[] = [];
const blocked: string[] = [];
for (const url of urls) {
  const slug = url.replace(/\/$/, '').split('/').pop()!;
  const file = join(outDir, 'pages', `${slug}.json`);
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { page: MakerPage | null };
    if (saved.page) pages.push(saved.page);
    continue;
  }
  try {
    const { status, text } = await get(url);
    const page = status === 200 ? parseMakerPage(url, text) : null;
    writeFileSync(
      file,
      JSON.stringify({
        url,
        status,
        retrievedAt: new Date().toISOString(),
        sha256: createHash('sha256').update(text).digest('hex'),
        page,
      }),
    );
    if (page) pages.push(page);
  } catch (e) {
    blocked.push(`${url}: ${(e as Error).message}`);
    if ((e as Error).message.startsWith('STOP')) break;
  }
  await sleep(2000);
}

const db = new DatabaseSync(bundle, { readOnly: true });
const meds = db
  .prepare(
    "SELECT id, product_name, strength FROM medicines WHERE lower(manufacturer) LIKE '%highnoon%' OR lower(marketing_company) LIKE '%highnoon%'",
  )
  .all() as Array<{ id: string; product_name: string | null; strength: string | null }>;
const packsOf = db.prepare('SELECT id, total_units FROM packs WHERE medicine_id = ?');
const byBrand = new Map<string, MakerPage[]>();
for (const p of pages) {
  const k = brandKey(p.title || p.url.split('/').slice(-2)[0]!.replace(/-/g, ' '));
  byBrand.set(k, [...(byBrand.get(k) ?? []), p]);
}
const checks: FieldCheck[] = [];
let matchedMeds = 0;
let ambiguous = 0;
for (const m of meds) {
  const hits = byBrand.get(brandKey(m.product_name ?? '')) ?? [];
  if (hits.length !== 1) {
    if (hits.length > 1) ambiguous++;
    continue;
  }
  matchedMeds++;
  const packs = (packsOf.all(m.id) as Array<{ id: string; total_units: string | null }>).map(
    (p) => ({ id: p.id, totalUnits: p.total_units }),
  );
  checks.push(...checkAgainst(hits[0]!, { id: m.id, strength: m.strength, packs }));
}
db.close();
writeFileSync(join(outDir, 'checks.jsonl'), checks.map((c) => JSON.stringify(c)).join('\n') + '\n');
const count = (f: string, s: string) =>
  checks.filter((c) => c.field === f && c.status === s).length;
const summary = {
  retrievedAt: new Date().toISOString(),
  productUrls: urls.length,
  pagesParsed: pages.length,
  blocked,
  highnoonMedicinesInBundle: meds.length,
  medicinesMatchedToOnePage: matchedMeds,
  ambiguousBrandMatches: ambiguous,
  uniqueMedicinesChecked: new Set(checks.map((c) => c.medicineId)).size,
  strengthToken: {
    corroborated: count('strength_token', 'corroborated'),
    conflict: count('strength_token', 'conflict'),
  },
  packTotalUnits: {
    corroborated: count('pack_total_units', 'corroborated'),
    unresolved: count('pack_total_units', 'unresolved'),
  },
};
writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
console.info(JSON.stringify(summary, null, 2));
