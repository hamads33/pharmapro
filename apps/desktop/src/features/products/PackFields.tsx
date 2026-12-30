import { units as supportedUnits } from './Retail';
import { useState, useRef } from 'react';
import { formatPaisa, paisa } from '@pharmapro/domain';
import { TextField, inputClass } from '../../components/form';
import { Button } from '../../components/Button';
import { newId } from '../../lib/ids';
import { suggestPrice, autoPlural } from './productForm';
import type { ProductForm, UnitRow } from './productForm';

export function PackFields({
  form: f,
  stock,
  receiving,
  other,
  suggestions,
  rename,
  change,
  replace,
  errors,
  clear,
  custom,
  size,
  setSize,
}: {
  form: ProductForm;
  receiving: boolean;
  stock: (prices: React.ReactNode) => React.ReactNode;
  other: boolean;
  suggestions: string[];
  rename: (label: string, confirm?: boolean) => void;
  change: (patch: Partial<ProductForm>) => void;
  replace: (labels: string[]) => void;
  errors: Record<string, string>;
  clear: (key: string) => void;
  custom: () => void;
  size: string;
  setSize: (value: string) => void;
}) {
  const original = useRef('');
  const [outer, setOuter] = useState('');
  const base = f.units[0];
  const oral = !other && ['Tablet', 'Capsule'].includes(f.dosageForm);
  const injection = !other && f.dosageForm === 'Injection';
  const simple = !oral && !injection && !other;
  const choices = other
    ? [...new Set([...suggestions, 'Piece', 'Bottle', 'Can', 'Packet', 'Tube', 'Jar', 'Other'])]
    : injection
      ? ['Vial', 'Ampoule', 'Prefilled syringe', 'Other']
      : oral
        ? []
        : ['Bottle', 'Tube', 'Piece', 'Packet', 'Other'];
  const strips = oral && f.units[1]?.label === 'Strip';
  const nested = strips && f.units.length === 3;
  function patch(index: number, values: Partial<UnitRow>) {
    const units = f.units.map((u, i) => (i === index ? { ...u, ...values } : u));
    change({
      units,
      ...(index === 0 && values.label !== undefined
        ? { baseUnitPlural: autoPlural(values.label) }
        : {}),
    });
  }
  function count(i: number, value: string) {
    const units = f.units.map((u) => ({ ...u }));
    if (nested && i === 2) setOuter(value);
    else units[i]!.factor = value;
    if (nested) {
      const boxes = i === 2 ? value : outer;
      const per = units[1]!.factor;
      units[2]!.factor =
        /^[1-9]\d*$/.test(boxes) && Number(boxes) > 1 && /^[1-9]\d*$/.test(per)
          ? String(Number(boxes) * Number(per))
          : '';
    }
    change({ units });
    clear('units.' + i + '.baseUnitsPerUnit');
    if (nested) clear('units.2.baseUnitsPerUnit');
  }
  function add(label: string) {
    change({
      units: [
        ...f.units,
        { id: newId(), label, factor: '', price: '', sellable: !other, inUse: false },
      ],
    });
  }
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">
        {injection
          ? 'What is the individual container?'
          : oral
            ? 'How is it packed?'
            : 'How do you sell it?'}
      </h3>
      <div className={simple ? 'hidden' : 'flex flex-wrap gap-2'}>
        {oral ? (
          <>
            {['Loose', 'In strips', 'Direct box'].map((name, i) => (
              <Button
                key={name}
                size="sm"
                variant={
                  (
                    i === 0
                      ? f.units.length === 1
                      : i === 1
                        ? strips
                        : !strips && f.units.length === 2
                  )
                    ? 'primary'
                    : 'secondary'
                }
                onClick={() =>
                  replace(i === 0 ? [f.dosageForm] : [f.dosageForm, i === 1 ? 'Strip' : 'Box'])
                }
              >
                {name}
              </Button>
            ))}
          </>
        ) : (
          choices.map((label) => (
            <Button
              key={label}
              size="sm"
              variant={base && label === base.label ? 'primary' : 'secondary'}
              onClick={() =>
                other
                  ? rename(label === 'Other' ? '' : label)
                  : replace([label === 'Other' ? '' : label])
              }
            >
              {label}
            </Button>
          ))
        )}
      </div>
      {base && (
        <>
          <div className="grid grid-cols-3 gap-3">
            {simple && base.label && (
              <TextField
                label={base.label + ' size (optional)'}
                value={size}
                onChange={setSize}
                placeholder="As printed"
              />
            )}
            {!oral && (
              <TextField
                label="Selling unit"
                list="retail-units"
                placeholder="Type a custom unit"
                maxLength={20}
                value={base.label}
                onFocus={() => {
                  original.current = base.label;
                }}
                onBlur={() => {
                  if (
                    other &&
                    original.current !== base.label &&
                    base.label.trim() &&
                    (base.price || f.barcodes.length || f.units.length > 1 || receiving)
                  ) {
                    const next = base.label;
                    patch(0, { label: original.current });
                    rename(next, true);
                  }
                }}
                onChange={(v) => {
                  patch(0, { label: v });
                  clear('units.0.label');
                }}
                error={errors['units.0.label']}
              />
            )}
            <datalist id="retail-units">
              {[...new Set([...suggestions, ...supportedUnits])].map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            {other && f.units[1] && (
              <TextField
                label="Larger pack"
                list="retail-units"
                error={errors['units.1.label']}
                value={f.units[1].label}
                onChange={(label) => patch(1, { label })}
                maxLength={20}
              />
            )}
            {f.units.slice(1).map((u, j) => {
              const i = j + 1;
              const v = nested && i === 2 ? outer : u.factor;
              return (
                <TextField
                  key={u.id}
                  label={
                    nested && i === 2 ? 'Strips per box' : f.baseUnitPlural + ' per ' + u.label
                  }
                  value={v}
                  onChange={(v) => count(i, v)}
                  error={
                    v && (!/^[1-9]\d*$/.test(v) || Number(v) < 2)
                      ? 'Enter a whole number above one'
                      : errors['units.' + i + '.baseUnitsPerUnit']
                  }
                />
              );
            })}
          </div>
          {((strips && !nested) || f.units.length === 1) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                add(other ? (base.label.toLowerCase() === 'carton' ? 'Case' : 'Carton') : 'Box')
              }
            >
              {other ? '+ Add larger pack' : '+ Also sell a box'}
            </Button>
          )}
          {f.units.length > 1 && (
            <div className="rounded-lg bg-surface-muted px-2 py-1 text-sm font-medium">
              {f.units
                .slice()
                .reverse()
                .map((u, i) =>
                  i === 0
                    ? '1 ' + u.label
                    : (nested && i === 1 ? outer || '?' : f.units.at(-1)?.factor || '?') +
                      ' ' +
                      autoPlural(u.label),
                )
                .join(' = ')}
            </div>
          )}
          {f.units.length > 1 && (
            <div className="flex items-center gap-2 text-sm">
              {other && f.units[1] && (
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label="Sell larger pack"
                    checked={f.units[1].sellable}
                    onChange={(ev) => {
                      patch(1, { sellable: ev.target.checked });
                      if (!ev.target.checked) change({ defaultUnitId: base.id });
                    }}
                  />
                  Sell by {f.units[1].label}
                </span>
              )}
              <label htmlFor="usual-unit">Usual selling unit</label>
              <select
                className={inputClass(false, 'w-auto')}
                id="usual-unit"
                value={f.defaultUnitId}
                onChange={(e) => change({ defaultUnitId: e.target.value })}
              >
                {f.units
                  .filter((u) => u.sellable)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                    </option>
                  ))}
              </select>
            </div>
          )}
          <Button size="sm" variant="ghost" onClick={custom}>
            Custom packaging and sellable units
          </Button>
          {stock(
            <>
              {' '}
              {f.units.map((u, i) => {
                if (!u.sellable) return null;
                const suggestion = u.price ? null : suggestPrice(f, u.id);
                const key = 'units.' + i + '.pricePaisa';
                return (
                  <div key={u.id}>
                    <TextField
                      label={'Selling price per ' + (u.label || 'unit')}
                      placeholder="Rs"
                      value={u.price}
                      error={errors[key]}
                      onChange={(v) => {
                        patch(i, { price: v });
                        clear(key);
                      }}
                    />
                    {suggestion !== null && (
                      <button
                        type="button"
                        className="mt-1 text-xs text-accent-700 underline"
                        onClick={() => {
                          patch(i, {
                            price: formatPaisa(paisa(suggestion), { symbol: null }).replace(
                              /,/g,
                              '',
                            ),
                          });
                          clear(key);
                        }}
                      >
                        Use suggested {formatPaisa(paisa(suggestion))}
                      </button>
                    )}
                  </div>
                );
              })}
            </>,
          )}
        </>
      )}
    </section>
  );
}
