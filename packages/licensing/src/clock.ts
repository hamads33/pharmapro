/**
 * Clock guard for offline licence checks. A pharmacy PC's clock is not trustworthy, but it can
 * only be used to EXTEND a licence by moving it backwards. The desktop keeps a high-water mark
 * (the latest time it has ever seen: its own clock, signed server times and the business
 * records' clock guard) and evaluates the licence at max(system clock, high-water). Moving the
 * clock back therefore never brings an expired licence back to life; moving it forward only
 * brings expiry closer, which hurts nobody but the person doing it.
 */
export const CLOCK_ROLLBACK_TOLERANCE_MS = 60 * 60_000;

export function trustedNow(
  systemNow: Date,
  highWater: Date | null,
): { now: Date; rollbackDetected: boolean } {
  if (!highWater || systemNow.getTime() >= highWater.getTime())
    return { now: systemNow, rollbackDetected: false };
  return {
    now: highWater,
    rollbackDetected: highWater.getTime() - systemNow.getTime() > CLOCK_ROLLBACK_TOLERANCE_MS,
  };
}
