import { BookOpen, Layers } from 'lucide-react';
import { useState } from 'react';
import { formatPaisa, packUnits, paisa, parseRupees } from '@pharmapro/domain';
import type { DrapMedicine } from '@pharmapro/contracts';
import type { TemplateUnit } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { TextField } from '../../components/form';
import { cx } from '../../lib/cx';
import { useIpcQuery } from '../../lib/useIpcQuery';

/**
 * Quick start for a NEW product: fill it from DRAP's price list, or set up tablet / strip / box
 * units in one step. Everything lands in the form below for the person to check before saving.
 */
export function QuickStart({
  baseUnit,
  onPick,
  onTemplate,
}: {
  baseUnit: string;
  onPick: (m: DrapMedicine) => void;
  onTemplate: (units: TemplateUnit[]) => void;
}) {
  const [tab, setTab] = useState<'drap' | 'pack'>('drap');
  return (
    <section className="rounded-2xl bg-accent-50 p-4" data-testid="product-quick-start">
      <div role="tablist" className="mb-3 flex gap-1">
        {(
          [
            ['drap', 'Find in DRAP list', BookOpen],
            ['pack', 'Tablet · Strip · Box', Layers],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cx(
              'inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium',
              tab === id ? 'bg-night text-on-night' : 'text-ink-muted hover:bg-surface',
            )}
          >
            <Icon aria-hidden className="size-4" />
            {label}
          </button>
        ))}
      </div>
      {tab === 'drap' ? (
        <DrapPicker onPick={onPick} />
      ) : (
        <PackTemplate baseUnit={baseUnit} onApply={onTemplate} />
      )}
    </section>
  );
}

function DrapPicker({ onPick }: { onPick: (m: DrapMedicine) => void }) {
  const [q, setQ] = useState('');
  const term = q.trim();
  const res = useIpcQuery(
    'searchDrapList',
    { query: term.length >= 2 ? term : 'zz' },
    { debounceMs: 200 },
  );
  const items = term.length >= 2 ? (res.data?.items ?? []) : [];
  return (
    <div>
      <TextField
        label="Medicine name, generic or registration number"
        value={q}
        onChange={setQ}
        hint={
          res.data && !res.data.available
            ? 'The DRAP list is not included in this installation.'
            : `DRAP published retail prices${res.data?.retrievedAt ? ` (list of ${res.data.retrievedAt})` : ''}. Check prices before saving.`
        }
        autoComplete="off"
      />
      {items.length > 0 && (
        <ul
          className="mt-2 max-h-64 overflow-y-auto rounded-xl bg-surface shadow-md"
          aria-label="DRAP matches"
        >
          {items.map((m) => (
            <li key={`${m.registrationNo}-${m.packSize}-${m.name}`}>
              <button
                type="button"
                onClick={() => {
                  onPick(m);
                  setQ('');
                }}
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{m.name}</span>
                  <span className="block truncate text-xs text-ink-subtle">
                    {m.genericName} · {m.manufacturer} · Reg. {m.registrationNo}
                  </span>
                </span>
                <span className="text-right text-xs">
                  <span className="block font-semibold tabular">
                    {formatPaisa(paisa(m.pricePaisa))}
                  </span>
                  <span className="text-ink-subtle">{m.packSize}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PackTemplate({
  baseUnit,
  onApply,
}: {
  baseUnit: string;
  onApply: (u: TemplateUnit[]) => void;
}) {
  const [perStrip, setPerStrip] = useState('10');
  const [strips, setStrips] = useState('10');
  const [price, setPrice] = useState('');
  const [priceOf, setPriceOf] = useState<'box' | 'strip' | 'base'>('box');
  const ps = Number(perStrip);
  const sb = Number(strips);
  const p = price.trim() ? parseRupees(price) : null;
  const valid =
    Number.isInteger(ps) &&
    ps >= 1 &&
    Number.isInteger(sb) &&
    sb >= 1 &&
    (price.trim() === '' || p !== null);
  const preview = valid
    ? packUnits({ baseUnit, perStrip: ps, stripsPerBox: sb, pricePaisa: p, priceOf })
    : [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <TextField
          label={`${baseUnit}s per strip`}
          value={perStrip}
          onChange={setPerStrip}
          inputMode="numeric"
          fieldClassName="w-36"
        />
        <TextField
          label="Strips per box"
          value={strips}
          onChange={setStrips}
          inputMode="numeric"
          fieldClassName="w-32"
        />
        <TextField
          label="Price (Rs)"
          value={price}
          onChange={setPrice}
          inputMode="decimal"
          fieldClassName="w-32"
        />
        <label className="flex flex-col gap-1 text-[13px] font-medium">
          Price is for one
          <select
            value={priceOf}
            onChange={(e) => setPriceOf(e.target.value as 'box' | 'strip' | 'base')}
            className="h-10 rounded-xl border border-line bg-surface px-3 text-sm"
          >
            <option value="box">Box</option>
            <option value="strip">Strip</option>
            <option value="base">{baseUnit}</option>
          </select>
        </label>
        <Button variant="primary" disabled={!valid} onClick={() => onApply(preview)}>
          Use these units
        </Button>
      </div>
      {preview.length > 0 && (
        <p className="text-xs text-ink-muted" aria-live="polite">
          {preview
            .map(
              (u) =>
                `${u.label} = ${u.baseUnitsPerUnit} ${u.baseUnitsPerUnit === 1 ? '' : baseUnit.toLowerCase() + 's'}${u.pricePaisa !== null ? ` · ${formatPaisa(paisa(u.pricePaisa))}` : ''}`,
            )
            .join('   |   ')}
        </p>
      )}
    </div>
  );
}
