import { PackageX, ShieldAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import type { QuarantineLot } from '@pharmapro/contracts';
import { RETURN_CONDITION_LABELS } from '@pharmapro/contracts';
import { formatExpiry } from '@pharmapro/domain';
import { AdminOnly } from '../../components/AdminOnly';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { ListTable, Segmented } from '../../components/ListTable';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { Checkbox, IntegerInput, TextField, useFieldErrors } from '../../components/form';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { formatDateTime } from '../../lib/format';
import { newId } from '../../lib/ids';
import { useIpcQuery } from '../../lib/useIpcQuery';

type Decision = 'dispose' | 'return_to_supplier' | 'release_to_stock';
const DECISION_LABEL: Record<Decision, string> = {
  dispose: 'Dispose',
  return_to_supplier: 'Return to supplier',
  release_to_stock: 'Release to sellable stock',
};
const INSPECTION = [
  ['packagingSealedUndamaged', 'Packaging is sealed and undamaged'],
  ['batchAndExpiryMatchPack', 'Batch number and expiry on the pack match this record'],
  ['storageConditionsAcceptable', 'Storage since sale was acceptable (e.g. cold chain kept)'],
  ['notRecalledOrQuarantinedBySupplier', 'Not recalled or quarantined by the supplier or DRAP'],
] as const;
type InspectionKey = (typeof INSPECTION)[number][0];

/**
 * Customer-returned medicine held OUTSIDE sellable stock. Only an administrator can decide what
 * happens to it; releasing to sale also needs the owner's policy switch and a full inspection.
 */
export function ReturnedStock({ onChanged }: { onChanged: () => void }) {
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const list = useIpcQuery('listQuarantine', { filter, limit: 200 });
  const [lot, setLot] = useState<QuarantineLot | null>(null);
  const toast = useToast();
  const data = list.data;
  const reload = () => {
    list.reload();
    onChanged();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'open', label: 'Awaiting decision' },
            { value: 'all', label: 'All returned stock' },
          ]}
        />
        <p className="text-[13px] text-ink-subtle">Not counted in stock and cannot be sold.</p>
      </div>
      <ReleasePolicy onChanged={reload} />
      <ListTable<QuarantineLot>
        caption="Returned stock"
        rows={data?.items ?? []}
        rowKey={(l) => l.id}
        rowLabel={(l) => `${l.productName} batch ${l.batchNo}`}
        loading={list.status === 'loading' && !data}
        onOpen={setLot}
        columns={[
          {
            key: 'product',
            header: 'Medicine',
            render: (l) => (
              <span className="font-semibold">
                {l.productName}
                {l.serialized && <span className="ml-1 text-xs text-ink-subtle">· 2D packs</span>}
              </span>
            ),
          },
          {
            key: 'batch',
            header: 'Batch · expiry',
            width: '10.5rem',
            render: (l) => (
              <span className="tabular">
                {l.batchNo} · {formatExpiry(l.expiryDate)}
              </span>
            ),
          },
          {
            key: 'qty',
            header: 'Held',
            width: '8rem',
            align: 'right',
            render: (l) => (
              <span className="tabular">
                {l.remainingBase} {l.baseUnitPlural}
              </span>
            ),
          },
          {
            key: 'condition',
            header: 'Condition',
            width: '9rem',
            hideBelow: 'md',
            render: (l) => (
              <Chip tone={l.condition === 'sealed_intact' ? 'neutral' : 'warn'}>
                {RETURN_CONDITION_LABELS[l.condition]}
              </Chip>
            ),
          },
          {
            key: 'return',
            header: 'Return',
            width: '9rem',
            hideBelow: 'lg',
            render: (l) => <span className="tabular">{l.returnNo}</span>,
          },
          {
            key: 'status',
            header: 'Status',
            width: '9.5rem',
            render: (l) =>
              l.remainingBase === 0 ? (
                <Chip tone="ok">Decided</Chip>
              ) : l.releaseBlockers.length > 0 ? (
                <Chip tone="danger">Not for resale</Chip>
              ) : (
                <Chip tone="warn">Needs inspection</Chip>
              ),
          },
        ]}
        empty={
          <EmptyState icon={<PackageX aria-hidden />} title="No returned stock waiting">
            Medicine returned by customers is held here until an administrator decides.
          </EmptyState>
        }
      />
      <LotSheet
        key={lot?.id ?? 'none'}
        lot={lot}
        onClose={() => setLot(null)}
        onDecided={(next) => {
          // A fully decided lot leaves the open list; close it and say so.
          if (!next) toast('ok', 'Decision recorded. Nothing of this return is held any more.');
          setLot(next);
          reload();
        }}
      />
    </div>
  );
}

