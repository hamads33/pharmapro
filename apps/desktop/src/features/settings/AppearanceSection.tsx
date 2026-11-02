import { Monitor, Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { cx } from '../../lib/cx';
import { readTheme, saveTheme } from '../../lib/theme';
import type { ThemeChoice } from '../../lib/theme';

const OPTIONS: Array<{ id: ThemeChoice; label: string; icon: typeof Sun }> = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'Match Windows', icon: Monitor },
];

/** Settings › Branding: light / dark appearance for this computer. */
export function AppearanceSection() {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  return (
    <section className="rounded-2xl bg-surface p-5 shadow-md">
      <h2 className="text-base font-semibold text-ink">Appearance</h2>
      <p className="mt-1 text-sm text-ink-muted">Applies to this computer only.</p>
      <div
        role="radiogroup"
        aria-label="Appearance"
        className="mt-3 inline-flex rounded-lg bg-surface-sunken p-1"
      >
        {OPTIONS.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={choice === o.id}
            onClick={() => {
              setChoice(o.id);
              saveTheme(o.id);
            }}
            className={cx(
              'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm transition-colors duration-150',
              choice === o.id
                ? 'bg-surface font-medium text-ink shadow-sm'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            <o.icon aria-hidden className="size-4 stroke-[1.75]" />
            {o.label}
          </button>
        ))}
      </div>
    </section>
  );
}
