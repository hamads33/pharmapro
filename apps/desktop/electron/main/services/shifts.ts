import { randomUUID } from 'node:crypto';
import type { ShiftSummary } from '@pharmapro/contracts';
import { one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError } from '../errors';
import { writeAudit } from './audit';
import type { AuthService } from './auth';
import type { ActionContext } from './context';
import { OrganizationService } from './organization';

/**
 * Where a document is made (M6B). `remote` counters reach the branch engine over the LAN and
 * must sell inside an open shift (Q-87); the main counter may sell without one, exactly as before
 * M6B, so single-counter pharmacies are unchanged.
 */
export interface Place {
  counterId: string;
  remote: boolean;
}

interface ShiftRow {
  id: string;
  counter_id: string;
  cashier_id: string;
  status: 'open' | 'closed';
  opened_at: string;
  opening_float_paisa: number;
  closed_at: string | null;
  expected_cash_paisa: number | null;
  counted_cash_paisa: number | null;
  variance_paisa: number | null;
  approved_by: string | null;
  close_note: string | null;
}

const openShiftAt = (db: LocalDatabase, counterId: string) =>
  one<ShiftRow & { cashier_name: string }>(
    db,
    `SELECT s.*, u.display_name AS cashier_name FROM cashier_shifts s JOIN users u ON u.id = s.cashier_id
      WHERE s.counter_id = ? AND s.status = 'open'`,
    counterId,
  );

/** The local (main) counter, or null on a database without the M6A model. */
export function localPlace(db: LocalDatabase): Place | null {
  const has = one(
    db,
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cashier_shifts'",
  );
  if (!has) return null;
  const c = one<{ id: string }>(db, 'SELECT id FROM counters WHERE is_local = 1');
  return c ? { counterId: c.id, remote: false } : null;
}

/**
 * Returns the callback that books a sale or return to its counter and shift INSIDE the document's
 * transaction. Throws (so nothing is saved) when the counter may not take it.
 */
export function attribution(
  db: LocalDatabase,
  place: Place,
  actor: { id: string },
  table: 'sale_attribution' | 'return_attribution',
): (documentId: string) => void {
  return (documentId) => {
    const counter = one<{ status: string; code: string }>(
      db,
      'SELECT status, code FROM counters WHERE id = ?',
      place.counterId,
    );
    if (!counter || counter.status !== 'active')
      throw new AppError('FORBIDDEN', 'This counter is not active at this branch.');
    const shift = openShiftAt(db, place.counterId);
    if (shift && shift.cashier_id !== actor.id)
      throw new AppError(
        'CONFLICT',
        `Counter ${counter.code} has an open shift for ${shift.cashier_name}. They must close it before you can use this counter.`,
      );
    if (!shift && place.remote)
      throw new AppError(
        'CONFLICT',
        'Open a shift (count the cash float) before selling at this counter.',
      );
    if (table === 'sale_attribution') {
      const parked = one<{ counter_id: string; cashier_id: string }>(
        db,
        'SELECT counter_id, cashier_id FROM counter_drafts WHERE sale_id = ?',
        documentId,
      );
      if (parked && (parked.counter_id !== place.counterId || parked.cashier_id !== actor.id))
        throw new AppError('FORBIDDEN', 'This bill belongs to another user or counter.');
    }
    run(
      db,
      `INSERT INTO ${table} (${table === 'sale_attribution' ? 'sale_id' : 'return_id'}, counter_id, shift_id, cashier_id)
       VALUES (?, ?, ?, ?)`,
      documentId,
      place.counterId,
      shift?.id ?? null,
      actor.id,
    );
    if (table === 'sale_attribution')
      run(db, 'DELETE FROM counter_drafts WHERE sale_id = ?', documentId);
  };
}

export class ShiftService {
  constructor(
    private readonly db: LocalDatabase,
    private readonly auth: AuthService,
  ) {}

  private threshold(): number {
    return Number(
      one<{ value: string }>(
        this.db,
        "SELECT value FROM app_meta WHERE key = 'shift_variance_approval_paisa'",
      )?.value ?? 50_000,
    );
  }

