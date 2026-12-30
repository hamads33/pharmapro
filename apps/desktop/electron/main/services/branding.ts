import { DISPLAY_NAME } from '../../../brand';
import type { Branding, IpcParsedInput } from '@pharmapro/contracts';
import { one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { writeAudit } from './audit';
import type { ActionContext } from './context';

/** The pharmacy's own look (redesign): name, brand colour, logo, tagline. */
export function readBranding(db: LocalDatabase | null): Branding {
  const has =
    db && one(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'branding'");
  const r = has
    ? one<{
        app_name: string | null;
        accent_hex: string | null;
        logo: string | null;
        tagline: string | null;
      }>(db!, 'SELECT app_name, accent_hex, logo, tagline FROM branding WHERE id = 1')
    : undefined;
  return {
    appName: r?.app_name ?? null,
    accentHex: r?.accent_hex ?? null,
    logo: r?.logo ?? null,
    tagline: r?.tagline ?? null,
  };
}

export function saveBranding(
  db: LocalDatabase,
  ctx: ActionContext,
  input: IpcParsedInput<'saveBranding'>,
): Branding {
  transaction(db, () => {
    run(
      db,
      `INSERT INTO branding (id, app_name, accent_hex, logo, tagline, updated_at, updated_by)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET app_name = excluded.app_name, accent_hex = excluded.accent_hex,
         logo = excluded.logo, tagline = excluded.tagline, updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
      input.appName,
      input.accentHex,
      input.logo,
      input.tagline,
      ctx.now.toISOString(),
      ctx.actor.id,
    );
    writeAudit(db, {
      userId: ctx.actor.id,
      action: 'branding.saved',
      summary: `Branding updated (${input.appName ?? DISPLAY_NAME}${input.accentHex ? `, colour ${input.accentHex}` : ''}${input.logo ? ', logo' : ''})`,
      at: ctx.now,
    });
  });
  return readBranding(db);
}
