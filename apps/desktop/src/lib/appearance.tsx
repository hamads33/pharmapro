import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Appearance, Theme } from '@pharmapro/contracts';
import { call } from './bridge';
import { personalTheme, resolveTheme, commitTheme } from './themes';

interface Ctx {
  appearance: Appearance | null;
  theme: Theme;
  userId: string | null;
  setUserId: (id: string | null) => void;
  /** Administrator: save the pharmacy default (and custom themes). */
  save: (a: Appearance) => Promise<{ ok: boolean; message?: string }>;
  /** This user's override (only when the pharmacy allows it); null = follow the pharmacy. */
  setPersonal: (t: Theme | null) => void;
  /** Live preview while editing; null ends it. */
  preview: (t: Theme | null) => void;
}
const AppearanceCtx = createContext<Ctx | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState<Appearance | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<Theme | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    void call('getAppearance').then((r) => {
      if (r.ok) setAppearance(r.data.appearance);
    });
  }, []);

  // tick re-reads the personal override after it changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const theme = useMemo(() => resolveTheme(appearance, userId), [appearance, userId, tick]);
  const shown = previewing ?? theme;
  useEffect(() => commitTheme(shown), [shown]);

  const save = useCallback(async (a: Appearance) => {
    const r = await call('saveAppearance', a);
    if (!r.ok) return { ok: false, message: r.error.message };
    setAppearance(r.data.appearance);
    setPreviewing(null);
    return { ok: true };
  }, []);
  const setPersonal = useCallback(
    (t: Theme | null) => {
      if (!userId) return;
      personalTheme.set(userId, t);
      setPreviewing(null);
      setTick((n) => n + 1);
    },
    [userId],
  );

  return (
    <AppearanceCtx.Provider
      value={{ appearance, theme, userId, setUserId, save, setPersonal, preview: setPreviewing }}
    >
      {children}
    </AppearanceCtx.Provider>
  );
}

export function useAppearance(): Ctx {
  const c = useContext(AppearanceCtx);
  if (!c) throw new Error('AppearanceProvider missing');
  return c;
}
