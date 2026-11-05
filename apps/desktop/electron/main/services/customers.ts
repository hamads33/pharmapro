import { randomUUID } from 'node:crypto';
import type {
  Customer,
  CustomerList,
  CustomerStatement,
  IpcParsedInput,
  LedgerEntry,
} from '@pharmapro/contracts';
import { formatPaisa, paisa } from '@pharmapro/domain';
import { all, likeTerm, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError, notFound, validationError } from '../errors';
import { writeAudit } from './audit';
import type { ActionContext } from './context';

interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  credit_limit_paisa: number;
  is_active: number;
  created_at: string;
  balance: number;
  last_at: string | null;
}

const SELECT = `SELECT c.*, coalesce((SELECT sum(l.amount_paisa) FROM customer_ledger l WHERE l.customer_id = c.id), 0) AS balance,
  (SELECT max(l.created_at) FROM customer_ledger l WHERE l.customer_id = c.id) AS last_at FROM customers c`;

const toCustomer = (r: CustomerRow): Customer => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  notes: r.notes,
  creditLimitPaisa: r.credit_limit_paisa,
  balancePaisa: r.balance,
  isActive: r.is_active === 1,
  lastActivityAt: r.last_at,
  createdAt: r.created_at,
});

/** Where a customer payment was taken (its cash goes into that shift's drawer). */
export interface PaymentPlace {
  shiftId: string | null;
  counterId: string | null;
}

const rs = (p: number) => formatPaisa(paisa(p));

/**
 * Customers and their credit (khata). The balance is never stored: it is the sum of the
 * customer's append-only ledger, so it cannot drift from the entries that explain it.
 */
export class CustomerService {
  constructor(private readonly db: LocalDatabase) {}

  get(id: string): Customer {
    const r = one<CustomerRow>(this.db, `${SELECT} WHERE c.id = ?`, id);
    if (!r) throw notFound('Customer');
    return toCustomer(r);
  }

  list(input: IpcParsedInput<'listCustomers'>): CustomerList {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (input.query) {
      where.push(`(c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\')`);
      params.push(likeTerm(input.query), likeTerm(input.query));
    }
    if (input.filter === 'inactive') where.push('c.is_active = 0');
    else where.push('c.is_active = 1');
    const rows = all<CustomerRow>(
      this.db,
      `SELECT * FROM (${SELECT} WHERE ${where.join(' AND ')}) ${input.filter === 'owing' ? 'WHERE balance > 0' : ''}
        ORDER BY balance > 0 DESC, coalesce(last_at, created_at) DESC LIMIT ?`,
      ...params,
      input.limit,
    );
    const owed =
      one<{ n: number }>(
        this.db,
        'SELECT coalesce(sum(b), 0) AS n FROM (SELECT sum(amount_paisa) AS b FROM customer_ledger GROUP BY customer_id) WHERE b > 0',
      )?.n ?? 0;
    return { items: rows.map(toCustomer), totalOwedPaisa: owed };
  }

