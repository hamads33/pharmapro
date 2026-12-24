import { z } from 'zod';
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const ReminderSettings = z
  .object({
    revision: z.number().int().nonnegative(),
    enabled: z.boolean(),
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
export const NotificationCenter = z.object({
  settings: ReminderSettings,
  today: z.string(),
  due: z.array(z.object({ key: z.string(), title: z.string(), when: z.string() })),
  batches: z.array(z.object({ name: z.string(), batch: z.string(), expiry: z.string() })),
  total: z.number(),
});
