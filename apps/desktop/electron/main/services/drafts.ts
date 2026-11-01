import type { CheckoutDraftState, DraftLine, IpcParsedInput } from '@pharmapro/contracts';
import { DraftLines } from '@pharmapro/contracts';
import { all, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError } from '../errors';
import { writeAudit } from './audit';
import type { CatalogService } from './catalog';
import type { ActionContext } from './context';
import type { Place } from './shifts';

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

  /**
   * M6B: a LAN counter's bills live in counter_drafts, one per (counter, cashier), so the same
   * cashier at two counters never sees one counter's bill on the other. The main counter keeps
   * using sale_drafts exactly as before.
   */
  private where(ctx: ActionContext, place?: Place) {
    return place?.remote
      ? {
          table: 'counter_drafts',
          mine: 'counter_id = ? AND cashier_id = ?',
          keys: [place.counterId, ctx.actor.id],
          others: 'd.counter_id = ? AND d.cashier_id <> ?',
        }
      : {
          table: 'sale_drafts',
          mine: 'cashier_id = ?',
          keys: [ctx.actor.id],
          others: 'd.cashier_id <> ?',
        };
  }

  save(
    ctx: ActionContext,
    input: IpcParsedInput<'saveCheckoutDraft'>,
    place?: Place,
  ): { savedAt: string } {
    const at = ctx.now.toISOString();
    const w = this.where(ctx, place);
    transaction(this.db, () => {
      // A bill id is owned by one cashier at one counter, wherever it is parked.
      const holder =
        one<{ cashier_id: string }>(
          this.db,
          'SELECT cashier_id FROM sale_drafts WHERE sale_id = ?',
          input.saleId,
        ) ??
        (place
          ? one<{ cashier_id: string; counter_id: string }>(
              this.db,
              'SELECT cashier_id, counter_id FROM counter_drafts WHERE sale_id = ?',
              input.saleId,
            )
          : undefined);
      if (
        holder &&
        (holder.cashier_id !== ctx.actor.id ||
          ('counter_id' in holder && holder.counter_id !== place?.counterId) ||
          (!('counter_id' in holder) && place?.remote))
      )
        throw new AppError('FORBIDDEN', 'This bill belongs to another user or counter.');
      if (input.lines.length === 0) {
        run(
          this.db,
          `DELETE FROM ${w.table} WHERE ${w.mine} AND sale_id = ?`,
          ...w.keys,
          input.saleId,
        );
        return;
      }
      if (one(this.db, 'SELECT 1 AS x FROM sales WHERE id = ?', input.saleId))
        throw new AppError('CONFLICT', 'This bill was already completed. Start a new bill.');
      if (place?.remote)
        run(
          this.db,
          `INSERT INTO counter_drafts (counter_id, cashier_id, sale_id, line_count, lines_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (counter_id, cashier_id) DO UPDATE SET sale_id = excluded.sale_id,
             line_count = excluded.line_count, lines_json = excluded.lines_json, updated_at = excluded.updated_at`,
          place.counterId,
          ctx.actor.id,
          input.saleId,
          input.lines.length,
          JSON.stringify(input.lines),
          at,
        );
      else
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

  get(ctx: ActionContext, place?: Place): CheckoutDraftState {
    const w = this.where(ctx, place);
    const row = one<{ sale_id: string; lines_json: string; updated_at: string }>(
      this.db,
      `SELECT sale_id, lines_json, updated_at FROM ${w.table} WHERE ${w.mine}`,
      ...w.keys,
    );
    // Others' parked bills AT THIS COUNTER: names and line counts only, never their contents.
    const otherParked = all<{ display_name: string; line_count: number; updated_at: string }>(
      this.db,
      `SELECT u.display_name, d.line_count, d.updated_at FROM ${w.table} d JOIN users u ON u.id = d.cashier_id
        WHERE ${w.others} ORDER BY d.updated_at`,
      ...w.keys,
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
  discard(ctx: ActionContext, saleId: string, place?: Place): void {
    const w = this.where(ctx, place);
    transaction(this.db, () => {
      const row = one<{ line_count: number; lines_json: string }>(
        this.db,
        `SELECT line_count, lines_json FROM ${w.table} WHERE ${w.mine} AND sale_id = ?`,
        ...w.keys,
        saleId,
      );
      if (!row) return;
      run(this.db, `DELETE FROM ${w.table} WHERE ${w.mine} AND sale_id = ?`, ...w.keys, saleId);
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
