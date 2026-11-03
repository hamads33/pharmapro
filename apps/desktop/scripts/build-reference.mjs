// Compiles the built-in medicine reference bundle from the committed source dataset into
// build-resources/reference/ (packaged by electron-builder as resources/reference/).
// Skips the work when the existing bundle was built from the same source (sha256 match).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../..');
const source = join(root, 'data/reference-catalogue/2026-11-02/Pakistan_Medicine_Catalogue_Full_Data.csv.gz');
const out = join(here, '../build-resources/reference/catalogue.sqlite');

async function sourceSha() {
  const h = createHash('sha256');
  for await (const c of createReadStream(source).pipe(createGunzip())) h.update(c);
  return h.digest('hex');
}
const manifestFile = `${out}.manifest.json`;
if (existsSync(out) && existsSync(manifestFile)) {
  const m = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (m.sourceSha256 === (await sourceSha())) {
    console.info(`[reference] bundle up to date (${m.datasetVersion}, ${m.counts.medicines} medicines)`);
    process.exit(0);
  }
}
execFileSync(
  process.execPath,
  ['--experimental-strip-types', '--no-warnings', join(root, 'packages/reference-catalogue/src/cli.ts'), source, out],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);
const m = JSON.parse(readFileSync(manifestFile, 'utf8'));
console.info(`[reference] compiled ${m.counts.medicines} medicines, ${m.counts.packs} packs, ${m.counts.prices} prices (quarantined ${m.counts.quarantined})`);