function ReleasePolicy({ onChanged }: { onChanged: () => void }) {
  const { isAdmin } = useAuth();
  const policy = useIpcQuery('getReturnsPolicy', undefined);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const enabled = policy.data?.releaseEnabled ?? false;
  const save = async (releaseEnabled: boolean) => {
    setBusy(true);
    const r = await call('saveReturnsPolicy', { releaseEnabled, ownerApproved: releaseEnabled });
    setBusy(false);
    setConfirming(false);
    setMessage(r.ok ? null : r.error.message);
    policy.reload();
    onChanged();
  };
  return (
    <Notice
      tone={enabled ? 'warning' : 'info'}
      title={
        enabled
          ? 'Inspected sealed returns may be released to sellable stock'
          : 'Returned medicine is never put back on sale'
      }
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {enabled
            ? 'Owner approval recorded. Each release still needs an administrator’s full inspection.'
            : 'Releasing returns to sale is switched off until the pharmacy owner approves it (DECISIONS Q-39).'}
        </span>
        {isAdmin && policy.data && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => (enabled ? void save(false) : setConfirming(true))}
          >
            {enabled ? 'Switch off releases' : 'Allow releases…'}
          </Button>
        )}
      </div>
      {message && (
        <p role="alert" className="mt-1 font-medium text-danger-700">
          {message}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        title="Allow releasing returns to sale?"
        confirmLabel="Owner approved — allow"
        busy={busy}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void save(true)}
      >
        <p>
          Only confirm if the <strong className="text-ink">pharmacy owner has approved</strong>{' '}
          reselling inspected, sealed customer returns. Your name is recorded in the activity log.
        </p>
        <p>
          Opened, damaged, expired, uninspected and serialized (2D) packs can still never be
          released.
        </p>
      </ConfirmDialog>
    </Notice>
  );
}

