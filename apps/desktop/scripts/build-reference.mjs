// Compiles the built-in medicine reference bundle from the committed source dataset into
// build-resources/reference/ (packaged by electron-builder as resources/reference/).
// Reuse a cached bundle only when the source, version and bundle hashes agree.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../..');
const datasetVersion = '2026-11-03';
const input = join(root, 'data/reference-catalogue', datasetVersion);
const source = join(input, 'Pakistan_Medicine_Catalogue_Full_Data.csv.gz');
const expected = JSON.parse(readFileSync(join(input, 'validation.json'), 'utf8'));
const out = join(here, '../build-resources/reference/catalogue.sqlite');

async function sha256(stream) {
  const h = createHash('sha256');
  for await (const c of stream) h.update(c);
  return h.digest('hex');
}
function validate(manifest) {
  if (manifest.datasetVersion !== datasetVersion || manifest.sourceSha256 !== expected.sourceSha256)
    throw new Error('Reference catalogue source or version mismatch');
  for (const entity of ['medicines', 'packs', 'prices']) {
    if (manifest.counts[entity] !== expected.counts[entity])
      throw new Error(`Reference catalogue count mismatch for ${entity}`);
  }
  if (manifest.counts.quarantined !== 0 || manifest.counts.rows !== manifest.counts.prices)
    throw new Error('Reference catalogue contains quarantined or repeated price rows');
}
if ((await sha256(createReadStream(source).pipe(createGunzip()))) !== expected.sourceSha256)
  throw new Error('Reference catalogue source checksum mismatch');
const manifestFile = `${out}.manifest.json`;
if (existsSync(out) && existsSync(manifestFile)) {
  const m = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (
    m.datasetVersion === datasetVersion &&
    m.sourceSha256 === expected.sourceSha256 &&
    m.bundleSha256 === (await sha256(createReadStream(out)))
  ) {
    validate(m);
    console.info(`[reference] bundle up to date (${m.datasetVersion}, ${m.counts.medicines} medicines)`);
    process.exit(0);
  }
}
execFileSync(
  process.execPath,
  [
    '--experimental-strip-types',
    '--no-warnings',
    join(root, 'packages/reference-catalogue/src/cli.ts'),
    source,
    out,
    datasetVersion,
  ],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);
const m = JSON.parse(readFileSync(manifestFile, 'utf8'));
validate(m);
console.info(`[reference] compiled ${m.counts.medicines} medicines, ${m.counts.packs} packs, ${m.counts.prices} prices (quarantined ${m.counts.quarantined})`);
