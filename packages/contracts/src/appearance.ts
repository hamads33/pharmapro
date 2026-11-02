import { z } from 'zod';

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #4d7c5f');

/** One theme: token values only (applied as CSS variables). */
export const Theme = z
  .object({
    id: z.string().min(1).max(60),
    name: z.string().trim().min(1).max(40),
    mode: z.enum(['light', 'dark']),
    canvas: Hex,
    surface: Hex,
    text: Hex,
    muted: Hex,
    hairline: Hex,
    accent: Hex,
    primary: Hex,
    totalsFrom: Hex,
    totalsTo: Hex,
    totalsStyle: z.enum(['gradient', 'flat']),
    radius: z.union([z.literal(8), z.literal(16), z.literal(24)]),
    density: z.enum(['compact', 'comfortable', 'large']),
    font: z.enum(['outfit', 'inter', 'system']),
  })
  .strict();
export type Theme = z.infer<typeof Theme>;

/** Pharmacy-wide appearance (Settings › Appearance). Danger/warning colours are never themed. */
export const Appearance = z
  .object({
    theme: Theme,
    custom: z.array(Theme).max(20),
    allowPersonal: z.boolean(),
  })
  .strict();
export type Appearance = z.infer<typeof Appearance>;

export const AppearanceState = z.object({ appearance: Appearance.nullable() });
export type AppearanceState = z.infer<typeof AppearanceState>;
