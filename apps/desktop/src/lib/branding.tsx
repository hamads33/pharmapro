import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Branding } from '@pharmapro/contracts';
import { call } from './bridge';

/**
 * The pharmacy's own look (Settings › Branding): its name, logo and brand colour replace the
 * PharmaPro defaults across the app. The colour becomes the whole accent scale; if it is too
 * light for readable text on white, it is darkened until it meets WCAG AA (4.5:1).
 */
const EMPTY: Branding = { appName: null, accentHex: null, logo: null, tagline: null };
const Ctx = createContext<{ branding: Branding; reload: () => void }>({
  branding: EMPTY,
  reload: () => {},
});

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c: number[]) =>
  `#${c
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i]! - v) * t);
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrastOnWhite = (c: number[]) => 1.05 / (lum(c) + 0.05);

/** Accent shades from one brand colour (600 = text/active colour, AA on white). */
export function accentScale(hex: string): Record<string, string> {
  let base: number[] = rgb(hex);
  for (let i = 0; i < 20 && contrastOnWhite(base) < 4.5; i++) base = mix(base, [0, 0, 0], 0.08);
  const white = [255, 255, 255];
  const black = [0, 0, 0];
  return {
    '50': hexOf(mix(base, white, 0.93)),
    '100': hexOf(mix(base, white, 0.85)),
    '200': hexOf(mix(base, white, 0.68)),
    '500': hexOf(mix(base, white, 0.22)),
    '600': hexOf(base),
    '700': hexOf(mix(base, black, 0.18)),
    '800': hexOf(mix(base, black, 0.34)),
  };
}

export function applyAccent(hex: string | null) {
  const root = document.documentElement;
  for (const k of ['50', '100', '200', '500', '600', '700', '800'])
    root.style.removeProperty(`--color-accent-${k}`);
  if (!hex) return;
  for (const [k, v] of Object.entries(accentScale(hex)))
    root.style.setProperty(`--color-accent-${k}`, v);
}

export function BrandingProvider({ children }: { children: ReactNode }) {
  const [branding, setBranding] = useState<Branding>(EMPTY);
  const reload = useCallback(() => {
    void call('getBranding').then((r) => {
      if (!r.ok) return;
      setBranding(r.data);
      applyAccent(r.data.accentHex);
      if (r.data.appName) document.title = r.data.appName;
    });
  }, []);
  useEffect(reload, [reload]);
  return <Ctx.Provider value={{ branding, reload }}>{children}</Ctx.Provider>;
}

export const useBranding = () => useContext(Ctx);
