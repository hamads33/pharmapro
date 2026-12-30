import { ChevronLeft, Link2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReferenceMedicine } from '@pharmapro/contracts';
import { formatPaisa, paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { TextField } from '../../components/form';
import { call } from '../../lib/bridge';
import { useIpcQuery } from '../../lib/useIpcQuery';
import type { ReferencePackFacts } from './productForm';
import { latestPackPrice } from './referencePrice';

export interface ReferencePick {
  medicineId: string;
  packId: string;
  description: string;
  ingredient?: string | null;
  acceptPrice?: boolean;
  eligiblePricePaisa: number | null;
  medicine: {
    brandName: string | null;
    productName: string | null;
    strength: string | null;
    dosageForm: string | null;
    genericName: string | null;
    manufacturer: string | null;
  };
  pack: ReferencePackFacts;
}

const s = (v: unknown) => (typeof v === 'string' && v.length ? v : null);

/**
 * Pick the exact reference pack. The pharmacy can accept a matching DRAP price or enter its own.
 */
type PickerProps = {
  onPick: (p: ReferencePick) => void;
  initial?: string;
  onUse?: (id: string, code?: string) => void;
  onQuery?: (query: string) => void;
  inspect?: boolean;
};
export function ReferencePicker({ onPick, initial = '', onUse, onQuery, inspect }: PickerProps) {
  const [q, setQ] = useState(initial);
  const [registration, enableRegistration] = useState(false);
  const [form, setForm] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const term = q.trim();
  const numeric = /^\d+$/.test(term);
  const local = useIpcQuery(
    'listProducts',
    { query: term, status: 'all', limit: 8 },
    { debounceMs: 150 },
  );
  const res = useIpcQuery(
    'searchReference',
    {
      query: term.length >= 2 && (!numeric || registration) ? term : '',
      form: form || null,
      offset: 0,
    },
    { debounceMs: 200 },
  );
  const data = res.data;
  const localRows = local.status === 'ready' ? local.data.items : [];
  // The first-run copy of the reference can still be running when this opens (slow disks,
  // antivirus scanning the new file): keep asking until it is ready or reports a problem.
  const preparing = !data || data.status.state === 'preparing';
  const { reload } = res;
  useEffect(() => {
    if (!preparing) return;
    const t = setInterval(reload, 1000);
    return () => clearInterval(t);
  }, [preparing, reload]);
  if (open)
    return (
      <ReferenceDetail
        key={open}
        inspect={inspect}
        onUse={onUse}
        medicineId={open}
        onBack={() => setOpen(null)}
        onPick={onPick}
      />
    );
  const status = data?.status;
  return (
    <div>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            label="Brand, generic, company or registration number"
            value={q}
            onChange={(v) => {
              setQ(v);
              enableRegistration(false);
              onQuery?.(v);
            }}
            autoComplete="off"
            hint={
              status?.state === 'ready'
                ? `Built-in reference · ${status.counts?.['medicines']?.toLocaleString('en-US') ?? ''} medicines · data of ${status.datasetVersion}`
                : (status?.message ?? 'Preparing the medicine reference…')
            }
          />
        </div>
        <label className="w-40 text-sm text-ink-subtle">
          Form
          <select
            value={form}
            onChange={(e) => setForm(e.target.value)}
            className="mt-1 h-10 w-full rounded-full border border-line-strong bg-surface px-3 text-sm text-ink"
          >
            <option value="">All forms</option>
            {(data?.forms ?? []).map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
      </div>
      {numeric && !registration && (
        <Button size="sm" variant="secondary" onClick={() => enableRegistration(true)}>
          Look up as registration number
        </Button>
      )}
      {term && !inspect && (
        <div className="mt-3 space-y-2">
          <strong className="text-sm">In your pharmacy</strong>
          {localRows.map((x) => (
            <div
              key={x.id}
              className="flex items-center justify-between gap-3 border-b border-line py-2 text-sm"
            >
              <div>
                {x.brandName} {x.strength} {x.dosageForm}
                <p className="text-xs text-ink-subtle">
                  {x.manufacturer} {x.rack} ·{' '}
                  {!x.isActive
                    ? 'Disabled'
                    : x.eligibleBase
                      ? x.eligibleBase + ' ' + x.baseUnitPlural
                      : x.onHandBase
                        ? 'Expired'
                        : 'Out of stock'}
                </p>
              </div>
              {onUse && x.isActive && (
                <Button variant="secondary" size="sm" onClick={() => onUse(x.id, term)}>
                  Use existing
                </Button>
              )}
            </div>
          ))}
          {local.status === 'ready' && !localRows.length && (
            <p className="text-xs">No local match</p>
          )}
          <strong className="block text-sm">Medicine catalogue</strong>
        </div>
      )}
      {res.status === 'error' && (
        <p role="alert">Catalogue unavailable. Local search and manual entry remain available.</p>
      )}
      {term.length >= 2 && (!numeric || registration) && data && res.status === 'ready' && (
        <ul
          aria-label="Reference matches"
          className="mt-2 max-h-72 overflow-y-auto rounded-[16px] bg-surface"
        >
          {data.items.length === 0 && (
            <li className="px-4 py-3 text-sm text-ink-subtle">No match in the reference.</li>
          )}
          {data.items.map((m) => (
            <li key={m.medicineId}>
              <button
                type="button"
                onClick={() => setOpen(m.medicineId)}
                className="grid w-full grid-cols-[minmax(0,1fr)_110px] items-center gap-3 border-b border-line px-4 py-2.5 text-left last:border-0 hover:bg-surface-muted"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[15px] text-ink">
                    {m.productName}{' '}
                    <span className="text-ink-subtle">
                      {[m.strength, m.dosageForm].filter(Boolean).join(' ')}
                    </span>
                  </span>
                  <span className="block truncate text-[13px] text-ink-subtle">
                    {[
                      m.genericName,
                      m.manufacturer,
                      m.registrationNumber ? `Reg. ${m.registrationNumber}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    {m.linked && ' · already linked'}
                  </span>
                </span>
                <span className="text-right text-[13px] text-ink-subtle tabular">
                  {m.packCount} {m.packCount === 1 ? 'pack' : 'packs'} · Check pack
                </span>
              </button>
            </li>
          ))}
          {data.total > data.items.length && (
            <li className="px-4 py-2 text-[13px] text-ink-subtle">
              {data.total.toLocaleString('en-US')} matches — refine the search to see more.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function ReferenceDetail({
  medicineId,
  inspect,
  onUse,
  onBack,
  onPick,
}: {
  medicineId: string;
  inspect?: boolean | undefined;
  onUse?: PickerProps['onUse'];
  onBack: () => void;
  onPick: (p: ReferencePick) => void;
}) {
  const [accepted, accept] = useState<string | null>(null);
  const [d, setD] = useState<ReferenceMedicine | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void call('getReferenceMedicine', { medicineId }).then((r) =>
      r.ok ? setD(r.data) : setError(r.error.message),
    );
  }, [medicineId]);
  if (error)
    return (
      <div>
        <p className="text-sm text-danger-700">{error}</p>
        <Button size="sm" variant="ghost" onClick={onBack}>
          Back to results
        </Button>
      </div>
    );
  if (!d) return <p className="text-sm text-ink-subtle">Loading…</p>;
  const m = d.medicine;
  const ingredients =
    (m['active_ingredients'] as Array<Record<string, string | null>> | null) ?? [];
  const linkedPacks = new Map(d.links.map((l) => [l.packId, l.productName]));
  const openIssues = d.reviewIssues.filter((i) => i['status'] === 'open');
  return (
    <div className="space-y-3 text-sm">
      <Button size="sm" variant="ghost" icon={<ChevronLeft aria-hidden />} onClick={onBack}>
        Back to results
      </Button>
      <div>
        <p className="text-base text-ink">{s(m['product_name'])}</p>
        <p className="text-ink-subtle">
          {[s(m['strength']), s(m['dosage_form']), s(m['route']), s(m['release_type'])]
            .filter(Boolean)
            .join(' · ') || 'Form not recorded'}
          {s(m['registration_number']) && ` · Reg. ${m['registration_number']}`}
        </p>
        <p className="text-ink-subtle">
          Manufacturer (as listed): {s(m['manufacturer_as_listed']) ?? 'unknown'}
          {s(m['marketing_company'])
            ? ` · Marketed by ${m['marketing_company']}`
            : ' · marketing company not recorded'}
        </p>
        <p className="text-ink-muted">
          Formula:{' '}
          {ingredients.length
            ? ingredients
                .map((i) =>
                  `${i['name']} ${i['quantity'] ?? '?'} ${i['unit'] ?? ''}${i['basis_quantity'] ? ` per ${i['basis_quantity']} ${i['basis_unit'] ?? ''}` : ''}`.trim(),
                )
                .join(' + ')
            : (s(m['composition_raw']) ?? 'not recorded')}
        </p>
        <p className="text-[13px] text-ink-subtle">
          Verification: {String(m['verification_status'] ?? 'unknown').replace(/_/g, ' ')} ·{' '}
          {d.sources.length} source
          {d.sources.length === 1 ? '' : 's'} · {openIssues.length} open review issue
          {openIssues.length === 1 ? '' : 's'} · dataset {d.datasetVersion}
        </p>
      </div>
      <ul className="divide-y divide-line rounded-[16px] bg-surface">
        {d.packs.map((p) => {
          const id = String(p['id']);
          const price = latestPackPrice(d.prices, id);
          const facts: ReferencePackFacts = {
            unitKind: s(p['unit_kind']),
            innerPackaging: s(p['inner_packaging']),
            unitsPerInner: s(p['units_per_inner']),
            totalUnits: s(p['total_units']),
            hierarchyConfirmed: s(p['hierarchy_confirmed']),
          };
          const contents = [
            s(p['total_units']) ? `${p['total_units']} ${s(p['unit_kind']) ?? 'units'}` : null,
            s(p['container_quantity'])
              ? `${p['container_quantity']} ${s(p['container_unit']) ?? ''} per container`
              : null,
          ].filter(Boolean);
          const linked = linkedPacks.get(id);
          return (
            <li key={id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-ink">
                    Pack: {s(p['pack_description_raw']) ?? 'description not recorded'}
                  </p>
                  <p className="text-[13px] text-ink-subtle">
                    {contents.length ? contents.join(' · ') : 'Unit count unknown'} ·{' '}
                    {String(p['conversion_status'] ?? 'conversion unknown').replace(/_/g, ' ')}
                  </p>
                  <p className="text-[13px] text-ink-muted tabular">
                    {price
                      ? `DRAP published retail · ${formatPaisa(paisa(price.amountPaisa))} per pack · effective ${price.effectiveDate}`
                      : 'No confirmed DRAP price for this pack. Enter the price manually.'}
                  </p>
                </div>
                {price && !inspect && !linked && (
                  <label className="flex max-w-44 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={accepted === id}
                      onChange={(e) => accept(e.target.checked ? id : null)}
                    />
                    Use {formatPaisa(paisa(price.amountPaisa))} for this pack
                  </label>
                )}
                {linked ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[13px] text-ok-700">
                    <Link2 aria-hidden className="size-4" /> Linked: {linked}
                    {onUse && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onUse(d.links.find((l) => l.packId === id)!.productId)}
                      >
                        Use existing
                      </Button>
                    )}
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      onPick({
                        ingredient:
                          ingredients.length === 1 &&
                          ingredients[0]?.['name'] &&
                          ingredients[0]['name'].toLowerCase() ===
                            s(m['generic_name'])?.toLowerCase() &&
                          !openIssues.length
                            ? ingredients[0]['name']
                            : null,
                        medicineId,
                        packId: id,
                        description:
                          [s(p['pack_description_raw']), ...contents].filter(Boolean).join(' · ') ||
                          'Listed pack',
                        acceptPrice: accepted === id,
                        eligiblePricePaisa: price?.amountPaisa ?? null,
                        medicine: {
                          brandName: s(m['brand_name']),
                          productName: s(m['product_name']),
                          strength: s(m['strength']),
                          dosageForm: s(m['dosage_form']),
                          genericName: s(m['generic_name']),
                          manufacturer: s(m['manufacturer_as_listed']) ?? s(m['manufacturer']),
                        },
                        pack: facts,
                      })
                    }
                  >
                    {inspect ? 'Inspect pack' : 'Use this pack'}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-[13px] text-ink-subtle">
        {inspect
          ? 'Reference only. No items are added to the bill.'
          : 'Check the pack and confirm your selling price before saving.'}
      </p>
    </div>
  );
}
