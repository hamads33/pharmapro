import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ReferenceCatalogue } from '@pharmapro/reference-catalogue';
import type {
  IpcParsedInput,
  ReferenceMedicine,
  ReferenceSearchResult,
  ReferenceStatus,
} from '@pharmapro/contracts';
import { all, one, run, transaction } from '../../db/query';
import type { LocalDatabase } from '../../db/sqlite';
import { AppError } from '../../errors';
import { writeAudit } from '../audit';
import type { ActionContext } from '../context';

/**
 * Built-in reference catalogue (offline, shipped with every installer).
 *
 * Activation: the installer's bundle (read-only resources) is validated — manifest, SHA-256,
 * SQLite quick_check and entity counts — then copied into the user-data folder and switched to
 * with an atomic rename of `active.json`. A corrupt or partial new bundle is never activated:
 * the previously active catalogue keeps working, and pharmacy operations never depend on it.
 * Re-running activation for the same bundle is a no-op (idempotent); an interrupted copy leaves
 * only a `.partial` file that the next run removes.
 */
interface Manifest {
  datasetVersion: string;
  schemaVersion: number;
  sourceSha256: string;
  bundleSha256: string;
  counts: Record<string, number>;
}
interface Active {
  file: string;
  bundleSha256: string;
  datasetVersion: string;
}

async function sha256(file: string) {
  const h = createHash('sha256');
  for await (const c of createReadStream(file)) h.update(c as Buffer);
  return h.digest('hex');
}
/**
 * Windows briefly locks a freshly written file (antivirus scan, search indexer), so a rename
 * right after writing can fail with EPERM/EBUSY/EACCES. Retry for a few seconds, as
 * graceful-fs does, before giving up.
 */
async function renameRetry(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (attempt >= 40 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, 100 + attempt * 25));
    }
  }
}
const readJson = <T>(f: string): T | null => {
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as T;
  } catch {
    return null;
  }
};

export class ReferenceService {
  private cat: ReferenceCatalogue | null = null;
  private state: ReferenceStatus = {
    state: 'preparing',
    datasetVersion: null,
    counts: null,
    message: null,
  };
  private ready: Promise<void> | null = null;
  private formsCache: string[] | null = null;

  constructor(
    private readonly o: {
      /** The installer's bundle (resources/reference/catalogue.sqlite); null if absent. */
      bundled: string | null;
      /** Writable folder (user data) for the active copy. */
      dir: string;
      db: () => LocalDatabase | null;
    },
  ) {}

  /** Starts activation in the background; never blocks start-up or checkout. */
  start(): Promise<void> {
    this.ready ??= this.activate().catch((e: unknown) => {
      console.error('[reference] activation failed:', e);
      this.state = {
        ...this.state,
        state: this.cat ? 'ready' : 'unavailable',
        message: e instanceof Error ? e.message : String(e),
      };
    });
    return this.ready;
  }

  private openActive(): boolean {
    const a = readJson<Active>(join(this.o.dir, 'active.json'));
    if (!a || !existsSync(join(this.o.dir, a.file))) return false;
    try {
      this.cat?.close();
      this.cat = new ReferenceCatalogue(join(this.o.dir, a.file));
      this.formsCache = null;
      this.state = {
        state: 'ready',
        datasetVersion: this.cat.meta.datasetVersion,
        counts: { ...this.cat.meta.counts, medicines: this.cat.selectableCount() },
        message: null,
      };
      return true;
    } catch (e) {
      console.error('[reference] could not open the active catalogue:', e);
      this.cat = null;
      return false;
    }
  }

  private async activate() {
    mkdirSync(this.o.dir, { recursive: true });
    for (const f of ['catalogue.sqlite.partial']) rmSync(join(this.o.dir, f), { force: true });
    const hadActive = this.openActive();
    const bundled = this.o.bundled;
    const manifest = bundled ? readJson<Manifest>(`${bundled}.manifest.json`) : null;
    const active = readJson<Active>(join(this.o.dir, 'active.json'));
    if (!bundled || !existsSync(bundled) || !manifest) {
      if (!hadActive)
        this.state = {
          state: 'unavailable',
          datasetVersion: null,
          counts: null,
          message: 'The medicine reference is not included in this installation.',
        };
      return;
    }
    if (hadActive && active?.bundleSha256 === manifest.bundleSha256) return; // already active
    // Validate the new bundle before touching the active one.
    if ((await sha256(bundled)) !== manifest.bundleSha256) {
      this.state = {
        ...this.state,
        state: hadActive ? 'ready' : 'unavailable',
        message:
          'The new medicine reference failed its integrity check; the previous one stays in use.',
      };
      return;
    }
    const file = `catalogue-${manifest.bundleSha256.slice(0, 16)}.sqlite`;
    const partial = join(this.o.dir, 'catalogue.sqlite.partial');
    await copyFile(bundled, partial);
    if ((await sha256(partial)) !== manifest.bundleSha256) {
      rmSync(partial, { force: true });
      throw new Error('Copying the medicine reference failed; the previous one stays in use.');
    }
    const probe = new ReferenceCatalogue(partial);
    const ok = probe.integrityOk();
    probe.close();
    if (!ok) {
      rmSync(partial, { force: true });
      throw new Error('The new medicine reference is damaged; the previous one stays in use.');
    }
    await renameRetry(partial, join(this.o.dir, file));
    const next: Active = {
      file,
      bundleSha256: manifest.bundleSha256,
      datasetVersion: manifest.datasetVersion,
    };
    writeFileSync(join(this.o.dir, 'active.json.tmp'), JSON.stringify(next));
    await renameRetry(join(this.o.dir, 'active.json.tmp'), join(this.o.dir, 'active.json'));
    const previous = active?.file;
    if (!this.openActive())
      throw new Error('The medicine reference was installed but could not be opened.');
    if (previous && previous !== file) rmSync(join(this.o.dir, previous), { force: true });
  }

