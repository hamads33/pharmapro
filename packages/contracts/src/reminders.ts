import { z } from 'zod';
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const ReminderSettings = z
  .object({
    revision: z.number().int().nonnegative(),
    enabled: z.boolean(),
    window: z
      .discriminatedUnion('mode', [
        z
          .object({
            mode: z.literal('months'),
            months: z.number().multipleOf(0.5).min(0.5).max(24),
          })
          .strict(),
        z.object({ mode: z.literal('date'), date: z.iso.date() }).strict(),
      ])
      .optional(),
    days: z.number().int().min(1).max(730),
    time,
    custom: z
      .array(
        z
          .object({
            id: z.uuid(),
            title: z.string().trim().min(1).max(120),
            date: z.iso.date(),
            time,
            repeat: z.enum(['once', 'daily', 'weekly']),
            enabled: z.boolean(),
          })
          .strict(),
      )
      .max(50),
  })
  .strict()
  .refine((s) => new Set(s.custom.map((r) => r.id)).size === s.custom.length);
export type ReminderSettings = z.infer<typeof ReminderSettings>;

// The last day of the target month is the ceiling, so Jan 31 + 1 month stays in February.
export function expiryCutoff(
  today: string,
  s: {
    days: number;
    window?: { mode: 'months'; months: number } | { mode: 'date'; date: string } | undefined;
  },
) {
  if (s.window?.mode === 'date') return s.window.date;
  const end = new Date(today + 'T00:00:00Z');
  if (s.window?.mode === 'months') {
    const day = end.getUTCDate();
    const wholeMonths = Math.floor(s.window.months);
    end.setUTCMonth(end.getUTCMonth() + wholeMonths + 1, 0);
    end.setUTCDate(Math.min(day, end.getUTCDate()));
    if (s.window.months !== wholeMonths) end.setUTCDate(end.getUTCDate() + 15);
  } else end.setUTCDate(end.getUTCDate() + s.days);
  return end.toISOString().slice(0, 10);
}
export const NotificationCenter = z.object({
  settings: ReminderSettings,
  today: z.string(),
  due: z.array(z.object({ key: z.string(), title: z.string(), when: z.string() })),
  batches: z.array(z.object({ name: z.string(), batch: z.string(), expiry: z.string() })),
  total: z.number(),
});