  /** Cash the drawer should hold: float + cash taken by sales + khata payments − refunds. */
  private expected(shift: ShiftRow) {
    const sales = one<{ n: number; total: number }>(
      this.db,
      `SELECT count(*) AS n,
              coalesce(sum((SELECT coalesce(sum(p.amount_paisa), 0) FROM payments p
                             WHERE p.sale_id = a.sale_id AND p.method = 'cash')), 0) AS total
         FROM sale_attribution a WHERE a.shift_id = ?`,
      shift.id,
    )!;
    // Cash customers paid towards their account (khata) in this shift.
    const khata = one<{ total: number }>(
      this.db,
      `SELECT coalesce(-sum(l.amount_paisa), 0) AS total
         FROM customer_payment_attribution a JOIN customer_ledger l ON l.id = a.ledger_id WHERE a.shift_id = ?`,
      shift.id,
    )!;
    const refunds = one<{ n: number; total: number }>(
      this.db,
      `SELECT count(*) AS n, coalesce(sum(r.amount_paisa), 0) AS total
         FROM return_attribution a JOIN refunds r ON r.return_id = a.return_id
        WHERE a.shift_id = ? AND r.method = 'cash'`,
      shift.id,
    )!;
    return {
      saleCount: sales.n,
      cashSalesPaisa: sales.total,
      refundCount: refunds.n,
      refundsPaisa: refunds.total,
      customerPaymentsPaisa: khata.total,
      expectedCashPaisa: shift.opening_float_paisa + sales.total + khata.total - refunds.total,
    };
  }

  private summary(shift: ShiftRow): ShiftSummary {
    const names = (id: string | null) =>
      id
        ? (one<{ display_name: string }>(this.db, 'SELECT display_name FROM users WHERE id = ?', id)
            ?.display_name ?? null)
        : null;
    const counter = one<{ code: string; name: string }>(
      this.db,
      'SELECT code, name FROM counters WHERE id = ?',
      shift.counter_id,
    )!;
    const e = this.expected(shift);
    return {
      id: shift.id,
      counterId: shift.counter_id,
      counterCode: counter.code,
      counterName: counter.name,
      cashierId: shift.cashier_id,
      cashierName: names(shift.cashier_id) ?? '',
      status: shift.status,
      openedAt: shift.opened_at,
      openingFloatPaisa: shift.opening_float_paisa,
      ...e,
      closedAt: shift.closed_at,
      countedCashPaisa: shift.counted_cash_paisa,
      variancePaisa: shift.variance_paisa,
      approvedByName: names(shift.approved_by),
      closeNote: shift.close_note,
      varianceApprovalPaisa: this.threshold(),
    };
  }

  current(counterId: string): ShiftSummary | null {
    const s = openShiftAt(this.db, counterId);
    return s ? this.summary(s) : null;
  }

  get(id: string): ShiftSummary {
    const s = one<ShiftRow>(this.db, 'SELECT * FROM cashier_shifts WHERE id = ?', id);
    if (!s) throw new AppError('NOT_FOUND', 'Shift was not found.');
    return this.summary(s);
  }