  status(): ReferenceStatus {
    return this.state;
  }

  private need(): ReferenceCatalogue {
    if (!this.cat)
      throw new AppError(
        'UNAVAILABLE',
        this.state.message ??
          'The medicine reference is still being prepared. Try again in a moment.',
      );
    return this.cat;
  }

  private linkedMedicines(ids: string[]): Set<string> {
    const db = this.o.db();
    if (!db || ids.length === 0) return new Set();
    return new Set(
      all<{ id: string }>(
        db,
        'SELECT DISTINCT reference_medicine_id id FROM reference_links WHERE reference_medicine_id IN (SELECT value FROM json_each(?))',
        JSON.stringify(ids),
      ).map((r) => r.id),
    );
  }

  search(input: IpcParsedInput<'searchReference'>): ReferenceSearchResult {
    if (!this.cat) return { status: this.state, total: 0, items: [], forms: [] };
    const r = this.cat.search({
      query: input.query,
      form: input.form,
      limit: 25,
      offset: input.offset,
    });
    const linked = this.linkedMedicines(r.items.map((i) => i.medicineId));
    this.formsCache ??= this.cat.forms();
    return {
      status: this.state,
      total: r.total,
      items: r.items.map((i) => ({ ...i, linked: linked.has(i.medicineId) })),
      forms: this.formsCache,
    };
  }

  medicine(id: string): ReferenceMedicine {
    const cat = this.need();
    const d = cat.details(id);
    if (!d) throw new AppError('NOT_FOUND', 'That medicine is not in the reference catalogue.');
    const db = this.o.db();
    const alias = d.reviewIssues.find((issue) => issue['issue_code'] === 'confirmed_pack_alias');
    const olderPack = typeof alias?.['older_pack_id'] === 'string' ? alias['older_pack_id'] : null;
    const links = db
      ? all<{ packId: string; productId: string; productName: string }>(
          db,
          `SELECT CASE WHEN l.reference_pack_id = ? THEN ? ELSE l.reference_pack_id END packId,
                  l.product_id productId,
                  trim(p.brand_name || ' ' || p.strength || ' ' || p.dosage_form) productName
             FROM reference_links l JOIN products p ON p.id = l.product_id
            WHERE l.reference_medicine_id = ? OR l.reference_pack_id = ?`,
          olderPack,
          typeof alias?.['pack_id'] === 'string' ? alias['pack_id'] : null,
          id,
          olderPack,
        )
      : [];
    return { datasetVersion: cat.meta.datasetVersion, ...d, links };
  }

  /** Link an existing (just created or chosen) product to the exact reference pack. */
  link(ctx: ActionContext, input: IpcParsedInput<'linkReferencePack'>) {
    const cat = this.need();
    const d = cat.details(input.medicineId);
    if (
      d?.reviewIssues.some(
        (issue) => issue['issue_code'] === 'identity_conflict' && issue['status'] === 'open',
      )
    )
      throw new AppError(
        'VALIDATION',
        'This medicine is under review. Choose a verified reference.',
      );
    if (!d || !d.packs.some((p) => p['id'] === input.packId))
      throw new AppError('VALIDATION', 'That pack does not belong to this reference medicine.');
    const db = this.o.db();
    if (!db) throw new AppError('UNAVAILABLE', 'The pharmacy records are not available.');
    const alias = d.reviewIssues.find(
      (issue) =>
        issue['issue_code'] === 'confirmed_pack_alias' && issue['pack_id'] === input.packId,
    );
    const olderPack = typeof alias?.['older_pack_id'] === 'string' ? alias['older_pack_id'] : null;
    transaction(db, () => {
      const product = one<{ id: string }>(
        db,
        'SELECT id FROM products WHERE id = ?',
        input.productId,
      );
      if (!product) throw new AppError('NOT_FOUND', 'Product not found.');
      const taken = one<{ product_id: string }>(
        db,
        'SELECT product_id FROM reference_links WHERE reference_pack_id IN (?, ?) AND product_id <> ?',
        input.packId,
        olderPack,
        input.productId,
      );
      if (taken)
        throw new AppError('CONFLICT', 'This reference pack is already linked to another product.');
      const existing = one<{ reference_pack_id: string }>(
        db,
        'SELECT reference_pack_id FROM reference_links WHERE product_id = ?',
        input.productId,
      );
      if (existing && ![input.packId, olderPack].includes(existing.reference_pack_id))
        throw new AppError(
          'CONFLICT',
          'This product is already linked to a different reference pack.',
        );
      if (existing) return;
      run(
        db,
        'INSERT INTO reference_links (product_id, reference_medicine_id, reference_pack_id, dataset_version, linked_at, linked_by) VALUES (?, ?, ?, ?, ?, ?)',
        input.productId,
        input.medicineId,
        input.packId,
        cat.meta.datasetVersion,
        ctx.now.toISOString(),
        ctx.actor.id,
      );
      writeAudit(db, {
        userId: ctx.actor.id,
        action: 'reference.linked',
        entityType: 'product',
        entityId: input.productId,
        summary: `Linked to reference ${String(d.medicine['product_name'] ?? input.medicineId)} (pack ${input.packId}, dataset ${cat.meta.datasetVersion})`,
        at: ctx.now,
      });
    });
    return { ok: true as const };
  }

  close() {
    this.cat?.close();
    this.cat = null;
  }
}
