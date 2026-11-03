import { ChevronLeft, Link2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReferenceMedicine } from '@pharmapro/contracts';
import { formatPaisa, paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { TextField } from '../../components/form';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { useIpcQuery } from '../../lib/useIpcQuery';
import type { ReferencePackFacts } from './productForm';

export interface ReferencePick {
  medicineId: string;
  packId: string;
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
const PRICE_LABEL: Record<string, string> = {
  drap_published_retail: 'DRAP published retail',
  seller_regular_price: 'Seller price',
  seller_promotional_price: 'Seller promotion',
};

/**
 * Built-in Pakistan medicine reference (offline). Pick the EXACT pack; the form is filled with
 * documented facts only, and prices are always entered by the pharmacy.
 */
export function ReferencePicker({ onPick }: { onPick: (p: ReferencePick) => void }) {
  const [q, setQ] = useState('');
  const [form, setForm] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const term = q.trim();
  const res = useIpcQuery(
    'searchReference',
    { query: term.length >= 2 ? term : '', form: form || null, offset: 0 },
    { debounceMs: 200 },
  );
  const data = res.data;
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
    return <ReferenceDetail medicineId={open} onBack={() => setOpen(null)} onPick={onPick} />;
  const status = data?.status;
  return (
    <div>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            label="Brand, generic, company or registration number"
            value={q}
            onChange={setQ}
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
      {term.length >= 2 && data && res.status === 'ready' && (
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
                  {m.packCount} {m.packCount === 1 ? 'pack' : 'packs'}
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
  onBack,
  onPick,
}: {
  medicineId: string;
  onBack: () => void;
  onPick: (p: ReferencePick) => void;
}) {
  const [d, setD] = useState<ReferenceMedicine | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void call('getReferenceMedicine', { medicineId }).then((r) =>
      r.ok ? setD(r.data) : setError(r.error.message),
    );
  }, [medicineId]);
  if (error) return <p className="text-sm text-danger-700">{error}</p>;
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
          const prices = d.prices.filter((x) => x['pack_id'] === id);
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
                  {prices.slice(0, 3).map((x) => (
                    <p key={String(x['id'])} className="text-[13px] text-ink-muted tabular">
                      {PRICE_LABEL[String(x['price_type'])] ??
                        String(x['price_type']).replace(/_/g, ' ')}
                      :{' '}
                      {x['amount_paisa'] === null || x['amount_paisa'] === undefined
                        ? 'not recorded'
                        : formatPaisa(paisa(Number(x['amount_paisa'])))}{' '}
                      per {String(x['price_basis'] ?? 'unknown basis').replace(/_/g, ' ')}
                      {s(x['effective_date']) ? ` · effective ${x['effective_date']}` : ''}
                      {s(x['observed_at'])
                        ? ` · seen ${String(x['observed_at']).slice(0, 10)}`
                        : ''}
                    </p>
                  ))}
                </div>
                {linked ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[13px] text-ok-700">
                    <Link2 aria-hidden className="size-4" /> Linked: {linked}
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      onPick({
                        medicineId,
                        packId: id,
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
                    Use this pack
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className={cx('text-[13px] text-ink-subtle')}>
        Prices shown are reference observations, not your selling price. Enter your own prices
        below.
      </p>
    </div>
  );
}
