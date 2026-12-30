import { useRef, useState } from 'react';
import { inputClass } from '../../components/form';
import { useIpcQuery } from '../../lib/useIpcQuery';
import data from './other-products.json';
import { autoPlural } from './productForm';
export type Preset = {
  key: string;
  label: string;
  group: string;
  aliases: string[];
  suggestedUnit: string;
  otherSuggestions: string[];
  art: string;
  packageArt: Record<string, string | undefined>;
};
export const presets: Preset[] = data;
export const units = [
  'Piece',
  'Bottle',
  'Can',
  'Packet',
  'Pack',
  'Pouch',
  'Stick',
  'Bar',
  'Strip',
  'Tube',
  'Jar',
  'Bag',
  'Tin',
  'Roll',
  'Pair',
  'Box',
  'Carton',
];
const norm = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[-\s/]+/g, ' ');
export function matches(text: string, custom: string[] = []) {
  const q = norm(text);
  const general = presets.find((p) => p.key === 'other-custom')!;
  const items = presets.filter(
    (p) =>
      p !== general &&
      [
        p.label,
        autoPlural(p.label),
        p.group,
        ...p.aliases,
        ...(p.group === 'Makeup' ? ['cosmetics'] : []),
      ].some((a) => norm(a).includes(q)),
  );
  for (const label of custom)
    if (
      norm(label).includes(q) &&
      !presets.some((p) => norm(p.label) === norm(label)) &&
      !items.some((p) => norm(p.label) === norm(label))
    )
      items.push({ ...general, label, group: 'Saved types', aliases: [] });
  return [...items, general];
}
export function RetailPicker({
  value,
  type,
  change,
  choose,
}: {
  value: string;
  type: (s: string) => void;
  change: (s: string) => void;
  choose: (p: Preset) => void;
}) {
  const custom = useIpcQuery('listRetailTypes', {});
  const [open, show] = useState(false),
    [index, highlight] = useState(-1);
  const ref = useRef<HTMLInputElement>(null);
  const initial = useRef(value);
  const rows = matches(value, custom.data ?? []);
  function pick(p: Preset) {
    show(false);
    highlight(-1);
    choose(p);
    if (p.label === 'Other / Custom') requestAnimationFrame(() => ref.current?.select());
  }
  function finish() {
    const exact = rows.find((p) =>
      [p.label, autoPlural(p.label), ...p.aliases].some((a) => norm(a) === norm(value)),
    );
    if (exact && value.trim() && initial.current !== value) pick(exact);
    else change(value.trim());
    show(false);
  }
  return (
    <div className="relative col-span-2">
      <label className="text-[13px] font-medium text-ink-muted" htmlFor="retail-type">
        Product type
      </label>
      <input
        id="retail-type"
        role="combobox"
        aria-expanded={open}
        aria-controls="type-list"
        aria-autocomplete="list"
        aria-activedescendant={open && index >= 0 ? 'choice-' + index : undefined}
        autoComplete="off"
        maxLength={80}
        placeholder="Search or type your own"
        className={inputClass(false, 'mt-1')}
        ref={ref}
        value={value}
        onFocus={(ev) => {
          initial.current = value;
          ev.target.select();
          show(true);
          highlight(-1);
        }}
        onClick={() => show(true)}
        onChange={(ev) => {
          type(ev.target.value);
          highlight(-1);
          show(true);
        }}
        onBlur={() => {
          if (open) finish();
        }}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape' && open) {
            ev.preventDefault();
            ev.stopPropagation();
            show(false);
            highlight(-1);
          }
          if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
            ev.preventDefault();
            show(true);
            const next =
              ev.key === 'ArrowDown'
                ? Math.min(rows.length - 1, index + 1)
                : index <= 0
                  ? rows.length - 1
                  : index - 1;
            highlight(next);
            requestAnimationFrame(() =>
              document.getElementById('choice-' + next)?.scrollIntoView({ block: 'nearest' }),
            );
          }
          if (open && (ev.key === 'Enter' || ev.key === 'Tab')) {
            if (ev.key === 'Enter') ev.preventDefault();
            if (rows[index]) pick(rows[index]);
            else finish();
          }
        }}
      />
      {open && (
        <div
          role="listbox"
          id="type-list"
          className="absolute left-0 z-30 mt-1 max-h-60 w-80 overflow-auto rounded-xl border border-line bg-surface p-1 shadow-lg"
        >
          {rows.map((p, i) => (
            <div key={p.group + p.label}>
              {p.group !== rows[i - 1]?.group && (
                <div className="px-3 py-1 text-xs font-semibold text-ink-subtle">{p.group}</div>
              )}
              <div
                id={'choice-' + i}
                role="option"
                aria-selected={index === i}
                className={
                  'cursor-pointer rounded-lg px-3 py-1.5 text-sm hover:bg-surface-muted ' +
                  (index === i ? 'bg-surface-muted' : '')
                }
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={() => pick(p)}
              >
                {p.label}
                <span className="ml-2 text-xs text-ink-subtle">
                  {p.aliases.slice(0, 2).join(' · ')}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
