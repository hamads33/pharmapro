import type { CheckoutDraftState, DraftLine, IpcParsedInput } from '@pharmapro/contracts';
import { DraftLines } from '@pharmapro/contracts';
import { all, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError } from '../errors';
import { writeAudit } from './audit';
import type { CatalogService } from './catalog';
import type { ActionContext } from './context';

/**
 * Unfinished bills (PRD Q-13, review R-04). Each user has at most one, stored in SQLite so it
 * survives screen lock, sign-out, an app crash and a PC restart. A draft is only ever visible to,
 * and completable by, the user who started it; others see that a bill is parked, nothing more.
 * Nothing here completes or discards a bill on its own.
 */
export class DraftService {
  constructor(
    private readonly db: LocalDatabase,
    private readonly catalog: CatalogService,
  ) {}

  save(ctx: ActionContext, input: IpcParsedInput<'saveCheckoutDraft'>): { savedAt: string } {
    const at = ctx.now.toISOString();
    transaction(this.db, () => {
      const holder = one<{ cashier_id: string }>(
        this.db,
        'SELECT cashier_id FROM sale_drafts WHERE sale_id = ?',
        input.saleId,
      );
      if (holder && holder.cashier_id !== ctx.actor.id)
        throw new AppError('FORBIDDEN', 'This bill belongs to another user.');
      if (input.lines.length === 0) {
        run(
          this.db,
          'DELETE FROM sale_drafts WHERE cashier_id = ? AND sale_id = ?',
          ctx.actor.id,
          input.saleId,
        );
        return;
      }
      if (one(this.db, 'SELECT 1 AS x FROM sales WHERE id = ?', input.saleId))
        throw new AppError('CONFLICT', 'This bill was already completed. Start a new bill.');
      run(
        this.db,
        `INSERT INTO sale_drafts (cashier_id, sale_id, line_count, lines_json, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (cashier_id) DO UPDATE SET sale_id = excluded.sale_id, line_count = excluded.line_count,
           lines_json = excluded.lines_json, updated_at = excluded.updated_at`,
        ctx.actor.id,
        input.saleId,
        input.lines.length,
        JSON.stringify(input.lines),
        at,
      );
    });
    return { savedAt: at };
  }

  get(ctx: ActionContext): CheckoutDraftState {
    const row = one<{ sale_id: string; lines_json: string; updated_at: string }>(
      this.db,
      'SELECT sale_id, lines_json, updated_at FROM sale_drafts WHERE cashier_id = ?',
      ctx.actor.id,
    );
    const otherParked = all<{ display_name: string; line_count: number; updated_at: string }>(
      this.db,
      `SELECT u.display_name, d.line_count, d.updated_at FROM sale_drafts d JOIN users u ON u.id = d.cashier_id
        WHERE d.cashier_id <> ? ORDER BY d.updated_at`,
      ctx.actor.id,
    ).map((r) => ({
      cashierName: r.display_name,
      lineCount: r.line_count,
      updatedAt: r.updated_at,
    }));
    if (!row) return { draft: null, droppedLines: [], otherParked };

    const parsed = DraftLines.safeParse(JSON.parse(row.lines_json));
    if (!parsed.success) {
      // Written by an older/newer app version in a shape we cannot trust: keep it, report it.
      return {
        draft: null,
        droppedLines: [{ productName: 'Saved bill', reason: 'could not be read by this version' }],
        otherParked,
      };
    }

    // Refresh prices and stock so the restored bill shows today's values.
    const ids = [...new Set(parsed.data.map((l) => l.product.id))];
    const fresh = this.catalog.refreshCheckoutProducts(ids);
    const byId = new Map(fresh.items.map((p) => [p.id, p]));
    const lines: DraftLine[] = [];
    const droppedLines: CheckoutDraftState['droppedLines'] = [];
    for (const l of parsed.data) {
      const product = byId.get(l.product.id);
      const name = [l.product.brandName, l.product.strength, l.product.dosageForm].join(' ');
      if (!product) droppedLines.push({ productName: name, reason: 'is no longer sold' });
      else if (!product.units.some((u) => u.id === l.unitId))
        droppedLines.push({ productName: name, reason: 'pack size is no longer sold' });
      else lines.push({ ...l, product });
    }
    return {
      draft: { saleId: row.sale_id, lines, updatedAt: row.updated_at },
      droppedLines,
      otherParked,
    };
  }

  /** The user deliberately clears their own unfinished bill. Audited (loss prevention). */
  discard(ctx: ActionContext, saleId: string): void {
    transaction(this.db, () => {
      const row = one<{ line_count: number; lines_json: string }>(
        this.db,
        'SELECT line_count, lines_json FROM sale_drafts WHERE cashier_id = ? AND sale_id = ?',
        ctx.actor.id,
        saleId,
      );
      if (!row) return;
      run(
        this.db,
        'DELETE FROM sale_drafts WHERE cashier_id = ? AND sale_id = ?',
        ctx.actor.id,
        saleId,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'sale.draft_discard',
        entityType: 'sale_draft',
        entityId: saleId,
        summary: `Cleared an unfinished bill with ${row.line_count} line${row.line_count === 1 ? '' : 's'}`,
        details: { lines: JSON.parse(row.lines_json) as unknown },
        at: ctx.now,
      });
    });
  }
}