  open(ctx: ActionContext, counterId: string, openingFloatPaisa: number): ShiftSummary {
    const access = new OrganizationService(this.db).access(ctx.actor.id);
    if (!access.permissions.includes('sales.sell'))
      throw new AppError('FORBIDDEN', 'You are not authorised to sell at this branch.');
    const id = randomUUID();
    transaction(this.db, () => {
      const counter = one<{ status: string; code: string }>(
        this.db,
        'SELECT status, code FROM counters WHERE id = ?',
        counterId,
      );
      if (!counter || counter.status !== 'active')
        throw new AppError('FORBIDDEN', 'This counter is not active at this branch.');
      const open = openShiftAt(this.db, counterId);
      if (open)
        throw new AppError(
          'CONFLICT',
          open.cashier_id === ctx.actor.id
            ? 'Your shift at this counter is already open.'
            : `Counter ${counter.code} has an open shift for ${open.cashier_name}. They must close it first.`,
        );
      run(
        this.db,
        `INSERT INTO cashier_shifts (id, counter_id, cashier_id, status, opened_at, opening_float_paisa)
         VALUES (?, ?, ?, 'open', ?, ?)`,
        id,
        counterId,
        ctx.actor.id,
        ctx.now.toISOString(),
        openingFloatPaisa,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'shift.open',
        entityType: 'shift',
        entityId: id,
        summary: `Shift opened at counter ${counter.code} with a float of ${(openingFloatPaisa / 100).toFixed(2)}`,
        at: ctx.now,
      });
    });
    return this.get(id);
  }

  /**
   * Closes the counter's open shift with the counted cash. The shift's own cashier closes it; a
   * manager may close anyone's. A variance above the threshold needs a manager's approval
   * (username + password, verified like an administrator override). Closing is one transaction:
   * a sale either committed before it (and is counted) or is refused for a closed shift.
   */
  async close(
    ctx: ActionContext,
    counterId: string,
    input: {
      shiftId: string;
      countedCashPaisa: number;
      note: string;
      approval: { username: string; password: string } | null;
    },
  ): Promise<ShiftSummary> {
    const actorAccess = new OrganizationService(this.db).access(ctx.actor.id);
    const isManager = actorAccess.role === 'org_admin' || actorAccess.role === 'branch_manager';
    const approver = input.approval
      ? await this.auth.verifyManager(input.approval.username, input.approval.password)
      : null;
    transaction(this.db, () => {
      const s = one<ShiftRow>(this.db, 'SELECT * FROM cashier_shifts WHERE id = ?', input.shiftId);
      if (!s || s.counter_id !== counterId)
        throw new AppError('NOT_FOUND', 'This shift is not open at this counter.');
      if (s.status !== 'open') throw new AppError('CONFLICT', 'This shift is already closed.');
      if (s.cashier_id !== ctx.actor.id && !isManager)
        throw new AppError('FORBIDDEN', 'Only the shift’s cashier or a manager can close it.');
      const { expectedCashPaisa } = this.expected(s);
      const variance = input.countedCashPaisa - expectedCashPaisa;
      const needsApproval = Math.abs(variance) > this.threshold();
      const approvedBy = needsApproval ? (approver?.id ?? (isManager ? ctx.actor.id : null)) : null;
      if (needsApproval && !approvedBy)
        throw new AppError(
          'FORBIDDEN',
          `The counted cash differs from the expected ${(expectedCashPaisa / 100).toFixed(2)} by ${(variance / 100).toFixed(2)}. A manager must approve this closing.`,
          { approval: 'Manager approval is required' },
        );
      if (needsApproval && !input.note.trim())
        throw new AppError('VALIDATION', 'Explain the cash difference.', {
          note: 'Explain the cash difference',
        });
      const at = ctx.now.toISOString();
      run(
        this.db,
        `UPDATE cashier_shifts SET status = 'closed', closed_at = ?, closed_by = ?, expected_cash_paisa = ?,
           counted_cash_paisa = ?, variance_paisa = ?, approved_by = ?, close_note = ? WHERE id = ?`,
        at,
        ctx.actor.id,
        expectedCashPaisa,
        input.countedCashPaisa,
        variance,
        approvedBy,
        input.note.trim() || null,
        s.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'shift.close',
        entityType: 'shift',
        entityId: s.id,
        summary: `Shift closed: expected ${(expectedCashPaisa / 100).toFixed(2)}, counted ${(input.countedCashPaisa / 100).toFixed(2)}, variance ${(variance / 100).toFixed(2)}${approvedBy ? ' (approved by a manager)' : ''}`,
        details: {
          expectedCashPaisa,
          countedCashPaisa: input.countedCashPaisa,
          variance,
          approvedBy,
        },
        at: ctx.now,
      });
    });
    return this.get(input.shiftId);
  }
}
