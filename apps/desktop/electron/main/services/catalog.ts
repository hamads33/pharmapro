import type {
  QuickPicks,
  BarcodeAvailability,
  CheckoutLookupResult,
  CheckoutProduct,
  IpcParsedInput,
  PinnedBatch,
  ProductDetail,
  ProductList,
  ProductListItem,
} from '@pharmapro/contracts';
import { GS, gtinLookupForms, isExpired, looksLikeBarcode, parseScan } from '@pharmapro/domain';
import type { IsoDate, ScanResult, SellingUnit } from '@pharmapro/domain';
import { all, likeTerm, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { rackNames, pinnedIds } from './counterSettings';
import { AppError, notFound, validationError } from '../errors';
import { thumbnail } from './productThumbnail';
import { writeAudit } from './audit';
import type { ActionContext } from './context';
import { availabilityOf, EMPTY_STOCK, stockSummaries } from './stock-queries';

// A desktop database serves one local branch, including its LAN counters.
// Older schema fixtures can still read products before the rack migration.
export function rackMap(db: LocalDatabase, ids?: string[]) {
  const exists = one(db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='product_racks'");
  return new Map(
    (exists
      ? all<{ product_id: string; rack: string }>(
          db,
          ids
            ? 'SELECT * FROM product_racks WHERE product_id IN (SELECT value FROM json_each(?))'
            : 'SELECT * FROM product_racks',
          ...(ids ? [JSON.stringify(ids)] : []),
        )
      : []
    ).map((r) => [r.product_id, r.rack]),
  );
}

export interface ProductRow {
  id: string;
  brand_name: string;
  strength: string;
  dosage_form: string;
  generic_name: string | null;
  manufacturer: string | null;
  sku: string | null;
  base_unit_plural: string;
  default_unit_id: string;
  low_stock_threshold_base: number | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface UnitRow {
  id: string;
  product_id: string;
  label: string;
  base_units_per_unit: number;
  price_paisa: number | null;
  is_sellable: number;
  is_active: number;
  sort_order: number;
}

/** Adapts a unit row to the domain's integer conversion type. */
export function asSellingUnit(u: UnitRow): SellingUnit {
  return { code: u.id, label: u.label, baseUnitsPerUnit: u.base_units_per_unit };
}

export function productName(
  p: Pick<ProductRow, 'brand_name' | 'strength' | 'dosage_form'>,
): string {
  return [p.brand_name, p.strength, p.dosage_form].filter(Boolean).join(' ');
}

const normalise = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export function searchTextOf(p: {
  brandName: string;
  strength: string;
  dosageForm: string;
  genericName: string | null;
  manufacturer: string | null;
  sku: string | null;
}): string {
  return normalise(
    [p.brandName, p.strength, p.dosageForm, p.genericName, p.manufacturer, p.sku]
      .filter(Boolean)
      .join(' '),
  );
}

type ProductInputParsed = IpcParsedInput<'saveProduct'>;

export class CatalogService {
  constructor(
    private readonly db: LocalDatabase,
    private readonly today: () => IsoDate,
    private readonly now: () => Date = () => new Date(),
  ) {}

  listRetailTypes() {
    return all<{ label: string }>(
      this.db,
      "SELECT DISTINCT json_extract(value,'$.label') label FROM app_meta WHERE key GLOB 'retail-type:*' AND json_extract(value,'$.key')='other-custom' ORDER BY label COLLATE NOCASE",
    ).map((r) => r.label);
  }
  private presentation(id: string) {
    const get = (key: string) =>
      one<{ value: string }>(this.db, 'SELECT value FROM app_meta WHERE key=?', key + id)?.value;
    const type = get('retail-type:');
    const photo = get('product-image:');
    return {
      ...(type ? { retailType: JSON.parse(type) as NonNullable<ProductDetail['retailType']> } : {}),
      ...(photo ? { photo } : {}),
    };
  }
  listRacks() {
    return rackNames(this.db);
  }
  private putRack(id: string, rack: string) {
    if (rack)
      run(
        this.db,
        'INSERT INTO product_racks(product_id,rack) VALUES(?,?) ON CONFLICT(product_id) DO UPDATE SET rack=excluded.rack',
        id,
        rack,
      );
    else run(this.db, 'DELETE FROM product_racks WHERE product_id=?', id);
  }
  setRack(ctx: ActionContext, { id, rack }: IpcParsedInput<'setProductRack'>) {
    transaction(this.db, () => {
      if (!this.product(id)) throw notFound('Product');
      this.putRack(id, rack);
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'product.update',
        entityType: 'product',
        entityId: id,
        summary: 'Changed product rack',
        details: { rack },
        at: ctx.now,
      });
    });
    return true;
  }

  private product(id: string): ProductRow | undefined {
    return one<ProductRow>(this.db, 'SELECT * FROM products WHERE id = ?', id);
  }

  activeUnits(productId: string): UnitRow[] {
    return all<UnitRow>(
      this.db,
      'SELECT * FROM product_units WHERE product_id = ? AND is_active = 1 ORDER BY base_units_per_unit DESC, sort_order',
      productId,
    );
  }

  private unitsInUse(productId: string): Set<string> {
    return new Set(
      all<{ unit_id: string }>(
        this.db,
        'SELECT DISTINCT unit_id FROM stock_movements WHERE product_id = ?',
        productId,
      ).map((r) => r.unit_id),
    );
  }

  getProduct(id: string): ProductDetail {
    const p = this.product(id);
    if (!p) throw notFound('Product');
    const inUse = this.unitsInUse(id);
    return {
      id: p.id,
      ...this.presentation(id),
      onHandBase:
        one<{ qty: number }>(
          this.db,
          'SELECT coalesce(sum(quantity_base),0) qty FROM stock_balances WHERE product_id=?',
          id,
        )?.qty ?? 0,
      rack: rackMap(this.db, [id]).get(id),
      brandName: p.brand_name,
      strength: p.strength,
      dosageForm: p.dosage_form,
      genericName: p.generic_name,
      manufacturer: p.manufacturer,
      sku: p.sku,
      baseUnitPlural: p.base_unit_plural,
      units: this.activeUnits(id).map((u) => ({
        id: u.id,
        label: u.label,
        baseUnitsPerUnit: u.base_units_per_unit,
        pricePaisa: u.price_paisa,
        isSellable: u.is_sellable === 1,
        inUse: inUse.has(u.id),
      })),
      defaultUnitId: p.default_unit_id,
      barcodes: all<{ code: string; unitId: string }>(
        this.db,
        'SELECT code, unit_id AS unitId FROM product_barcodes WHERE product_id = ? ORDER BY created_at, code',
        id,
      ),
      lowStockThresholdBase: p.low_stock_threshold_base,
      isActive: p.is_active === 1,
      hasStockHistory: inUse.size > 0,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    };
  }

  /** Create or update a product with its units and barcodes in one transaction (CAT-01/04/05). */
  saveProduct(ctx: ActionContext, input: ProductInputParsed): ProductDetail {
    const now = ctx.now.toISOString();
    transaction(this.db, () => {
      const existing = this.product(input.id);
      const errors: Record<string, string> = {};

      const dup = one<ProductRow>(
        this.db,
        `SELECT * FROM products WHERE lower(brand_name) = lower(?) AND lower(strength) = lower(?)
           AND lower(dosage_form) = lower(?) AND id <> ?`,
        input.brandName,
        input.strength,
        input.dosageForm,
        input.id,
      );
      if (dup)
        errors['brandName'] =
          `"${productName(dup)}" already exists. Edit it instead of adding a duplicate.`;

      if (input.sku) {
        const skuOwner = one<ProductRow>(
          this.db,
          'SELECT * FROM products WHERE sku = ? AND id <> ?',
          input.sku,
          input.id,
        );
        if (skuOwner) errors['sku'] = `SKU already used by ${productName(skuOwner)}`;
      }

      input.barcodes.forEach((b, i) => {
        const owner = one<ProductRow>(
          this.db,
          'SELECT p.* FROM product_barcodes b JOIN products p ON p.id = b.product_id WHERE b.code = ?',
          b.code,
        );
        if (owner && owner.id !== input.id)
          errors[`barcodes.${i}.code`] = `Already used by ${productName(owner)}`;
      });

      const existingUnits = existing
        ? all<UnitRow>(this.db, 'SELECT * FROM product_units WHERE product_id = ?', input.id)
        : [];
      const byId = new Map(existingUnits.map((u) => [u.id, u]));
      const inUse = existing ? this.unitsInUse(input.id) : new Set<string>();
      input.units.forEach((u, i) => {
        const foreign = one<UnitRow>(
          this.db,
          'SELECT * FROM product_units WHERE id = ? AND product_id <> ?',
          u.id,
          input.id,
        );
        if (foreign) errors[`units.${i}.label`] = 'Invalid unit';
        const prev = byId.get(u.id);
        if (prev && prev.base_units_per_unit !== u.baseUnitsPerUnit && inUse.has(u.id)) {
          errors[`units.${i}.baseUnitsPerUnit`] =
            'Locked: stock was recorded in this unit. Add a new unit instead.';
        }
      });
      const oldBase = existingUnits.find((u) => u.base_units_per_unit === 1);
      const newBase = input.units.find((u) => u.baseUnitsPerUnit === 1);
      if (oldBase && newBase && oldBase.id !== newBase.id) {
        errors['units'] = `The base unit (${oldBase.label}) cannot be replaced. Rename it instead.`;
      }
      if (Object.keys(errors).length > 0) throw validationError(errors);

      const searchText = normalise(
        [searchTextOf(input), input.retailType?.brand, input.retailType?.label]
          .filter(Boolean)
          .join(' '),
      );
      if (existing) {
        run(
          this.db,
          `UPDATE products SET brand_name = ?, strength = ?, dosage_form = ?, generic_name = ?, manufacturer = ?, sku = ?,
             base_unit_plural = ?, default_unit_id = ?, low_stock_threshold_base = ?, is_active = ?, search_text = ?,
             updated_at = ?, updated_by = ? WHERE id = ?`,
          input.brandName,
          input.strength,
          input.dosageForm,
          input.genericName,
          input.manufacturer,
          input.sku,
          input.baseUnitPlural,
          input.defaultUnitId,
          input.lowStockThresholdBase,
          input.isActive,
          searchText,
          now,
          ctx.actor.id,
          input.id,
        );
      } else {
        run(
          this.db,
          `INSERT INTO products (id, brand_name, strength, dosage_form, generic_name, manufacturer, sku, base_unit_plural,
             default_unit_id, low_stock_threshold_base, is_active, search_text, created_at, created_by, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          input.id,
          input.brandName,
          input.strength,
          input.dosageForm,
          input.genericName,
          input.manufacturer,
          input.sku,
          input.baseUnitPlural,
          input.defaultUnitId,
          input.lowStockThresholdBase,
          input.isActive,
          searchText,
          now,
          ctx.actor.id,
          now,
          ctx.actor.id,
        );
      }

      // Units: deactivate removed ones, park labels to avoid transient unique clashes, then write.
      const keep = new Set(input.units.map((u) => u.id));
      const removed = existingUnits.filter((u) => !keep.has(u.id) && u.is_active === 1);
      for (const u of removed)
        run(this.db, 'UPDATE product_units SET is_active = 0 WHERE id = ?', u.id);
      for (const u of input.units)
        if (byId.has(u.id)) run(this.db, 'UPDATE product_units SET label = id WHERE id = ?', u.id);
      const priceChanges: string[] = [];
      input.units.forEach((u, index) => {
        const prev = byId.get(u.id);
        if (prev) {
          run(
            this.db,
            `UPDATE product_units SET label = ?, base_units_per_unit = ?, price_paisa = ?, is_sellable = ?, is_active = 1, sort_order = ?
             WHERE id = ?`,
            u.label,
            u.baseUnitsPerUnit,
            u.pricePaisa,
            u.isSellable,
            index,
            u.id,
          );
        } else {
          run(
            this.db,
            `INSERT INTO product_units (id, product_id, label, base_units_per_unit, price_paisa, is_sellable, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            u.id,
            input.id,
            u.label,
            u.baseUnitsPerUnit,
            u.pricePaisa,
            u.isSellable,
            index,
          );
        }
        const oldPrice = prev ? prev.price_paisa : null;
        if (oldPrice !== u.pricePaisa) {
          run(
            this.db,
            `INSERT INTO product_price_history (product_id, unit_id, old_price_paisa, new_price_paisa, changed_at, changed_by)
             VALUES (?, ?, ?, ?, ?, ?)`,
            input.id,
            u.id,
            oldPrice,
            u.pricePaisa,
            now,
            ctx.actor.id,
          );
          priceChanges.push(`${u.label}: ${oldPrice ?? '—'} → ${u.pricePaisa ?? '—'} paisa`);
        }
      });

      const codes = input.barcodes.map((b) => b.code);
      run(
        this.db,
        'DELETE FROM product_barcodes WHERE product_id = ? AND code NOT IN (SELECT value FROM json_each(?))',
        input.id,
        JSON.stringify(codes),
      );
      for (const b of input.barcodes) {
        run(
          this.db,
          `INSERT INTO product_barcodes (code, product_id, unit_id, created_at, created_by) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (code) DO UPDATE SET unit_id = excluded.unit_id WHERE product_id = excluded.product_id`,
          b.code,
          input.id,
          b.unitId,
          now,
          ctx.actor.id,
        );
      }

      const put = (key: string, value: string) =>
        run(
          this.db,
          'INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
          key + input.id,
          value,
          now,
        );
      if (input.retailType) put('retail-type:', JSON.stringify(input.retailType));
      if (input.photoPixels === null)
        run(this.db, 'DELETE FROM app_meta WHERE key=?', 'product-image:' + input.id);
      else if (input.photoPixels) put('product-image:', thumbnail(input.photoPixels));
      if (input.rack !== undefined) this.putRack(input.id, input.rack);
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: existing ? 'product.update' : 'product.create',
        entityType: 'product',
        entityId: input.id,
        summary: `${existing ? 'Updated' : 'Created'} ${productName({ brand_name: input.brandName, strength: input.strength, dosage_form: input.dosageForm })}${
          existing && existing.is_active === 1 && !input.isActive ? ' (disabled)' : ''
        }`,
        details: {
          rack: input.rack,
          priceChanges,
          units: input.units.length,
          barcodes: codes,
          removedUnits: removed.map((u) => u.label),
        },
        at: ctx.now,
      });
    });
    return this.getProduct(input.id);
  }

  checkBarcode(code: string, productId: string | null): BarcodeAvailability {
    const owner = one<ProductRow>(
      this.db,
      'SELECT p.* FROM product_barcodes b JOIN products p ON p.id = b.product_id WHERE b.code = ?',
      code.trim(),
    );
    if (!owner || owner.id === productId) return { available: true, usedBy: null };
    return { available: false, usedBy: productName(owner) };
  }

  listProducts(input: IpcParsedInput<'listProducts'>): ProductList {
    const racks = rackMap(this.db);
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (input.status === 'active') where.push('p.is_active = 1');
    if (input.status === 'inactive') where.push('p.is_active = 0');
    if (input.status === 'missing_barcode')
      where.push(
        'p.is_active = 1 AND NOT EXISTS (SELECT 1 FROM product_barcodes b WHERE b.product_id = p.id)',
      );
    const terms = normalise(input.query).split(' ').filter(Boolean);
    if (terms.length) {
      where.push(
        `(${terms.map(() => "p.search_text LIKE ? ESCAPE '\\'").join(' AND ')} OR EXISTS (SELECT 1 FROM product_barcodes b WHERE b.product_id = p.id AND b.code = ?)${racks.size ? ' OR p.id IN (SELECT product_id FROM product_racks WHERE instr(lower(rack),lower(?))>0)' : ''})`,
      );
      params.push(...terms.map(likeTerm), input.query.trim());
      if (racks.size) params.push(input.query.trim());
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total =
      one<{ n: number }>(this.db, `SELECT count(*) AS n FROM products p ${clause}`, ...params)?.n ??
      0;
    const rows = all<ProductRow & { barcode_count: number }>(
      this.db,
      `SELECT p.*, (SELECT count(*) FROM product_barcodes b WHERE b.product_id = p.id) AS barcode_count
         FROM products p ${clause}
        ORDER BY p.brand_name COLLATE NOCASE, p.strength COLLATE NOCASE
        LIMIT ? OFFSET ?`,
      ...params,
      input.limit,
      input.offset,
    );
    const stock = stockSummaries(
      this.db,
      rows.map((r) => r.id),
      this.today(),
    );
    const items: ProductListItem[] = rows.map((p) => {
      const units = this.activeUnits(p.id);
      const s = stock.get(p.id) ?? EMPTY_STOCK;
      return {
        id: p.id,
        rack: racks.get(p.id),
        brandName: p.brand_name,
        strength: p.strength,
        dosageForm: p.dosage_form,
        genericName: p.generic_name,
        manufacturer: p.manufacturer,
        isActive: p.is_active === 1,
        baseUnitPlural: p.base_unit_plural,
        units: units.map((u) => ({
          label: u.label,
          baseUnitsPerUnit: u.base_units_per_unit,
          pricePaisa: u.price_paisa,
          isSellable: u.is_sellable === 1,
        })),
        defaultUnitLabel: units.find((u) => u.id === p.default_unit_id)?.label ?? '',
        barcodeCount: p.barcode_count,
        onHandBase: s.onHand,
        eligibleBase: s.eligible,
      };
    });
    return { items, total };
  }

  // -------------------------------------------------------------------------------------------
  // Checkout lookup: real catalog, read-only (sales are not possible in M1)
  // -------------------------------------------------------------------------------------------

  private toCheckoutProducts(rows: ProductRow[]): CheckoutProduct[] {
    const today = this.today();
    const stock = stockSummaries(
      this.db,
      rows.map((r) => r.id),
      today,
    );
    const racks = rackMap(
      this.db,
      rows.map((p) => p.id),
    );
    const out: CheckoutProduct[] = [];
    for (const p of rows) {
      const activeUnits = this.activeUnits(p.id);
      const units = activeUnits.filter((u) => u.is_sellable === 1 && u.price_paisa !== null);
      if (units.length === 0) continue; // nothing sellable: not offered at checkout
      const s = stock.get(p.id) ?? EMPTY_STOCK;
      out.push({
        ...this.presentation(p.id),
        retailUnit: activeUnits.find((u) => u.base_units_per_unit === 1)?.label,
        rack: racks.get(p.id),
        id: p.id,
        brandName: p.brand_name,
        strength: p.strength,
        dosageForm: p.dosage_form,
        genericName: p.generic_name,
        baseUnitPlural: p.base_unit_plural,
        units: units.map((u) => ({
          id: u.id,
          label: u.label,
          baseUnitsPerUnit: u.base_units_per_unit,
          pricePaisa: u.price_paisa ?? 0,
        })),
        defaultUnitId: units.some((u) => u.id === p.default_unit_id)
          ? p.default_unit_id
          : units[0]!.id,
        eligibleBaseQuantity: s.eligible,
        expiredBaseQuantity: s.expired,
        nearestEligibleExpiry: s.nearestEligibleExpiry,
        availability: availabilityOf(s, p.low_stock_threshold_base, today),
      });
    }
    return out;
  }

  private barcodeHit(codes: string[]): BarcodeHit | undefined {
    for (const code of codes) {
      const hit = one<BarcodeHit>(
        this.db,
        `SELECT p.*, b.code, b.unit_id, u.is_active AS unit_active, u.is_sellable AS unit_sellable, u.price_paisa AS unit_price
           FROM product_barcodes b JOIN products p ON p.id = b.product_id JOIN product_units u ON u.id = b.unit_id
          WHERE b.code = ?`,
        code,
      );
      if (hit) return hit;
    }
    return undefined;
  }

  /** Why a barcode's product/unit cannot be sold, or the sellable product. */
  private sellableHit(
    hit: BarcodeHit,
  ):
    | { product: CheckoutProduct }
    | { problem: 'product_inactive' | 'unit_not_sold'; productName: string } {
    if (hit.is_active !== 1) return { problem: 'product_inactive', productName: productName(hit) };
    if (hit.unit_active !== 1 || hit.unit_sellable !== 1 || hit.unit_price === null)
      return { problem: 'unit_not_sold', productName: productName(hit) };
    const [product] = this.toCheckoutProducts([hit]);
    if (!product) return { problem: 'unit_not_sold', productName: productName(hit) };
    return { product };
  }

  private barcodeResult(hit: BarcodeHit): CheckoutLookupResult {
    const r = this.sellableHit(hit);
    if ('problem' in r)
      return {
        kind: 'barcode_unavailable',
        code: hit.code,
        productName: r.productName,
        reason: r.problem,
      };
    return { kind: 'barcode_match', product: r.product, unitId: hit.unit_id, code: hit.code };
  }

  /**
   * A 2D GS1 scan. The GTIN must match exactly one catalog barcode; a batch on the pack must be a
   * batch this pharmacy received for that product with the same expiry; a serialized pack can be
   * sold once. Anything else is refused with a reason (never guessed, never partly applied).
   */
  private gs1Lookup(scan: Extract<ScanResult, { kind: 'gs1' }>): CheckoutLookupResult {
    const code = scan.raw.trim();
    const problem = (
      reason: Extract<CheckoutLookupResult, { kind: 'scan_problem' }>['reason'],
      message: string,
      name: string | null = null,
    ): CheckoutLookupResult => ({ kind: 'scan_problem', code, productName: name, reason, message });

    const hit = this.barcodeHit(gtinLookupForms(scan.gtin14));
    if (!hit)
      return problem(
        'gtin_unknown',
        `Product number ${scan.gtin14} is not in the catalog. Ask an administrator to add this barcode.`,
      );
    const name = productName(hit);
    const sellable = this.sellableHit(hit);
    if ('problem' in sellable)
      return problem(
        sellable.problem,
        sellable.problem === 'product_inactive'
          ? `${name} is disabled and cannot be sold.`
          : `This pack size of ${name} is not sold at checkout.`,
        name,
      );
    const today = this.today();
    if (scan.expiry && isExpired(scan.expiry, today))
      return problem(
        'expired',
        `This pack of ${name} expired on ${scan.expiry}. Do not sell it.`,
        name,
      );

    let batch: PinnedBatch | null = null;
    if (scan.batch) {
      const row = one<{ id: string; batch_no: string; expiry_date: string; q: number | null }>(
        this.db,
        `SELECT b.id, b.batch_no, b.expiry_date, s.quantity_base AS q
           FROM stock_batches b LEFT JOIN stock_balances s ON s.batch_id = b.id
          WHERE b.product_id = ? AND b.batch_no = ?`,
        hit.id,
        scan.batch,
      );
      if (!row)
        return problem(
          'batch_unknown',
          `Batch ${scan.batch} of ${name} was never received here. Check the pack, or record the purchase first.`,
          name,
        );
      if (scan.expiry && row.expiry_date !== scan.expiry)
        return problem(
          'expiry_mismatch',
          `The pack says batch ${scan.batch} expires ${scan.expiry}, but it was received with expiry ${row.expiry_date}. Set this pack aside and check it.`,
          name,
        );
      if (isExpired(row.expiry_date, today))
        return problem(
          'expired',
          `Batch ${row.batch_no} of ${name} has expired. Do not sell it.`,
          name,
        );
      batch = {
        id: row.id,
        batchNo: row.batch_no,
        expiryDate: row.expiry_date,
        availableBase: row.q ?? 0,
      };
    }
    if (scan.serial) {
      const sold = one<{ receipt_no: string }>(
        this.db,
        `SELECT s.receipt_no FROM sale_item_codes c JOIN sales s ON s.id = c.sale_id WHERE c.gtin = ? AND c.serial = ?`,
        scan.gtin14,
        scan.serial,
      );
      if (sold)
        return problem(
          'serial_sold',
          `This exact pack (serial ${scan.serial}) was already sold on receipt ${sold.receipt_no}.`,
          name,
        );
    }
    return {
      kind: 'gs1_match',
      product: sellable.product,
      unitId: hit.unit_id,
      code: scan.gtin14,
      batch,
      expiryDate: batch?.expiryDate ?? scan.expiry,
      pack: scan.serial
        ? {
            gtin: scan.gtin14,
            serial: scan.serial,
            batchNo: scan.batch,
            expiryDate: scan.expiry,
            raw: scan.raw.slice(0, 200),
          }
        : null,
    };
  }

  /**
   * Checkout workspace content (read-only): up to 24 quick picks (best sellers by base quantity
   * over the last 30 days, topped up alphabetically), the 8 latest sales and up to 8 products
   * at or below their low-stock threshold. Nothing is hard-coded.
   */
  quickPicks(): QuickPicks {
    /** Enough rows to fill a 1920x1080 screen; the list scrolls below that. */
    const PICKS = 24;
    const since = new Date(this.now().getTime() - 30 * 86_400_000).toISOString();
    const sold = all<{ id: string }>(
      this.db,
      `SELECT i.product_id AS id FROM sale_items i JOIN sales s ON s.id = i.sale_id
         JOIN products p ON p.id = i.product_id AND p.is_active = 1
        WHERE s.completed_at >= ? GROUP BY i.product_id ORDER BY sum(i.base_quantity) DESC LIMIT ${PICKS}`,
      since,
    ).map((r) => r.id);
    const fill =
      sold.length < PICKS
        ? all<{ id: string }>(
            this.db,
            // Fill with products that are on the shelf first (A–Z), then the rest.
            `SELECT p.id FROM products p WHERE p.is_active = 1 AND p.id NOT IN (SELECT value FROM json_each(?))
              ORDER BY (SELECT coalesce(sum(b.quantity_base), 0) FROM stock_balances b WHERE b.product_id = p.id) <= 0,
                       p.brand_name COLLATE NOCASE, p.strength LIMIT ?`,
            JSON.stringify(sold),
            PICKS - sold.length,
          ).map((r) => r.id)
        : [];
    const pins = pinnedIds(this.db);
    const ids = [...new Set([...pins, ...sold, ...fill])].slice(0, PICKS);
    const byId = new Map(this.refreshCheckoutProducts(ids).items.map((p) => [p.id, p]));
    const recentSales = all<{
      id: string;
      receipt_no: string;
      completed_at: string;
      total_paisa: number;
      line_count: number;
    }>(
      this.db,
      'SELECT id, receipt_no, completed_at, total_paisa, line_count FROM sales ORDER BY completed_at DESC LIMIT 8',
    ).map((r) => ({
      saleId: r.id,
      receiptNo: r.receipt_no,
      completedAt: r.completed_at,
      totalPaisa: r.total_paisa,
      lineCount: r.line_count,
    }));
    const lowStock = all<{ id: string; name: string; on_hand: number; plural: string }>(
      this.db,
      `SELECT * FROM (
         SELECT p.id, trim(p.brand_name || ' ' || p.strength) AS name, p.base_unit_plural AS plural,
                p.low_stock_threshold_base AS threshold,
                (SELECT coalesce(sum(b.quantity_base), 0) FROM stock_balances b WHERE b.product_id = p.id) AS on_hand
           FROM products p WHERE p.is_active = 1 AND p.low_stock_threshold_base IS NOT NULL)
        WHERE on_hand <= threshold ORDER BY on_hand, name LIMIT 8`,
    ).map((r) => ({ productId: r.id, name: r.name, onHandBase: r.on_hand, basePlural: r.plural }));
    const activeProducts =
      one<{ n: number }>(this.db, 'SELECT count(*) AS n FROM products WHERE is_active = 1')?.n ?? 0;
    return {
      activeProducts,
      source: pins.length ? 'pinned' : sold.length > 0 ? 'sales' : 'alphabetical',
      picks: ids.map((id) => byId.get(id)).filter((p): p is CheckoutProduct => !!p),
      recentSales,
      lowStock,
    };
  }

  /** Current checkout view of products already on a bill (prices, stock), for drafts/conflicts. */
  refreshCheckoutProducts(ids: string[]): { items: CheckoutProduct[]; unavailable: string[] } {
    const rows = all<ProductRow>(
      this.db,
      'SELECT * FROM products WHERE is_active = 1 AND id IN (SELECT value FROM json_each(?))',
      JSON.stringify(ids),
    );
    const items = this.toCheckoutProducts(rows);
    const found = new Set(items.map((i) => i.id));
    return { items, unavailable: ids.filter((id) => !found.has(id)) };
  }

  checkoutLookup(rawQuery: string, limit = 30): CheckoutLookupResult {
    const query = rawQuery.trim();
    if (!query) {
      const n =
        one<{ n: number }>(this.db, 'SELECT count(*) AS n FROM products WHERE is_active = 1')?.n ??
        0;
      return { kind: 'idle', catalogSize: n };
    }

    // 1. Exact barcode: maps to a product AND a selling unit (Q-02).
    if (!/\s/.test(query) || query.includes(GS)) {
      const hit = this.barcodeHit([query]);
      if (hit) return this.barcodeResult(hit);
      // 2D GS1 DataMatrix / GS1-128 element strings, and 1D GTINs stored in another length.
      const scan = parseScan(query);
      if (scan.kind === 'gs1') return this.gs1Lookup(scan);
      if (scan.kind === 'invalid' && looksLikeGs1(query))
        return {
          kind: 'scan_problem',
          code: query,
          productName: null,
          reason: 'unreadable',
          message: `${scan.reason}. Scan the pack again or type the name.`,
        };
      if (scan.kind === 'linear' && scan.gtin14) {
        const alt = this.barcodeHit(gtinLookupForms(scan.gtin14).filter((c) => c !== query));
        if (alt) return this.barcodeResult(alt);
      }
      // Unknown barcode: never guess a product (CAT-03, A-05).
      if (looksLikeBarcode(query)) return { kind: 'barcode_unknown', code: query };
    }

    // 2. Name / generic / strength search.
    const norm = normalise(query);
    const terms = norm.split(' ').filter(Boolean);
    const candidates = all<ProductRow & { search_text: string }>(
      this.db,
      `SELECT * FROM products WHERE is_active = 1 AND ${terms.map(() => "search_text LIKE ? ESCAPE '\\'").join(' AND ')} LIMIT 400`,
      ...terms.map(likeTerm),
    );
    const scored = candidates.map((p) => {
      const brand = normalise(`${p.brand_name} ${p.strength}`);
      const generic = normalise(p.generic_name ?? '');
      let score = 0;
      if (brand.startsWith(norm)) score += 100;
      else if (brand.includes(norm)) score += 60;
      if (generic.startsWith(norm)) score += 40;
      else if (generic.includes(norm)) score += 20;
      return { p, score };
    });
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.p.brand_name.localeCompare(b.p.brand_name) ||
        a.p.strength.localeCompare(b.p.strength),
    );
    const items = this.toCheckoutProducts(scored.slice(0, limit + 10).map((s) => s.p));
    if (items.length === 0) return { kind: 'no_results', query };
    return { kind: 'results', items: items.slice(0, limit), truncated: candidates.length > limit };
  }
}

type BarcodeHit = ProductRow & {
  code: string;
  unit_id: string;
  unit_active: number;
  unit_sellable: number;
  unit_price: number | null;
};

/** Text that was clearly meant as a GS1 element string (so a parse failure is a scan problem). */
function looksLikeGs1(query: string): boolean {
  return query.includes(GS) || /^\](d2|C1|Q3|e0|d1)/.test(query) || /^\(\d{2,4}\)/.test(query);
}

export function assertProductActive(db: LocalDatabase, productId: string): ProductRow {
  const p = one<ProductRow>(db, 'SELECT * FROM products WHERE id = ?', productId);
  if (!p) throw new AppError('NOT_FOUND', 'Product was not found.');
  return p;
}
