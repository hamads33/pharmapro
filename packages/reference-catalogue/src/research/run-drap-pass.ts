import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseDrapPage } from './drap.ts';

/**
 * Resumable fresh pass over DRAP's public price index (maintainer tool; never runs on customer
 * computers). Usage:
 *   node --experimental-strip-types src/research/run-drap-pass.ts <outDir> [cacheDir] [maxPages]
 * - Each page is checkpointed as pages/NNNN.json (rows + sha256 + retrieval time + HTTP status);
 *   existing checkpoints are skipped, so an interrupted run resumes without duplicates.
 * - Raw HTML is cached gzipped in cacheDir (immutable evidence; locator = page + sha256).
 * - Bounded: 45 s timeout, 4 MB max response, 2 requests in flight, ≥ 1.2 s between requests,
 *   3 retries with backoff for timeouts/5xx only. 401/403/429 STOP the run (no bypassing).
 */
const [outArg, cacheDir = join(process.argv[2] ?? '.', 'cache'), maxArg] = process.argv.slice(2);
const outDir = outArg ?? '';
if (!outArg) {
  console.error('usage: run-drap-pass.ts <outDir> [cacheDir] [maxPages]');
  process.exit(2);
}
const BASE = 'https://e.dra.gov.pk/public/price';
const UA = 'PharmaPro-reference-research/1.0 (vendor catalogue maintenance; low rate)';
const pagesDir = join(outDir, 'pages');
mkdirSync(pagesDir, { recursive: true });
mkdirSync(cacheDir, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stopped: string | null = null;
let lastRequest = 0;

async function fetchPage(page: number): Promise<{ status: number; html: string | null }> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const wait = lastRequest + 1200 - Date.now();
    lastRequest = Date.now() + Math.max(0, wait);
    if (wait > 0) await sleep(wait);
    try {
      const r = await fetch(`${BASE}?page=${page}`, {
        headers: { 'user-agent': UA },
        signal: AbortSignal.timeout(45_000),
        redirect: 'follow',
      });
      if ([401, 403, 429].includes(r.status)) {
        stopped = `HTTP ${r.status} on page ${page}`;
        return { status: r.status, html: null };
      }
      if (r.status >= 500) throw new Error(`HTTP ${r.status}`);
      const len = Number(r.headers.get('content-length') ?? 0);
      if (len > 4_000_000) return { status: 413, html: null };
      const html = await r.text();
      if (html.length > 4_000_000) return { status: 413, html: null };
      return { status: r.status, html };
    } catch (e) {
      if (attempt === 4) return { status: 0, html: `ERROR ${(e as Error).message}` };
      await sleep(2000 * 2 ** attempt);
    }
  }
  return { status: 0, html: null };
}

const done = new Set(
  readdirSync(pagesDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => Number(f.slice(0, 4))),
);
async function one(page: number): Promise<number | null> {
  if (done.has(page) || stopped) return null;
  const retrievedAt = new Date().toISOString();
  const { status, html } = await fetchPage(page);
  if (stopped) return null;
  if (!html || status !== 200 || html.startsWith('ERROR')) {
    writeFileSync(
      join(outDir, 'pending.jsonl'),
      `${JSON.stringify({ page, status, retrievedAt, error: html?.slice(0, 200) ?? null })}\n`,
      { flag: 'a' },
    );
    return null;
  }
  const sha256 = createHash('sha256').update(html).digest('hex');
  writeFileSync(
    join(cacheDir, `drap-${String(page).padStart(4, '0')}-${sha256.slice(0, 16)}.html.gz`),
    gzipSync(html),
  );
  const { rows, maxPage } = parseDrapPage(html);
  const file = join(pagesDir, `${String(page).padStart(4, '0')}.json`);
  writeFileSync(
    `${file}.tmp`,
    JSON.stringify({
      page,
      url: `${BASE}?page=${page}`,
      retrievedAt,
      status,
      sha256,
      rowCount: rows.length,
      rows,
    }),
  );
  renameSync(`${file}.tmp`, file);
  return maxPage;
}

const first = done.has(1) ? JSON.parse(readFileSync(join(pagesDir, '0001.json'), 'utf8')) : null;
let maxPage = Number(maxArg) || null;
if (!maxPage) {
  if (!first) {
    const m = await one(1);
    if (stopped) throw new Error(`Stopped: ${stopped}`);
    maxPage = m;
  } else {
    maxPage = parseDrapPage(
      readFileSync(
        join(
          cacheDir,
          readdirSync(cacheDir).find((f) => f.startsWith('drap-0001-'))!,
        ),
        'utf8',
      ),
    ).maxPage;
  }
}
if (!maxPage) throw new Error('Could not discover the number of pages.');
writeFileSync(
  join(outDir, 'run.json'),
  JSON.stringify({ source: BASE, maxPage, startedAt: new Date().toISOString() }),
);
const queue = Array.from({ length: maxPage }, (_, i) => i + 1).filter((p) => !done.has(p));
let n = 0;
await Promise.all(
  [0, 1].map(async () => {
    while (queue.length && !stopped) {
      const p = queue.shift()!;
      await one(p);
      if (++n % 50 === 0) console.info(`[drap] ${n}/${maxPage - done.size} pages this run`);
    }
  }),
);
const got = readdirSync(pagesDir).filter((f) => f.endsWith('.json')).length;
const summary = {
  maxPage,
  checkpointed: got,
  remaining: maxPage - got,
  stopped,
  finishedAt: new Date().toISOString(),
};
writeFileSync(join(outDir, 'status.json'), JSON.stringify(summary, null, 2));
console.info(JSON.stringify(summary));
if (existsSync(join(outDir, 'pending.jsonl')))
  console.info('Some pages are pending; re-run the same command to retry them.');