  save(ctx: ActionContext, input: IpcParsedInput<'saveCustomer'>): Customer {
    const at = ctx.now.toISOString();
    return transaction(this.db, () => {
      const before = one<CustomerRow>(this.db, `${SELECT} WHERE c.id = ?`, input.id);
      // Only an administrator gives or changes credit (cashiers may add customers without it).
      const limitChanged = before
        ? before.credit_limit_paisa !== input.creditLimitPaisa
        : input.creditLimitPaisa > 0;
      if (limitChanged && ctx.actor.role !== 'admin')
        throw new AppError('FORBIDDEN', 'Only an administrator can set a credit limit.');
      if (before && !input.isActive && before.balance > 0)
        throw validationError(
          { isActive: `${before.name} still owes ${rs(before.balance)}` },
          'A customer who owes money cannot be deactivated.',
        );
      if (
        input.phone &&
        one(this.db, 'SELECT 1 FROM customers WHERE phone = ? AND id <> ?', input.phone, input.id)
      )
        throw validationError({ phone: 'Another customer has this phone number' });
      if (before)
        run(
          this.db,
          `UPDATE customers SET name = ?, phone = ?, notes = ?, credit_limit_paisa = ?, is_active = ?, updated_at = ?
            WHERE id = ?`,
          input.name,
          input.phone,
          input.notes,
          input.creditLimitPaisa,
          input.isActive ? 1 : 0,
          at,
          input.id,
        );
      else
        run(
          this.db,
          `INSERT INTO customers (id, name, phone, notes, credit_limit_paisa, is_active, created_at, created_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          input.id,
          input.name,
          input.phone,
          input.notes,
          input.creditLimitPaisa,
          input.isActive ? 1 : 0,
          at,
          ctx.actor.id,
          at,
        );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: before ? 'customer.update' : 'customer.create',
        entityType: 'customer',
        entityId: input.id,
        summary: before
          ? `Updated customer "${input.name}"${limitChanged ? ` (credit limit ${rs(before.credit_limit_paisa)} → ${rs(input.creditLimitPaisa)})` : ''}`
          : `Added customer "${input.name}" (credit limit ${rs(input.creditLimitPaisa)})`,
        at: ctx.now,
      });
      return this.get(input.id);
    });
  }

  statement(customerId: string): CustomerStatement {
    const customer = this.get(customerId);
    const rows = all<{
      id: string;
      kind: LedgerEntry['kind'];
      amount_paisa: number;
      receipt_no: string | null;
      return_no: string | null;
      note: string | null;
      created_at: string;
      by_name: string;
    }>(
      this.db,
      `SELECT l.id, l.kind, l.amount_paisa, s.receipt_no, r.return_no, l.note, l.created_at, u.display_name AS by_name
         FROM customer_ledger l JOIN users u ON u.id = l.created_by
         LEFT JOIN sales s ON s.id = l.sale_id LEFT JOIN returns r ON r.id = l.return_id
        WHERE l.customer_id = ? ORDER BY l.created_at, l.rowid`,
      customerId,
    );
    let balance = 0;
    const entries = rows.map((r) => {
      balance += r.amount_paisa;
      return {
        id: r.id,
        kind: r.kind,
        amountPaisa: r.amount_paisa,
        balanceAfterPaisa: balance,
        receiptNo: r.receipt_no,
        returnNo: r.return_no,
        note: r.note,
        createdAt: r.created_at,
        byName: r.by_name,
      };
    });
    return { customer, entries: entries.reverse() };
  }

  /**
   * Inside the sale transaction: checks the customer and their limit, links the sale and
   * writes the 'sale' ledger entry for the part on account.
   */
  recordSale(
    ctx: ActionContext,
    sale: { saleId: string; receiptNo: string; customerId: string; onAccountPaisa: number },
  ): void {
    const c = one<CustomerRow>(this.db, `${SELECT} WHERE c.id = ?`, sale.customerId);
    if (!c) throw validationError({ 'payment.customerId': 'Customer was not found' });
    if (c.is_active !== 1)
      throw validationError({ 'payment.customerId': `${c.name} is deactivated` });
    if (sale.onAccountPaisa > 0) {
      const after = c.balance + sale.onAccountPaisa;
      if (after > c.credit_limit_paisa)
        throw validationError(
          {
            'payment.onAccountPaisa':
              c.credit_limit_paisa === 0
                ? `${c.name} has no credit. Ask an administrator to set a credit limit.`
                : `${c.name} would owe ${rs(after)}, over the limit of ${rs(c.credit_limit_paisa)} (owes ${rs(c.balance)} now).`,
          },
          'Over the credit limit.',
        );
    }
    run(
      this.db,
      'INSERT INTO sale_customers (sale_id, customer_id) VALUES (?, ?)',
      sale.saleId,
      sale.customerId,
    );
    if (sale.onAccountPaisa > 0)
      run(
        this.db,
        `INSERT INTO customer_ledger (id, customer_id, kind, amount_paisa, sale_id, created_at, created_by)
         VALUES (?, ?, 'sale', ?, ?, ?, ?)`,
        randomUUID(),
        sale.customerId,
        sale.onAccountPaisa,
        sale.saleId,
        ctx.now.toISOString(),
        ctx.actor.id,
      );
  }

  /** Cash a customer pays towards what they owe; it goes into the current drawer. */
  receivePayment(
    ctx: ActionContext,
    input: IpcParsedInput<'receiveCustomerPayment'>,
    place?: PaymentPlace,
  ): CustomerStatement {
    transaction(this.db, () => {
      if (this.replay(input, 'payment', -input.amountPaisa)) return;
      if (place?.shiftId) {
        const shift = one<{ cashier_id: string; counter_id: string; status: string }>(
          this.db,
          'SELECT cashier_id, counter_id, status FROM cashier_shifts WHERE id = ?',
          place.shiftId,
        );
        if (
          !shift ||
          shift.status !== 'open' ||
          shift.counter_id !== place.counterId ||
          shift.cashier_id !== ctx.actor.id
        )
          throw new AppError(
            'CONFLICT',
            'This drawer is not open for you. Ask its cashier to close their shift before receiving a payment.',
          );
      }
      const c = this.get(input.customerId);
      if (input.amountPaisa > c.balancePaisa)
        throw validationError(
          {
            amountPaisa:
              c.balancePaisa <= 0
                ? `${c.name} owes nothing`
                : `${c.name} owes ${rs(c.balancePaisa)}; do not take more`,
          },
          'More than the customer owes.',
        );
      const shift = place?.shiftId ?? null;
      run(
        this.db,
        `INSERT INTO customer_ledger (id, customer_id, kind, amount_paisa, note, created_at, created_by)
         VALUES (?, ?, 'payment', ?, ?, ?, ?)`,
        input.requestId,
        input.customerId,
        -input.amountPaisa,
        input.note,
        ctx.now.toISOString(),
        ctx.actor.id,
      );
      run(
        this.db,
        'INSERT INTO customer_payment_attribution (ledger_id, shift_id, counter_id) VALUES (?, ?, ?)',
        input.requestId,
        shift,
        place?.counterId ?? null,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'customer.payment',
        entityType: 'customer',
        entityId: input.customerId,
        summary: `Received ${rs(input.amountPaisa)} cash from "${c.name}" towards their account`,
        at: ctx.now,
      });
    });
    return this.statement(input.customerId);
  }

  adjust(ctx: ActionContext, input: IpcParsedInput<'adjustCustomerBalance'>): CustomerStatement {
    transaction(this.db, () => {
      if (this.replay(input, 'adjustment', input.amountPaisa)) return;
      const c = this.get(input.customerId);
      if (!Number.isSafeInteger(c.balancePaisa + input.amountPaisa))
        throw validationError({ amountPaisa: 'The resulting balance is too large' });
      if (c.balancePaisa + input.amountPaisa < 0)
        throw validationError({ amountPaisa: `${c.name} owes only ${rs(c.balancePaisa)}` });
      run(
        this.db,
        `INSERT INTO customer_ledger (id, customer_id, kind, amount_paisa, note, created_at, created_by)
         VALUES (?, ?, 'adjustment', ?, ?, ?, ?)`,
        input.requestId,
        input.customerId,
        input.amountPaisa,
        input.note,
        ctx.now.toISOString(),
        ctx.actor.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'customer.adjust',
        entityType: 'customer',
        entityId: input.customerId,
        summary: `Adjusted "${c.name}" by ${rs(input.amountPaisa)}: ${input.note}`,
        at: ctx.now,
      });
    });
    return this.statement(input.customerId);
  }

  /** An idempotent retry must describe the same ledger entry, including its operation. */
  private replay(
    input: { requestId: string; customerId: string; note: string | null },
    kind: 'payment' | 'adjustment',
    amount: number,
  ): boolean {
    const prior = one<{
      customer_id: string;
      kind: string;
      amount_paisa: number;
      note: string | null;
    }>(
      this.db,
      'SELECT customer_id, kind, amount_paisa, note FROM customer_ledger WHERE id = ?',
      input.requestId,
    );
    if (!prior) return false;
    if (
      prior.customer_id !== input.customerId ||
      prior.kind !== kind ||
      prior.amount_paisa !== amount ||
      prior.note !== input.note
    )
      throw new AppError(
        'CONFLICT',
        'This request was already saved with different details. Start a new payment or adjustment.',
      );
    return true;
  }
}
