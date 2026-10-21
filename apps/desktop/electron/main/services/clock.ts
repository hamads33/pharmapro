import type { ClockStatus } from '@pharmapro/contracts';
import { karachiToday } from '@pharmapro/domain';
import { one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError } from '../errors';
import { writeAudit } from './audit';
import type { ActionContext } from './context';

/**
 * Clock-rollback guard (PRD expiry rules; review P-05 / R-08).
 *
 * The database remembers the latest time it has recorded (the "high-water mark", advanced by
 * every audited action). If the PC clock is later found to be more than the tolerance BEHIND
 * that mark, the clock went back: expiry decisions ("is this batch expired today?") can no longer
 * be trusted, so completing sales is blocked until an administrator checks the clock and
 * confirms it (audited).
 *
 * Limits (documented in ARCHITECTURE.md): offline, there is no trusted time source. A clock that
 * was ALREADY wrong before the first record, or that jumps FORWARD, is not detected here; a
 * forward jump only makes stock look expired sooner (safe direction). Windows time sync (W-13)
 * remains the primary control.
 */
export const CLOCK_TOLERANCE_MINUTES = 10;
const HIGH_WATER_KEY = 'clock_high_water_utc';

/** Moves the high-water mark forward (never back). Call inside the writing transaction. */
export function advanceClockHighWater(db: LocalDatabase, at: Date): void {
  const iso = at.toISOString();
  run(
    db,
    `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
     WHERE excluded.value > app_meta.value`,
    HIGH_WATER_KEY,
    iso,
    iso,
  );
}

/** The latest time the business records have seen (used by licensing's own clock guard). */
export function readClockHighWater(db: LocalDatabase): Date | null {
  const v = one<{ value: string }>(
    db,
    'SELECT value FROM app_meta WHERE key = ?',
    HIGH_WATER_KEY,
  )?.value;
  return v ? new Date(v) : null;
}

export class ClockGuard {
  constructor(private readonly db: LocalDatabase) {}

  private highWater(): string | null {
    return (
      one<{ value: string }>(this.db, 'SELECT value FROM app_meta WHERE key = ?', HIGH_WATER_KEY)
        ?.value ?? null
    );
  }

  status(now: Date): ClockStatus {
    const nowIso = now.toISOString();
    const high = this.highWater() ?? nowIso;
    const behindMs = Date.parse(high) - now.getTime();
    const rolledBack = behindMs > CLOCK_TOLERANCE_MINUTES * 60_000;
    return {
      state: rolledBack ? 'rolled_back' : 'ok',
      nowUtc: nowIso,
      highWaterUtc: high,
      behindMinutes: rolledBack ? Math.ceil(behindMs / 60_000) : 0,
      businessDate: karachiToday(now),
      toleranceMinutes: CLOCK_TOLERANCE_MINUTES,
    };
  }

  /** Throws BLOCKED when the clock went back; used by every expiry-sensitive write (sales). */
  assertTrusted(now: Date): void {
    const s = this.status(now);
    if (s.state === 'rolled_back')
      throw new AppError(
        'BLOCKED',
        `The computer clock is ${s.behindMinutes} minutes behind the last recorded activity, so expiry dates cannot be checked safely. Sales are paused until an administrator checks the date and time.`,
      );
  }

  /**
   * An administrator confirms the PC clock is correct now. The high-water mark is reset to the
   * current time (the only path that can move it back) and the previous value is audited.
   */
  confirm(ctx: ActionContext, note: string): ClockStatus {
    transaction(this.db, () => {
      const previous = this.highWater();
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'clock.confirm',
        entityType: 'clock',
        summary: `Confirmed the computer clock is correct (${ctx.now.toISOString()})`,
        details: { previousHighWaterUtc: previous, confirmedNowUtc: ctx.now.toISOString(), note },
        at: ctx.now,
      });
      const iso = ctx.now.toISOString();
      run(
        this.db,
        `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        HIGH_WATER_KEY,
        iso,
        iso,
      );
    });
    return this.status(ctx.now);
  }
}
