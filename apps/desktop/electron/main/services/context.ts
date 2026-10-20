import type { SessionUser } from '@pharmapro/contracts';

/** Who is acting and when. Services never read the clock or session themselves. */
export interface ActionContext {
  actor: SessionUser;
  now: Date;
}
