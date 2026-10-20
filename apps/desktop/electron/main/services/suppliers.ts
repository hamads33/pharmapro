import type { IpcParsedInput, Supplier } from '@pharmapro/contracts';
import { all, likeTerm, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { notFound, validationError } from '../errors';
import { writeAudit } from './audit';
import type { ActionContext } from './context';

interface SupplierRow {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  is_active: number;
  purchase_count: number;
  last_invoice_date: string | null;
}

const SELECT = `SELECT s.*, (SELECT count(*) FROM purchases p WHERE p.supplier_id = s.id) AS purchase_count,
                       (SELECT max(invoice_date) FROM purchases p WHERE p.supplier_id = s.id) AS last_invoice_date
                  FROM suppliers s`;

const toSupplier = (r: SupplierRow): Supplier => ({
  id: r.id,
  name: r.name,
  contactPerson: r.contact_person,
  phone: r.phone,
  address: r.address,
  notes: r.notes,
  isActive: r.is_active === 1,
  purchaseCount: r.purchase_count,
  lastInvoiceDate: r.last_invoice_date,
});

export class SupplierService {
  constructor(private readonly db: LocalDatabase) {}

  get(id: string): Supplier {
    const r = one<SupplierRow>(this.db, `${SELECT} WHERE s.id = ?`, id);
    if (!r) throw notFound('Supplier');
    return toSupplier(r);
  }

  list(input: IpcParsedInput<'listSuppliers'>): { items: Supplier[] } {
    const where: string[] = [];
    const params: string[] = [];
    if (!input.includeInactive) where.push('s.is_active = 1');
    if (input.query) {
      where.push(
        "(s.name LIKE ? ESCAPE '\\' OR s.contact_person LIKE ? ESCAPE '\\' OR s.phone LIKE ? ESCAPE '\\')",
      );
      params.push(likeTerm(input.query), likeTerm(input.query), likeTerm(input.query));
    }
    const rows = all<SupplierRow>(
      this.db,
      `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.name COLLATE NOCASE`,
      ...params,
    );
    return { items: rows.map(toSupplier) };
  }

  save(ctx: ActionContext, input: IpcParsedInput<'saveSupplier'>): Supplier {
    const now = ctx.now.toISOString();
    transaction(this.db, () => {
      const clash = one<SupplierRow>(
        this.db,
        'SELECT * FROM suppliers WHERE name = ? AND id <> ?',
        input.name,
        input.id,
      );
      if (clash) throw validationError({ name: 'A supplier with this name already exists' });
      const exists = one(this.db, 'SELECT 1 FROM suppliers WHERE id = ?', input.id);
      if (exists) {
        run(
          this.db,
          `UPDATE suppliers SET name = ?, contact_person = ?, phone = ?, address = ?, notes = ?, is_active = ?, updated_at = ?, updated_by = ?
           WHERE id = ?`,
          input.name,
          input.contactPerson,
          input.phone,
          input.address,
          input.notes,
          input.isActive,
          now,
          ctx.actor.id,
          input.id,
        );
      } else {
        run(
          this.db,
          `INSERT INTO suppliers (id, name, contact_person, phone, address, notes, is_active, created_at, created_by, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          input.id,
          input.name,
          input.contactPerson,
          input.phone,
          input.address,
          input.notes,
          input.isActive,
          now,
          ctx.actor.id,
          now,
          ctx.actor.id,
        );
      }
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: exists ? 'supplier.update' : 'supplier.create',
        entityType: 'supplier',
        entityId: input.id,
        summary: `${exists ? 'Updated' : 'Created'} supplier ${input.name}${input.isActive ? '' : ' (inactive)'}`,
        at: ctx.now,
      });
    });
    return this.get(input.id);
  }
}
