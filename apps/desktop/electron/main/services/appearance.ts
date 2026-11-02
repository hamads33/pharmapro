import { Appearance } from '@pharmapro/contracts';
import type { AppearanceState } from '@pharmapro/contracts';
import { one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { writeAudit } from './audit';
import type { ActionContext } from './context';

/** Pharmacy-wide appearance (theme + saved custom themes), kept in app_meta. */
export function readAppearance(db: LocalDatabase | null): AppearanceState {
  if (!db) return { appearance: null };
  const row = one<{ value: string }>(db, "SELECT value FROM app_meta WHERE key = 'appearance'");
  if (!row) return { appearance: null };
  try {
    const parsed = Appearance.safeParse(JSON.parse(row.value));
    return { appearance: parsed.success ? parsed.data : null };
  } catch {
    return { appearance: null };
  }
}

export function saveAppearance(
  db: LocalDatabase,
  ctx: ActionContext,
  input: Appearance,
): AppearanceState {
  transaction(db, () => {
    run(
      db,
      `INSERT INTO app_meta (key, value, updated_at) VALUES ('appearance', ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      JSON.stringify(input),
      ctx.now.toISOString(),
    );
    writeAudit(db, {
      userId: ctx.actor.id,
      action: 'appearance.saved',
      summary: `Appearance set to “${input.theme.name}”`,
      at: ctx.now,
    });
  });
  return readAppearance(db);
}
