import {
  copyFileSync,
  createReadStream,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGunzip } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileCatalogue, readCsv } from '@pharmapro/reference-catalogue/build';
import { makeBackend, productInput, signInAdmin } from '../../test/fixtures';
import { ReferenceService } from './reference-service';

/**
 * Built-in reference catalogue against a fixture bundle compiled from REAL rows of the supplied
 * dataset (Artecxin 062802, a liquid with mL content, Panadol), through the real compiler.
 */
const SOURCE = join(
  __dirname,
  '../../../../../../data/reference-catalogue/2026-11-03/Pakistan_Medicine_Catalogue_Full_Data.csv.gz',
);
let dir = '';
let bundle = '';
const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ref-svc-'));
  const keep: string[][] = [];
  let header: string[] = [];
  const want = (f: string[]) =>
    f[4] === '062802' || /^Panadol Tablets$/.test(f[5] ?? '') || f[31] === 'mL';
  for await (const r of readCsv(createReadStream(SOURCE).pipe(createGunzip()))) {
    if (r.n === 1) header = r.fields;
    else if (r.fields[4] === '056993' || (keep.length < 40 && want(r.fields))) keep.push(r.fields);
  }
  const csv = [header, ...keep].map((f) => f.map(csvCell).join(',')).join('\n');
  writeFileSync(join(dir, 'fixture.csv'), `\ufeff${csv}\n`);
  bundle = join(dir, 'bundle', 'catalogue.sqlite');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(dir, 'bundle'));
  const r = await compileCatalogue(join(dir, 'fixture.csv'), bundle, {
    datasetVersion: '2026-11-03',
  });
  writeFileSync(
    `${bundle}.manifest.json`,
    JSON.stringify({
      datasetVersion: r.datasetVersion,
      schemaVersion: 1,
      sourceSha256: r.sourceSha256,
      bundleSha256: r.bundleSha256,
      counts: r.counts,
    }),
  );
}, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const svcFor = (userDir: string, b: string | null = bundle) =>
  new ReferenceService({ bundled: b, dir: userDir, db: () => null });