function LotSheet({
  lot,
  onClose,
  onDecided,
}: {
  lot: QuarantineLot | null;
  onClose: () => void;
  onDecided: (lot: QuarantineLot | null) => void;
}) {
  const { isAdmin } = useAuth();
  const requestId = useRef(newId());
  const [decision, setDecision] = useState<Decision>('dispose');
  const [quantity, setQuantity] = useState(lot ? String(lot.remainingBase) : '');
  const [note, setNote] = useState('');
  const [checks, setChecks] = useState<Record<InspectionKey, boolean>>({
    packagingSealedUndamaged: false,
    batchAndExpiryMatchPack: false,
    storageConditionsAcceptable: false,
    notRecalledOrQuarantinedBySupplier: false,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const errors = useFieldErrors();
  const releasable = lot ? lot.releaseBlockers.length === 0 : false;

  const submit = async () => {
    if (!lot) return;
    setBusy(true);
    setMessage(null);
    errors.clear();
    const r = await call('recordDisposition', {
      requestId: requestId.current,
      lotId: lot.id,
      decision,
      quantityBase: Number(quantity || 0),
      note: note.trim(),
      inspection: decision === 'release_to_stock' ? checks : null,
    });
    setBusy(false);
    if (!r.ok) {
      setMessage(r.error.message);
      errors.set(r.error.fieldErrors ?? {});
      return;
    }
    requestId.current = newId();
    setNote('');
    onDecided(r.data.items.find((l) => l.id === lot.id) ?? null);
  };

  return (
    <Dialog
      open={lot !== null}
      onClose={onClose}
      variant="sheet"
      width="max-w-[40rem]"
      title={lot ? `${lot.productName} · batch ${lot.batchNo}` : 'Returned stock'}
      description={
        lot
          ? `From return ${lot.returnNo} · ${formatDateTime(lot.createdAt)} · expiry ${formatExpiry(lot.expiryDate)}`
          : undefined
      }
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {lot && (
        <div className="space-y-4">
          <dl className="grid grid-cols-3 gap-3 text-sm">
            <div>
              <dt className="text-xs text-ink-subtle">Returned</dt>
              <dd className="font-semibold tabular">
                {lot.quantityBase} {lot.baseUnitPlural}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-subtle">Still held</dt>
              <dd className="font-semibold tabular">
                {lot.remainingBase} {lot.baseUnitPlural}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-subtle">Condition when returned</dt>
              <dd className="font-semibold">{RETURN_CONDITION_LABELS[lot.condition]}</dd>
            </div>
          </dl>
          {lot.releaseBlockers.length > 0 && (
            <Notice tone="warning" title="Cannot be released to sale">
              <ul className="list-disc pl-4">
                {lot.releaseBlockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </Notice>
          )}
          {lot.dispositions.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold tracking-wide text-ink-subtle uppercase">
                Decisions
              </h3>
              <ul className="mt-1 space-y-1 text-[13px]">
                {lot.dispositions.map((d, i) => (
                  <li key={i} className="tabular">
                    <strong>{DECISION_LABEL[d.decision]}</strong> {d.quantityBase}{' '}
                    {lot.baseUnitPlural} · {d.decidedByName} · {formatDateTime(d.decidedAt)} —{' '}
                    {d.note}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {lot.remainingBase > 0 &&
            (isAdmin ? (
              <section className="space-y-3 rounded-lg border border-line p-4">
                <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
                  <ShieldAlert aria-hidden className="size-4 text-accent-700" /> Record a decision
                </h3>
                <Segmented
                  label="Decision"
                  value={decision}
                  onChange={setDecision}
                  options={(Object.keys(DECISION_LABEL) as Decision[])
                    .filter((d) => d !== 'release_to_stock' || releasable)
                    .map((d) => ({ value: d, label: DECISION_LABEL[d] }))}
                />
                <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="text-[13px] font-medium text-ink-muted" htmlFor="lot-qty">
                      Quantity ({lot.baseUnitPlural})
                    </label>
                    <IntegerInput
                      id="lot-qty"
                      value={quantity}
                      onChange={setQuantity}
                      invalid={Boolean(errors.get('quantityBase'))}
                    />
                  </div>
                  <TextField
                    label="Note"
                    required
                    value={note}
                    onChange={setNote}
                    maxLength={200}
                    placeholder="What was checked or done"
                    error={errors.get('note')}
                  />
                </div>
                {errors.get('quantityBase') && (
                  <p role="alert" className="text-xs font-medium text-danger-700">
                    {errors.get('quantityBase')}
                  </p>
                )}
                {decision === 'release_to_stock' && (
                  <fieldset className="space-y-1.5 rounded-md bg-surface-muted p-3">
                    <legend className="sr-only">Inspection checklist</legend>
                    <p className="text-xs font-semibold text-ink-muted">
                      Inspection — confirm every check
                    </p>
                    {INSPECTION.map(([key, label]) => (
                      <Checkbox
                        key={key}
                        label={label}
                        checked={checks[key]}
                        onChange={(v) => setChecks((c) => ({ ...c, [key]: v }))}
                      />
                    ))}
                    {errors.get('inspection') && (
                      <p role="alert" className="text-xs font-medium text-danger-700">
                        {errors.get('inspection')}
                      </p>
                    )}
                  </fieldset>
                )}
                {message && (
                  <p role="alert" className="text-[13px] font-medium text-danger-700">
                    {message}
                  </p>
                )}
                <Button
                  variant="primary"
                  disabled={
                    busy ||
                    !quantity ||
                    note.trim().length < 3 ||
                    (decision === 'release_to_stock' && !Object.values(checks).every(Boolean))
                  }
                  onClick={() => void submit()}
                >
                  {busy ? 'Saving…' : `Record: ${DECISION_LABEL[decision].toLowerCase()}`}
                </Button>
              </section>
            ) : (
              <AdminOnly note="An administrator decides what happens to returned stock">
                {null}
              </AdminOnly>
            ))}
        </div>
      )}
    </Dialog>
  );
}
