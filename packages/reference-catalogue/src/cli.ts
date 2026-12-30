import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { compileCatalogue } from './compile.ts';

/** A merged release has a version independent of the research date on its first row. */
const [input, output, datasetVersion] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: compile <input.csv|input.csv.gz> <output.sqlite> [dataset-version]');
  process.exit(2);
}
mkdirSync(dirname(output), { recursive: true });
const started = Date.now();
const r = await compileCatalogue(input, output, { datasetVersion });
const manifest = {
  datasetVersion: r.datasetVersion,
  schemaVersion: 1,
  sourceSha256: r.sourceSha256,
  bundleSha256: r.bundleSha256,
  counts: r.counts,
};
writeFileSync(`${output}.manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
console.info(
  JSON.stringify(
    { ...manifest, ms: Date.now() - started, quarantinedSample: r.quarantined.slice(0, 10) },
    null,
    2,
  ),
);
