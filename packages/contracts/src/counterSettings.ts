import { z } from 'zod';
const rack = z.string().trim().min(1).max(40);
const format = z.object({
  prefix: z
    .string()
    .trim()
    .max(12)
    .regex(/^[a-zA-Z0-9]*$/)
    .toUpperCase(),
  separator: z.enum(['-', '/', '']),
  digits: z.number().int().min(1).max(9),
  includeYear: z.boolean(),
});
const next = z.number().int().positive().safe();
export const CounterSettings = z.object({
  racks: z.array(z.object({ name: z.string(), count: z.number() })),
  pins: z.array(z.object({ id: z.string(), name: z.string() })),
  numbering: format.extend({ nextNumber: next, year: z.string() }),
});
export const CounterChange = z.discriminatedUnion('kind', [
  format.extend({ kind: z.literal('number'), nextNumber: next.max(999999999), expectedNext: next }),
  z.object({ kind: z.literal('rack'), name: rack, previous: rack.optional() }),
  z.object({ kind: z.literal('remove'), name: rack }),
  z.object({ kind: z.literal('pins'), ids: z.array(z.string().uuid()).max(6) }),
]);
export type CounterSettings = z.infer<typeof CounterSettings>;
export type CounterChange = z.infer<typeof CounterChange>;
export function formatReceiptNumber(n: CounterSettings['numbering'], isReturn = false) {
  return [
    n.prefix,
    n.includeYear ? n.year : '',
    (isReturn ? 'R' : '') + String(n.nextNumber).padStart(n.digits, '0'),
  ]
    .filter(Boolean)
    .join(n.separator);
}
