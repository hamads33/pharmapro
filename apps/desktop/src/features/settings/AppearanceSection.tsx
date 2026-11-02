import { Check, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Theme } from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { useAppearance } from '../../lib/appearance';
import { useAuth } from '../../lib/auth';
import { cx } from '../../lib/cx';
import { DEFAULT_THEME, PRESETS, themeVars, themeWarnings } from '../../lib/themes';

const SWATCHES = [
  '#4d7c5f',
  '#2d5a3d',
  '#2f6f6a',
  '#1f5f7a',
  '#3d5a80',
  '#b4532a',
  '#9a6b2f',
  '#8a4f4f',
  '#57534e',
  '#1c1917',
];
const scoped = (t: Theme) => ({ ...themeVars(t), fontFamily: 'var(--font-sans)' }) as CSSProperties;

/** A miniature Sale screen drawn with the theme's own tokens. */
function MiniSale({ t, large }: { t: Theme; large?: boolean }) {
  return (
    <div
      style={scoped(t)}
      className={cx('flex gap-1.5 rounded-xl bg-canvas p-1.5', large ? 'h-56' : 'h-24')}
      aria-hidden
    >
      <div className={cx('rounded-lg bg-night', large ? 'w-7' : 'w-4')}>
        <div className="mx-auto mt-1.5 size-2.5 rounded-sm bg-on-night" />
      </div>
      <div className="flex flex-1 flex-col gap-1.5">
        <div className="h-3 rounded-md bg-surface" />
        <div className="flex-1 rounded-lg bg-surface p-1.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className={cx(
                'mb-1 flex items-center gap-1 rounded px-1 py-0.5',
                i === 1 && 'bg-accent-100 shadow-[inset_2px_0_0_var(--color-accent-600)]',
              )}
            >
              <span className="size-2 rounded-full bg-surface-sunken" />
              <span className="h-1.5 flex-1 rounded bg-ink/70" />
              <span className="h-1.5 w-4 rounded bg-ink-subtle/60" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex w-[38%] flex-col gap-1.5">
        <div className="flex-1 rounded-lg bg-surface p-1.5">
          <div className="h-1.5 w-2/3 rounded bg-ink/70" />
          <div className="mt-1 h-1.5 w-1/2 rounded bg-ink-subtle/50" />
        </div>
        <div className="rounded-lg bg-[linear-gradient(135deg,var(--color-sand-from),var(--color-sand-to))] p-1.5">
          <div className={cx('rounded bg-on-sand/80', large ? 'h-3 w-3/4' : 'h-2 w-2/3')} />
        </div>
        <div className={cx('rounded-md bg-night', large ? 'h-5' : 'h-3')} />
      </div>
    </div>
  );
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (v: T) => void;
  disabled: boolean;
}) {
  return (
    <div>
      <p className="mb-1.5 text-sm text-ink-subtle">{label}</p>
      <div
        role="radiogroup"
        aria-label={label}
        className="inline-flex rounded-full border border-line-strong bg-surface p-1"
      >
        {options.map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={value === v}
            disabled={disabled}
            onClick={() => onChange(v)}
            className={cx(
              'h-8 rounded-full px-3.5 text-sm transition-colors duration-150 disabled:cursor-not-allowed',
              value === v ? 'bg-night text-on-night' : 'text-ink-muted hover:text-ink',
            )}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Settings › Appearance: presets, customisation, custom themes, live preview. */
export function AppearanceSection() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const { appearance, theme, save, setPersonal, preview, userId } = useAppearance();
  const [draft, setDraft] = useState<Theme>(theme);
  const [name, setName] = useState('');
  const personalAllowed = !!appearance?.allowPersonal;
  const canEdit = isAdmin || personalAllowed;
  const custom = appearance?.custom ?? [];

  // Follow the saved theme when it changes elsewhere (adjusting state during render).
  const [base, setBase] = useState(theme);
  if (base !== theme) {
    setBase(theme);
    setDraft(theme);
  }
  useEffect(() => () => preview(null), [preview]);

  const update = (t: Theme) => {
    setDraft(t);
    preview(t);
  };
  const persist = async (t: Theme, extra?: { custom?: Theme[]; allowPersonal?: boolean }) => {
    if (isAdmin) {
      const r = await save({
        theme: t,
        custom: extra?.custom ?? custom,
        allowPersonal: extra?.allowPersonal ?? personalAllowed,
      });
      toast(
        r.ok ? 'ok' : 'warn',
        r.ok ? `Appearance set to ${t.name}` : (r.message ?? 'Not saved'),
      );
    } else if (personalAllowed && userId) {
      setPersonal(t);
      toast('ok', `Your appearance: ${t.name}`);
    }
  };
  const warnings = themeWarnings(draft);
  const all = [...PRESETS, ...custom];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_17rem] gap-4">
      <div className="space-y-4">
        <section className="rounded-[24px] bg-surface p-6">
          <h2 className="text-lg font-normal text-ink">Theme</h2>
          <p className="text-sm text-ink-subtle">
            {isAdmin
              ? 'Click a theme to apply it to every computer of this pharmacy.'
              : personalAllowed
                ? 'Choose a theme for yourself. The pharmacy default applies otherwise.'
                : 'Your administrator chooses the appearance of this pharmacy.'}
          </p>
          <ul className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
            {all.map((t) => {
              const active = draft.id === t.id;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    disabled={!canEdit}
                    aria-pressed={active}
                    onClick={() => {
                      update(t);
                      void persist(t);
                    }}
                    className={cx(
                      'w-full rounded-[18px] p-2 text-left transition-colors duration-150 disabled:cursor-default',
                      active ? 'bg-accent-100' : 'hover:bg-surface-muted',
                    )}
                  >
                    <MiniSale t={t} />
                    <span className="mt-1.5 flex items-center justify-between px-1 text-sm text-ink">
                      {t.name}
                      {active && <Check aria-hidden className="size-4 text-accent-700" />}
                    </span>
                    <span className="px-1 text-[13px] text-ink-subtle">
                      {t.mode === 'dark' ? 'Dark' : 'Light'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {canEdit && (
          <section className="space-y-5 rounded-[24px] bg-surface p-6">
            <h2 className="text-lg font-normal text-ink">Customise</h2>
            <div>
              <p className="mb-1.5 text-sm text-ink-subtle">Accent colour</p>
              <div className="flex flex-wrap items-center gap-2">
                {SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Accent ${c}`}
                    aria-pressed={draft.accent === c}
                    onClick={() =>
                      update({ ...draft, id: 'custom-draft', name: 'Custom', accent: c })
                    }
                    className="size-8 rounded-full ring-offset-2 ring-offset-surface aria-pressed:ring-2 aria-pressed:ring-ink"
                    style={{ background: c }}
                  />
                ))}
                <label className="ml-1 inline-flex items-center gap-2 text-sm text-ink-subtle">
                  <input
                    type="color"
                    value={draft.accent}
                    onChange={(e) =>
                      update({
                        ...draft,
                        id: 'custom-draft',
                        name: 'Custom',
                        accent: e.target.value.toLowerCase(),
                      })
                    }
                    className="size-8 cursor-pointer rounded-full border-0 bg-transparent"
                    aria-label="Custom accent colour"
                  />
                  <span className="tabular">{draft.accent}</span>
                </label>
              </div>
            </div>
            <div className="flex flex-wrap gap-5">
              <Segmented
                label="Corners"
                value={draft.radius}
                disabled={!canEdit}
                options={[
                  [8, 'Sharp'],
                  [16, 'Soft'],
                  [24, 'Round'],
                ]}
                onChange={(radius) =>
                  update({ ...draft, id: 'custom-draft', name: 'Custom', radius })
                }
              />
              <Segmented
                label="Density"
                value={draft.density}
                disabled={!canEdit}
                options={[
                  ['compact', 'Compact'],
                  ['comfortable', 'Comfortable'],
                  ['large', 'Large'],
                ]}
                onChange={(density) =>
                  update({ ...draft, id: 'custom-draft', name: 'Custom', density })
                }
              />
              <Segmented
                label="Font"
                value={draft.font}
                disabled={!canEdit}
                options={[
                  ['outfit', 'Outfit'],
                  ['inter', 'Inter'],
                  ['system', 'System'],
                ]}
                onChange={(font) => update({ ...draft, id: 'custom-draft', name: 'Custom', font })}
              />
              <Segmented
                label="Total card"
                value={draft.totalsStyle}
                disabled={!canEdit}
                options={[
                  ['gradient', 'Gradient'],
                  ['flat', 'Flat'],
                ]}
                onChange={(totalsStyle) =>
                  update({ ...draft, id: 'custom-draft', name: 'Custom', totalsStyle })
                }
              />
            </div>
            {warnings.length > 0 && (
              <Notice tone="warning" title="Readability">
                {warnings.join(' ')}
              </Notice>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col text-sm text-ink-subtle">
                Name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Counter evening"
                  maxLength={40}
                  className="mt-1 h-10 w-56 rounded-full border border-line-strong bg-surface px-4 text-sm text-ink focus:border-ink focus:ring-2 focus:ring-ink/15 focus:outline-none"
                />
              </label>
              {isAdmin && (
                <Button
                  variant="secondary"
                  disabled={!name.trim()}
                  onClick={() => {
                    const t = {
                      ...draft,
                      id: `custom-${Date.now().toString(36)}`,
                      name: name.trim(),
                    };
                    setName('');
                    void persist(t, { custom: [...custom.filter((c) => c.name !== t.name), t] });
                  }}
                >
                  Save as custom theme
                </Button>
              )}
              <Button variant="primary" onClick={() => void persist(draft)}>
                {isAdmin ? 'Apply to pharmacy' : 'Use for me'}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (isAdmin) {
                    update(DEFAULT_THEME);
                    void persist(DEFAULT_THEME);
                  } else {
                    setPersonal(null);
                  }
                }}
              >
                {isAdmin ? 'Reset to default' : 'Follow the pharmacy'}
              </Button>
            </div>
          </section>
        )}

        {isAdmin && (
          <section className="space-y-3 rounded-[24px] bg-surface p-6">
            <label className="flex items-center gap-3 text-sm text-ink">
              <input
                type="checkbox"
                checked={personalAllowed}
                onChange={(e) => void persist(theme, { allowPersonal: e.target.checked })}
                className="size-4 accent-[var(--color-accent-600)]"
              />
              Let each user choose their own theme on this computer
            </label>
            {custom.length > 0 && (
              <ul className="divide-y divide-line">
                {custom.map((c) => (
                  <li key={c.id} className="flex items-center justify-between py-2 text-sm">
                    <span className="text-ink">{c.name}</span>
                    <button
                      type="button"
                      aria-label={`Delete ${c.name}`}
                      onClick={() =>
                        void persist(theme.id === c.id ? DEFAULT_THEME : theme, {
                          custom: custom.filter((x) => x.id !== c.id),
                        })
                      }
                      className="flex size-8 items-center justify-center rounded-full text-ink-disabled hover:text-danger-600"
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <aside
        aria-label="Live preview"
        className="sticky top-0 self-start rounded-[24px] bg-surface p-4"
      >
        <p className="mb-2 text-sm text-ink-subtle">Live preview</p>
        <MiniSale t={draft} large />
        <p className="mt-3 text-sm text-ink">{draft.name}</p>
        <p className="text-[13px] text-ink-subtle">Receipts always print black on white.</p>
      </aside>
    </div>
  );
}
