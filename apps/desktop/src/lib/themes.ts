import type { Appearance, Theme } from '@pharmapro/contracts';

/**
 * Theme engine. A theme is a handful of token values; everything else (soft accent, hover,
 * borders, muted text, on-colour text) is DERIVED here, so custom colours always look consistent.
 * Guardrails: text colours are nudged until they reach WCAG AA (4.5:1) on the surface, the
 * accent until it reaches 3:1 (UI), and button text picks white or black by contrast.
 * Danger/warning colours are fixed per light/dark mode and never come from the theme.
 * Receipts are separate documents printed black on white; themes never reach them.
 */
type RGB = [number, number, number];
const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const hex = (c: number[]) =>
  `#${c
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const mix = (a: string, b: string, t: number) => {
  const x = rgb(a);
  const y = rgb(b);
  return hex(x.map((v, i) => v + (y[i]! - v) * t));
};
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};
/** Move `fg` towards black/white (whichever helps) until it reaches `min` against `bg`. */
function ensure(fg: string, bg: string, min: number) {
  const toward = lum(bg) > 0.4 ? '#000000' : '#ffffff';
  let c = fg;
  for (let i = 0; i < 24 && contrast(c, bg) < min; i++) c = mix(c, toward, 0.08);
  return c;
}
export const onColor = (bg: string) =>
  contrast('#ffffff', bg) >= contrast('#111111', bg) ? '#ffffff' : '#111111';

const base = {
  totalsStyle: 'gradient',
  radius: 24,
  density: 'comfortable',
  font: 'outfit',
} as const;

export const PRESETS: Theme[] = [
  {
    ...base,
    id: 'classic',
    name: 'Black & White',
    mode: 'light',
    canvas: '#f5f5f5',
    surface: '#ffffff',
    text: '#0a0a0a',
    muted: '#737373',
    hairline: '#e5e5e5',
    accent: '#0a0a0a',
    primary: '#0a0a0a',
    totalsFrom: '#f5f5f5',
    totalsTo: '#f5f5f5',
    totalsStyle: 'flat',
  },
  {
    ...base,
    id: 'sand',
    name: 'Sand',
    mode: 'light',
    canvas: '#f2f1ee',
    surface: '#ffffff',
    text: '#1c1917',
    muted: '#78716c',
    hairline: '#eeece8',
    accent: '#4d7c5f',
    primary: '#1c1917',
    totalsFrom: '#f5ede4',
    totalsTo: '#ede6da',
  },
  {
    ...base,
    id: 'mono',
    name: 'Mono',
    mode: 'light',
    canvas: '#f1f1f1',
    surface: '#ffffff',
    text: '#111111',
    muted: '#6b6b6b',
    hairline: '#ebebeb',
    accent: '#3a3a3a',
    primary: '#111111',
    totalsFrom: '#efefef',
    totalsTo: '#e6e6e6',
    totalsStyle: 'flat',
  },
  {
    ...base,
    id: 'ocean',
    name: 'Ocean',
    mode: 'light',
    canvas: '#eef1f2',
    surface: '#ffffff',
    text: '#162024',
    muted: '#5f6f74',
    hairline: '#e6ebec',
    accent: '#2f6f6a',
    primary: '#162024',
    totalsFrom: '#e3eeee',
    totalsTo: '#dde6ea',
  },
  {
    ...base,
    id: 'clay',
    name: 'Clay',
    mode: 'light',
    canvas: '#f3eee8',
    surface: '#ffffff',
    text: '#2a1d16',
    muted: '#7d6a5e',
    hairline: '#efe7df',
    accent: '#b4532a',
    primary: '#2a1d16',
    totalsFrom: '#f6e7da',
    totalsTo: '#efdccb',
  },
  {
    ...base,
    id: 'forest',
    name: 'Forest',
    mode: 'light',
    canvas: '#edf0ec',
    surface: '#ffffff',
    text: '#18211b',
    muted: '#66736a',
    hairline: '#e5eae4',
    accent: '#2d5a3d',
    primary: '#18211b',
    totalsFrom: '#e5ede4',
    totalsTo: '#dce5dc',
  },
  {
    ...base,
    id: 'midnight',
    name: 'Midnight',
    mode: 'dark',
    canvas: '#111110',
    surface: '#1a1a19',
    text: '#ededec',
    muted: '#a3a3a0',
    hairline: '#2a2a28',
    accent: '#8fbf9f',
    primary: '#ededec',
    totalsFrom: '#2a2620',
    totalsTo: '#24221d',
  },
  {
    ...base,
    id: 'graphite',
    name: 'Graphite',
    mode: 'dark',
    canvas: '#141516',
    surface: '#1d1f21',
    text: '#e9eaeb',
    muted: '#9fa4a8',
    hairline: '#2c2f32',
    accent: '#5fb3aa',
    primary: '#e9eaeb',
    totalsFrom: '#1f2a2a',
    totalsTo: '#222628',
  },
];
export const DEFAULT_THEME = PRESETS[0]!; // Black & White

/** Problems the guardrails could not fully fix (shown as a small warning). */
export function themeWarnings(t: Theme): string[] {
  const w: string[] = [];
  if (contrast(t.text, t.surface) < 4.5) w.push('Text is hard to read on cards.');
  if (contrast(t.accent, t.surface) < 3)
    w.push('The accent is faint against cards; it was darkened.');
  if (contrast(t.primary, t.canvas) < 3)
    w.push('Buttons and the sidebar blend into the background.');
  return w;
}

/** Monochrome = accent with no hue (r = g = b): no colour tint anywhere, status in black/grey. */
const isGrey = (h: string) => {
  const [r, g, b] = rgb(h);
  return Math.max(r, g, b) - Math.min(r, g, b) <= 6;
};

export function themeVars(t: Theme): Record<string, string> {
  const dark = t.mode === 'dark';
  const mono = !dark && isGrey(t.accent);
  const ink = ensure(t.text, t.surface, 7);
  // Pure black-and-white themes: secondary text and lines are shades mixed from black and white.
  // Muted text must pass AA on cards AND on the page background (header, hints, footer).
  const subtle = ensure(ensure(t.muted, t.surface, 4.5), t.canvas, 4.5);
  const hairline =
    t.hairline.toLowerCase() === t.surface.toLowerCase()
      ? mix(t.text, t.surface, 0.88)
      : t.hairline;
  const accent = ensure(t.accent, t.surface, 3);
  const fonts = {
    outfit: "'Outfit Variable', 'Inter Variable', 'Segoe UI', system-ui, sans-serif",
    inter: "'Inter Variable', 'Segoe UI', system-ui, sans-serif",
    system: "'Segoe UI', system-ui, -apple-system, sans-serif",
  };
  const r = t.radius;
  return {
    '--font-sans': fonts[t.font],
    '--color-canvas': t.canvas,
    '--color-surface': t.surface,
    '--color-surface-muted': mix(t.surface, ink, dark ? 0.05 : 0.03),
    '--color-surface-sunken': mix(t.surface, ink, dark ? 0.08 : 0.055),
    '--color-line': hairline,
    '--color-line-strong': mix(hairline, ink, 0.1),
    '--color-ink': ink,
    '--color-ink-muted': mix(ink, subtle, 0.45),
    '--color-ink-subtle': subtle,
    '--color-ink-disabled': mix(subtle, t.surface, 0.4),
    '--color-night': t.primary,
    '--color-night-soft': mix(t.primary, t.surface, 0.14),
    '--color-on-night': onColor(t.primary),
    '--color-accent-50': mono ? '#f5f5f5' : mix(accent, t.surface, dark ? 0.88 : 0.93),
    '--color-accent-100': mono ? '#f0f0f0' : mix(accent, t.surface, dark ? 0.8 : 0.86),
    '--color-accent-200': mono ? '#e5e5e5' : mix(accent, t.surface, dark ? 0.65 : 0.7),
    '--color-accent-500': accent,
    '--color-accent-600': accent,
    '--color-accent-700': ensure(mix(accent, ink, 0.2), t.surface, 4.5),
    '--color-accent-800': ensure(mix(accent, ink, 0.4), t.surface, 4.5),
    '--color-sand-from': t.totalsFrom,
    '--color-sand-to': t.totalsStyle === 'flat' ? t.totalsFrom : t.totalsTo,
    '--color-on-sand': ensure(ink, t.totalsFrom, 7),
    // Status colours: fixed, readable in every theme.
    // Monochrome: success and warnings are black/grey text (icons carry the meaning); only
    // danger (out of stock, errors, destructive actions) stays red.
    '--color-ok-600': mono ? ink : dark ? '#4ade80' : '#16a34a',
    '--color-ok-700': mono ? ink : dark ? '#86efac' : '#15803d',
    '--color-warn-600': mono ? ink : dark ? '#fbbf24' : '#b45309',
    '--color-warn-700': mono ? ink : dark ? '#fcd34d' : '#b45309',
    '--color-danger-600': dark ? '#f87171' : '#dc2626',
    '--color-danger-700': dark ? '#fca5a5' : '#dc2626',
    '--radius-2xl': `${r}px`,
    '--radius-xl': `${Math.max(8, r - 4)}px`,
    '--radius-lg': `${Math.max(8, r - 8)}px`,
    '--radius-md': `${Math.min(12, r)}px`,
  };
}

/** Root font size scales the whole rem-based UI (row heights and text). */
const DENSITY = { compact: '15px', comfortable: '16px', large: '17.5px' } as const;
// v2: the default became Black & White; v1 caches (old default) are ignored, never migrated.
const CACHE = 'pharmapro.theme.v2';
const PERSONAL = (userId: string) => `pharmapro.theme.user.${userId}`;

export function applyThemeVars(t: Theme) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(themeVars(t))) root.style.setProperty(k, v);
  root.style.fontSize = DENSITY[t.density];
  root.dataset['theme'] = t.mode;
  // Cards the same colour as the background get a hairline outline so they stay visible.
  root.dataset['flat'] = t.canvas.toLowerCase() === t.surface.toLowerCase() ? 'true' : 'false';
  root.style.colorScheme = t.mode;
}

const read = (key: string): Theme | null => {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as Theme) : null;
  } catch {
    return null;
  }
};
const write = (key: string, t: Theme | null) => {
  try {
    if (t) localStorage.setItem(key, JSON.stringify(t));
    else localStorage.removeItem(key);
  } catch {
    /* cache only */
  }
};

/** Before first paint: last applied theme from the local cache (no flash). */
export function applyCachedTheme() {
  applyThemeVars(read(CACHE) ?? DEFAULT_THEME);
}

/** The pharmacy default, unless this user has a personal override the admin allows. */
export function resolveTheme(a: Appearance | null, userId: string | null): Theme {
  const pharmacy = a?.theme ?? DEFAULT_THEME;
  if (a?.allowPersonal && userId) return read(PERSONAL(userId)) ?? pharmacy;
  return pharmacy;
}

export function commitTheme(t: Theme) {
  applyThemeVars(t);
  write(CACHE, t);
}

export const personalTheme = {
  get: (userId: string) => read(PERSONAL(userId)),
  set: (userId: string, t: Theme | null) => write(PERSONAL(userId), t),
};