describe('built-in reference catalogue', () => {
  it('activates on a fresh profile without any manual import, then is idempotent', async () => {
    const userDir = mkdtempSync(join(tmpdir(), 'ref-user-'));
    const s = svcFor(userDir);
    await s.start();
    expect(s.status()).toMatchObject({ state: 'ready', datasetVersion: '2026-11-03' });
    const r = s.search({ query: '062802', form: null, offset: 0 });
    expect(r.items[0]).toMatchObject({ registrationNumber: '062802', linked: false });
    const active1 = readFileSync(join(userDir, 'active.json'), 'utf8');
    s.close();
    const again = svcFor(userDir);
    await again.start();
    expect(readFileSync(join(userDir, 'active.json'), 'utf8')).toBe(active1);
    again.close();
    rmSync(userDir, { recursive: true, force: true });
  });

  it('a corrupt new bundle never replaces the working catalogue', async () => {
    const userDir = mkdtempSync(join(tmpdir(), 'ref-user-'));
    const good = svcFor(userDir);
    await good.start();
    good.close();
    const badDir = mkdtempSync(join(tmpdir(), 'ref-bad-'));
    const bad = join(badDir, 'catalogue.sqlite');
    copyFileSync(bundle, bad);
    const bytes = readFileSync(bad);
    bytes[bytes.length - 100] = bytes[bytes.length - 100]! ^ 0xff;
    writeFileSync(bad, bytes);
    const m = JSON.parse(readFileSync(`${bundle}.manifest.json`, 'utf8'));
    writeFileSync(`${bad}.manifest.json`, JSON.stringify({ ...m, bundleSha256: 'f'.repeat(64) }));
    const s = svcFor(userDir, bad);
    await s.start();
    expect(s.status().state).toBe('ready');
    expect(s.status().message).toMatch(/integrity/);
    expect(s.search({ query: 'panadol', form: null, offset: 0 }).total).toBeGreaterThan(0);
    s.close();
    // A fresh profile with only a corrupt bundle reports "unavailable" (checkout unaffected).
    const fresh = svcFor(mkdtempSync(join(tmpdir(), 'ref-user-')), bad);
    await fresh.start();
    expect(fresh.status().state).toBe('unavailable');
    rmSync(badDir, { recursive: true, force: true });
    rmSync(userDir, { recursive: true, force: true });
  });

  it('keeps liquid strength and container volume separate; never invents strips', async () => {
    const userDir = mkdtempSync(join(tmpdir(), 'ref-user-'));
    const s = svcFor(userDir);
    await s.start();
    const hit = s.search({ query: '062802', form: null, offset: 0 }).items[0]!;
    const d = s.medicine(hit.medicineId);
    // The reviewed Artecxin finding is preserved and the 120 mg formula is kept.
    expect(String(d.medicine['composition_raw'])).toMatch(/120/);
    const findings = d.packs.flatMap((p) => (p['reviewed_findings'] as unknown[] | null) ?? []);
    expect(JSON.stringify(findings)).toMatch(/retailer/);
    // No row has a pack description in the strength field.
    for (const it of s.search({ query: '', form: null, offset: 0 }).items) {
      const m = s.medicine(it.medicineId);
      expect(String(m.medicine['strength'] ?? '')).not.toMatch(/'s$|x\d|ml\s*x/i);
      for (const p of m.packs)
        if (p['container_unit'] === 'mL')
          expect(m.medicine['strength']).not.toBe(p['container_quantity']);
    }
    s.close();
    rmSync(userDir, { recursive: true, force: true });
  });

  it('links an exact pack to a product with audit; collisions are explicit; upgrade leaves pharmacy data unchanged', async () => {
    const userDir = mkdtempSync(join(tmpdir(), 'ref-user-'));
    let db: ReturnType<typeof makeBackend>['db'] | null = null;
    const ref = new ReferenceService({ bundled: bundle, dir: userDir, db: () => db });
    const t = makeBackend('2026-10-21T05:00:00Z', undefined, { reference: ref });
    db = t.db;
    await signInAdmin(t);
    const p1 = productInput({ brandName: 'Artecxin', strength: '20/120 mg', dosageForm: 'Tablet' });
    const p2 = productInput({
      brandName: 'Artecxin Two',
      strength: '20/120 mg',
      dosageForm: 'Tablet',
      barcodes: [],
    });
    await t.ok('saveProduct', p1);
    await t.ok('saveProduct', p2);
    const before =
      JSON.stringify(t.db.prepare('SELECT * FROM products ORDER BY id').all()) +
      JSON.stringify(t.db.prepare('SELECT * FROM product_units ORDER BY id').all());
    await ref.start();
    const hit = (await t.ok('searchReference', { query: '062802', form: null, offset: 0 }))
      .items[0]!;
    const med = await t.ok('getReferenceMedicine', { medicineId: hit.medicineId });
    const packId = med.packs[0]!['id'] as string;
    await t.ok('linkReferencePack', { productId: p1.id, medicineId: hit.medicineId, packId });
    await t.ok('linkReferencePack', { productId: p1.id, medicineId: hit.medicineId, packId }); // idempotent
    const clash = await t.call('linkReferencePack', {
      productId: p2.id,
      medicineId: hit.medicineId,
      packId,
    });
    expect(clash).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const wrong = await t.call('linkReferencePack', {
      productId: p2.id,
      medicineId: hit.medicineId,
      packId: 'pack_not_here',
    });
    expect(wrong).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    const after = await t.ok('getReferenceMedicine', { medicineId: hit.medicineId });
    expect(after.links).toEqual([
      { packId, productId: p1.id, productName: expect.stringContaining('Artecxin') },
    ]);
    expect(
      (await t.ok('searchReference', { query: '062802', form: null, offset: 0 })).items[0]!.linked,
    ).toBe(true);
    // Linking never touched product, unit or price rows (no re-pricing, no new conversions).
    expect(
      JSON.stringify(t.db.prepare('SELECT * FROM products ORDER BY id').all()) +
        JSON.stringify(t.db.prepare('SELECT * FROM product_units ORDER BY id').all()),
    ).toBe(before);
    expect(
      t.db.prepare("SELECT count(*) n FROM audit_log WHERE action = 'reference.linked'").get(),
    ).toEqual({ n: 1 });
    ref.close();
    rmSync(userDir, { recursive: true, force: true });
  });
  it('shows one reviewed medicine and preserves the prior exact-pack link', async () => {
    const userDir = mkdtempSync(join(tmpdir(), 'ref-alias-'));
    let db: ReturnType<typeof makeBackend>['db'] | null = null;
    const ref = new ReferenceService({ bundled: bundle, dir: userDir, db: () => db });
    try {
      const t = makeBackend('2026-12-30T05:00:00Z', undefined, { reference: ref });
      db = t.db;
      await signInAdmin(t);
      await ref.start();
      const original = productInput({ brandName: 'Ferwil' });
      const second = productInput({ brandName: 'Ferwil second', barcodes: [] });
      await t.ok('saveProduct', original);
      await t.ok('saveProduct', second);
      const result = await t.ok('searchReference', { query: '056993', form: null, offset: 0 });
      expect(result.total).toBe(1);
      const medicineId = result.items[0]!.medicineId;
      const packId = 'pack_457e3a176e07725d96968457052cf294';
      t.db
        .prepare(
          `
        INSERT INTO reference_links
          (product_id, reference_medicine_id, reference_pack_id, dataset_version, linked_at, linked_by)
        VALUES (?, ?, ?, ?, ?, (SELECT id FROM users LIMIT 1))
      `,
        )
        .run(
          original.id,
          'med_0176a31b22ffd1aa300d386fdc46b8e1',
          'pack_5c0bdbd37aca8f31b1cca54343a5ad9a',
          '2026-11-03',
          '2026-11-03T09:00:00Z',
        );
      const detail = await t.ok('getReferenceMedicine', { medicineId });
      expect(detail.links).toMatchObject([{ packId, productId: original.id }]);
      expect(
        await t.call('linkReferencePack', { medicineId, packId, productId: second.id }),
      ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      await t.ok('linkReferencePack', { medicineId, packId, productId: original.id });
      expect(t.db.prepare('SELECT count(*) n FROM reference_links').get()).toEqual({ n: 1 });
    } finally {
      ref.close();
      rmSync(userDir, { recursive: true, force: true });
    }
  });
});
