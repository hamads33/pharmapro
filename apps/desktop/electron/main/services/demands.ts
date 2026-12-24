import { SavedDemand } from '@pharmapro/contracts';
import type { IpcParsedInput } from '@pharmapro/contracts';
import type { LocalDatabase } from '../db/sqlite';
import { one, all, run, transaction } from '../db/query';
import type { SupplierService } from './suppliers';
import type { CatalogService } from './catalog';
import type { ActionContext } from './context';
import { AppError, notFound } from '../errors';
import { writeAudit } from './audit';
export function resolveDemand(
  request: NonNullable<IpcParsedInput<'exportDocument'>['demand']>,
  suppliers: SupplierService,
  catalog: CatalogService,
) {
  const supplier = suppliers.get(request.supplierId);
  if (!supplier.isActive) throw new AppError('VALIDATION', 'Choose an active supplier.');
  const seen = new Set<string>();
  const lines = request.lines.map((line) => {
    if ('name' in line)
      return { item: line.name, unit: line.unit || 'Piece', quantity: line.quantity };
    const p = catalog.getProduct(line.productId);
    const u = p.units.find((unit) => unit.id === line.unitId);
    if (!p.isActive || !u || seen.has(line.unitId))
      throw new AppError('VALIDATION', 'Check for duplicate packs or unavailable products.');
    seen.add(line.unitId);
    return {
      item: [p.brandName, p.strength, p.dosageForm, p.manufacturer].filter(Boolean).join(' '),
      unit: u.label + (u.baseUnitsPerUnit > 1 ? ' × ' + u.baseUnitsPerUnit : ''),
      quantity: line.quantity,
    };
  });

  return { supplierName: supplier.name, lines, notes: request.notes };
}
const fields =
  "id,supplier_id AS supplierId,supplier_name AS supplierName,created_at AS createdAt,updated_at AS updatedAt,revision,json_array_length(lines) AS lineCount,json_extract(lines,'$[0].item') AS firstItem";
const conflict = () =>
  new AppError(
    'BLOCKED',
    'This demand changed elsewhere. Reopen it from demand history before continuing.',
  );
export function getDemand(db: LocalDatabase, id: string, revision?: number) {
  const row = one<Omit<SavedDemand, 'lines'> & { lines: string }>(
    db,
    'SELECT ' + fields + ',notes,lines FROM supplier_demands WHERE id=?',
    id,
  );
  if (!row) throw notFound('Demand');
  if (revision !== undefined && row.revision !== revision) throw conflict();
  return SavedDemand.parse({ ...row, lines: JSON.parse(row.lines) });
}
export function listDemands(db: LocalDatabase, input: IpcParsedInput<'listDemands'>) {
  const params: string[] = [];
  const filters: string[] = [];
  if (input.supplierId) {
    filters.push('supplier_id=?');
    params.push(input.supplierId);
  }
  if (input.query) {
    filters.push(
      `(instr(lower(supplier_name),lower(?)) OR instr(lower(notes),lower(?)) OR EXISTS(SELECT 1 FROM json_each(supplier_demands.lines) l WHERE instr(lower(l.value ->> '$.item'),lower(?))))`,
    );
    params.push(input.query, input.query, input.query);
  }
  const from = ' FROM supplier_demands ' + (filters.length ? 'WHERE ' + filters.join(' AND ') : '');
  const total = one<{ n: number }>(db, 'SELECT count(*) AS n' + from, ...params)!.n;
  const items = all<Omit<SavedDemand, 'lines' | 'notes'>>(
    db,
    'SELECT ' + fields + from + ' ORDER BY updated_at DESC,id LIMIT 30 OFFSET ?',
    ...params,
    input.offset,
  );
  return { items, total };
}
export function saveDemand(
  db: LocalDatabase,
  ctx: ActionContext,
  input: IpcParsedInput<'saveDemand'>,
  suppliers: SupplierService,
  catalog: CatalogService,
) {
  return transaction(db, () => {
    const { supplierName, lines, notes } = resolveDemand(input, suppliers, catalog);
    const now = ctx.now.toISOString();
    const values = [input.supplierId, supplierName, JSON.stringify(lines), notes, now, input.id];
    const result = input.revision
      ? run(
          db,
          'UPDATE supplier_demands SET supplier_id=?,supplier_name=?,lines=?,notes=?,updated_at=?,revision=revision+1 WHERE id=? AND revision=?',
          ...values,
          input.revision,
        )
      : run(
          db,
          'INSERT INTO supplier_demands(supplier_id,supplier_name,lines,notes,updated_at,id,created_at,revision) VALUES(?,?,?,?,?,?,?,1) ON CONFLICT(id) DO NOTHING',
          ...values,
          now,
        );
    if (!result.changes) throw conflict();
    writeAudit(db, {
      userId: ctx.actor.id,
      action: input.revision ? 'demand.updated' : 'demand.created',
      entityType: 'supplier_demand',
      entityId: input.id,
      summary: (input.revision ? 'Updated' : 'Saved') + ' demand for ' + supplierName,
      at: ctx.now,
    });
    return getDemand(db, input.id);
  });
}
