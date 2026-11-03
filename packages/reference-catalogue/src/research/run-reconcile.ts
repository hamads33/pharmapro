import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DrapRow } from './drap.ts';
import { reconcile } from './reconcile.ts';

/** node --experimental-strip-types src/research/run-reconcile.ts <passDir> <bundle.sqlite> */
const [passDir, bundle] = process.argv.slice(2);
if (!passDir || !bundle) {
  console.error('usage: run-reconcile.ts <passDir> <bundle.sqlite>');
  process.exit(2);
}
const fresh: Array<DrapRow & { source: string }> = [];
for (const f of readdirSync(join(passDir, 'pages'))
  .filter((x) => x.endsWith('.json'))
  .sort()) {
  const p = JSON.parse(readFileSync(join(passDir, 'pages', f), 'utf8')) as {
    url: string;
    sha256: string;
    retrievedAt: string;
    rows: DrapRow[];
  };
  for (const r of p.rows)
    fresh.push({ ...r, source: `${p.url}#sha256=${p.sha256.slice(0, 16)}@${p.retrievedAt}` });
}
const r = reconcile(bundle, fresh);
writeFileSync(join(passDir, 'reconciliation.json'), JSON.stringify(r, null, 1));
const summary = {
  freshRows: r.freshRows,
  duplicateFreshRows: r.duplicateFreshRows,
  unchanged: r.unchanged,
  newPriceObservations: r.newPriceObservations.length,
  newRecords: r.newRecords.length,
  ambiguous: r.ambiguous.length,
  bundlePacksNotSeenInFreshPass: r.notSeen.length,
};
writeFileSync(join(passDir, 'reconciliation-summary.json'), JSON.stringify(summary, null, 2));
console.info(JSON.stringify(summary, null, 2));
