import { BookOpen, Layers } from 'lucide-react';
import { ReferencePicker } from './ReferencePicker';
import type { ReferencePick } from './ReferencePicker';
import { useState } from 'react';
import { formatPaisa, packUnits, paisa, parseRupees } from '@pharmapro/domain';
import type { TemplateUnit } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { TextField } from '../../components/form';
import { cx } from '../../lib/cx';

/**
 * Quick start for a NEW product: fill it from the built-in medicine reference (exact pack), or set up tablet / strip / box
 * units in one step. Everything lands in the form below for the person to check before saving.
 */
export function QuickStart({
  baseUnit,
  onReference,
  onTemplate,
}: {
  baseUnit: string;
  onReference: (p: ReferencePick) => void;
  onTemplate: (units: TemplateUnit[]) => void;
}) {
  const [tab, setTab] = useState<'drap' | 'pack'>('drap');
  return (
    <section className="rounded-2xl bg-accent-50 p-4" data-testid="product-quick-start">
      <div role="tablist" className="mb-3 flex gap-1">
        {(
          [
            ['drap', 'Medicine reference', BookOpen],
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
        <ReferencePicker onPick={onReference} />
      ) : (
        <PackTemplate baseUnit={baseUnit} onApply={onTemplate} />
      )}
    </section>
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
