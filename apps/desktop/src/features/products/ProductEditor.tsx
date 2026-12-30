import { Lock, Plus, ScanBarcode, Trash2, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Dispatch, KeyboardEvent, ReactNode, SetStateAction } from 'react';
import type { ProductDetail } from '@pharmapro/contracts';
import { classifyBarcode, formatPaisa, paisa } from '@pharmapro/domain';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Dialog } from '../../components/Dialog';
import {
  Checkbox,
  IntegerInput,
  MoneyInput,
  TextField,
  inputClass,
  useFieldErrors,
} from '../../components/form';
import { Kbd } from '../../components/Kbd';
import { Notice } from '../../components/Notice';
import { call } from '../../lib/bridge';
import { newId } from '../../lib/ids';
import {
  DOSAGE_FORMS,
  autoPlural,
  emptyForm,
  formFromDetail,
  formFromReference,
  suggestPrice,
  toInput,
  withUnits,
} from './productForm';
import type { ProductForm, UnitRow } from './productForm';
import { QuickStart } from './QuickStart';
import type { ReferencePick } from './ReferencePicker';
import { useToast } from '../../components/Toast';

type SelectedPack = ReferencePick & { original: ProductForm };

/** A catalogue price belongs to one listed pack, never to an inferred unit or a replacement row. */
function referenceOffer(form: ProductForm, pick: SelectedPack | null) {
  if (!pick || !form.isNew || pick.eligiblePricePaisa === null) return null;
  const { original } = pick;
  if (
    form.brandName !== original.brandName ||
    form.manufacturer !== original.manufacturer ||
    form.dosageForm !== original.dosageForm ||
    form.strength !== original.strength ||
    form.genericName !== original.genericName ||
    form.units[0]?.label !== original.units[0]?.label
  )
    return null;
  const listed = original.units.find((row) =>
    pick.pack.totalUnits ? row.factor === pick.pack.totalUnits : row.label === 'Listed pack',
  );
  if (!listed) return null;
  const row = form.units.find((unit) => unit.id === listed.id);
  if (
    !row ||
    !row.sellable ||
    row.price ||
    row.label !== listed.label ||
    row.factor !== listed.factor
  )
    return null;
  const price = formatPaisa(paisa(pick.eligiblePricePaisa), { symbol: null }).replace(/,/g, '');
  return { unitId: row.id, price };
}

export function ProductEditor({
  open,
  product,
  readOnly,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** null = new product */
  product: ProductDetail | null;
  readOnly: boolean;
  onClose: () => void;
  onSaved: (saved: ProductDetail, addAnother: boolean) => void;
}) {
  // The caller remounts this component (new `key`) for every opening, so state starts fresh.
  const [form, setForm] = useState<ProductForm>(() =>
    product ? formFromDetail(product) : emptyForm(),
  );
  const [baseline, setBaseline] = useState(() => JSON.stringify(form));
  const [busy, setBusy] = useState(false);
  const [refPick, setRefPick] = useState<SelectedPack | null>(null);
  const toast = useToast();
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const errors = useFieldErrors();

  const dirty = JSON.stringify(form) !== baseline;
  const update = (patch: Partial<ProductForm>) => setForm((f) => ({ ...f, ...patch }));
  const updateUnit = (id: string, patch: Partial<UnitRow>) =>
    setForm((f) => ({ ...f, units: f.units.map((u) => (u.id === id ? { ...u, ...patch } : u)) }));

  const requestClose = () => (dirty && !readOnly ? setConfirmDiscard(true) : onClose());

  const save = async (addAnother: boolean) => {
    if (readOnly || busy) return;
    const { input, errors: clientErrors } = toInput(form);
    if (Object.keys(clientErrors).length) {
      errors.set(clientErrors);
      setMessage('Please correct the highlighted fields.');
      return;
    }
    setBusy(true);
    setMessage(null);
    const r = await call('saveProduct', input);
    setBusy(false);
    if (!r.ok) {
      errors.set(r.error.fieldErrors ?? {});
      setMessage(r.error.message);
      return;
    }
    errors.set({});
    if (refPick) {
      // Record which exact reference pack this product is (audited). The product is saved either way.
      const l = await call('linkReferencePack', {
        productId: r.data.id,
        medicineId: refPick.medicineId,
        packId: refPick.packId,
      });
      setRefPick(null);
      if (!l.ok) toast('warn', `Saved, but not linked to the reference: ${l.error.message}`);
    }
    onSaved(r.data, addAnother);
    if (addAnother) {
      const next = emptyForm();
      // Keep the unit layout of the previous product: consecutive entries are usually similar.
      next.dosageForm = form.dosageForm;
      next.manufacturer = form.manufacturer;
      next.units = form.units.map((u) => ({ ...u, id: newId(), price: '', inUse: false }));
      const defaultIndex = form.units.findIndex((u) => u.id === form.defaultUnitId);
      next.defaultUnitId = next.units[Math.max(defaultIndex, 0)]!.id;
      next.lowStockUnitId = next.units.find((u) => u.factor === '1')?.id ?? next.units[0]!.id;
      next.baseUnitPlural = form.baseUnitPlural;
      next.pluralEdited = form.pluralEdited;
      setForm(next);
      setBaseline(JSON.stringify(next));
      requestAnimationFrame(() => document.getElementById('product-brand')?.focus());
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void save(false);
    }
  };

  const title = readOnly ? 'Product details' : product ? 'Edit product' : 'Add product';
  return (
    <Dialog
      open={open}
      onClose={requestClose}
      variant="sheet"
      width="max-w-[52rem]"
      title={title}
      initialFocus={readOnly ? undefined : '#product-brand'}
      description={
        readOnly ? (
          'Only an administrator can change products.'
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <Kbd>Ctrl</Kbd>+<Kbd>S</Kbd> save · <Kbd>Esc</Kbd> close
          </span>
        )
      }
      footer={
        readOnly ? (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            {message && (
              <p
                role="alert"
                className="mr-auto flex items-center gap-1.5 text-[13px] font-medium text-danger-700"
              >
                <TriangleAlert aria-hidden className="size-4" />
                {message}
              </p>
            )}
            <Button variant="ghost" onClick={requestClose} disabled={busy}>
              Cancel
            </Button>
            {!product && (
              <Button variant="secondary" onClick={() => void save(true)} disabled={busy}>
                Save &amp; add another
              </Button>
            )}
            <Button variant="primary" onClick={() => void save(false)} disabled={busy}>
              {busy ? 'Saving…' : 'Save product'}
            </Button>
          </>
        )
      }
    >
      <div onKeyDown={onKeyDown}>
        <fieldset disabled={readOnly || busy} className="space-y-6">
          {!product && !readOnly && (
            <QuickStart
              baseUnit={form.units.find((u) => u.factor === '1')?.label || 'Tablet'}
              onReference={(p) => {
                const original = formFromReference(form, p.medicine, p.pack, p.eligiblePricePaisa);
                setRefPick({ ...p, original });
                setForm(original);
              }}
              onTemplate={(units) =>
                setForm((f) => withUnits(f, units, f.baseUnitPlural || 'tablets'))
              }
            />
          )}
          <Section title="Medicine">
            <div className="grid grid-cols-6 gap-x-3 gap-y-3">
              <TextField
                id="product-brand"
                label="Brand name"
                required
                value={form.brandName}
                onChange={(v) => {
                  update({ brandName: v });
                  errors.clear('brandName');
                }}
                error={errors.get('brandName')}
                placeholder="e.g. Panadol"
                fieldClassName="col-span-6 sm:col-span-3"
              />
              <TextField
                label="Strength"
                value={form.strength}
                onChange={(v) => update({ strength: v })}
                error={errors.get('strength')}
                placeholder="500 mg"
                fieldClassName="col-span-3 sm:col-span-1"
              />
              <TextField
                label="Dosage form"
                value={form.dosageForm}
                onChange={(v) => update({ dosageForm: v })}
                error={errors.get('dosageForm')}
                list="dosage-forms"
                fieldClassName="col-span-3 sm:col-span-2"
              />
              <datalist id="dosage-forms">
                {DOSAGE_FORMS.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
              <TextField
                label="Generic name"
                value={form.genericName}
                onChange={(v) => update({ genericName: v })}
                error={errors.get('genericName')}
                placeholder="Active ingredient(s)"
                hint="Shown separately from the brand at checkout."
                fieldClassName="col-span-6 sm:col-span-3"
              />
              <TextField
                label="Manufacturer"
                value={form.manufacturer}
                onChange={(v) => update({ manufacturer: v })}
                error={errors.get('manufacturer')}
                fieldClassName="col-span-3 sm:col-span-2"
              />
              <TextField
                label="SKU"
                value={form.sku}
                onChange={(v) => {
                  update({ sku: v });
                  errors.clear('sku');
                }}
                error={errors.get('sku')}
                hint="Optional"
                fieldClassName="col-span-3 sm:col-span-1"
              />
            </div>
          </Section>

          <UnitsSection
            form={form}
            offer={referenceOffer(form, refPick)}
            setForm={setForm}
            updateUnit={updateUnit}
            errors={errors.errors}
            clearError={errors.clear}
          />

          <BarcodesSection
            form={form}
            setForm={setForm}
            errors={errors.errors}
            clearError={errors.clear}
          />

          <Section title="Stock alert and status">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="low-stock" className="text-[13px] font-medium text-ink-muted">
                  Warn when stock falls to
                </label>
                <div className="flex gap-2">
                  <IntegerInput
                    id="low-stock"
                    value={form.lowStockQty}
                    onChange={(v) => update({ lowStockQty: v })}
                    placeholder="—"
                    className="w-24"
                  />
                  <select
                    aria-label="Unit for the stock alert"
                    value={form.lowStockUnitId}
                    onChange={(e) => update({ lowStockUnitId: e.target.value })}
                    className={inputClass(false, 'w-auto')}
                  >
                    {form.units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label || 'Unnamed unit'}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="text-xs text-ink-subtle">Leave empty for no low-stock warning.</p>
              </div>
              <Checkbox
                label="Active"
                checked={form.isActive}
                onChange={(v) => update({ isActive: v })}
                hint="Disabled products stay in stock records but cannot be sold or purchased."
              />
            </div>
          </Section>
        </fieldset>
      </div>
      <ConfirmDialog
        open={confirmDiscard}
        title="Discard unsaved changes?"
        confirmLabel="Discard changes"
        tone="danger"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      >
        Changes to this product have not been saved.
      </ConfirmDialog>
    </Dialog>
  );
}

function Section({
  title,
  description,
  children,
  aside,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2.5 flex items-end justify-between gap-3 border-b border-line pb-1.5">
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {description && <p className="text-xs text-ink-subtle">{description}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function UnitsSection({
  form,
  offer,
  setForm,
  updateUnit,
  errors,
  clearError,
}: {
  form: ProductForm;
  offer: ReturnType<typeof referenceOffer>;
  setForm: Dispatch<SetStateAction<ProductForm>>;
  updateUnit: (id: string, patch: Partial<UnitRow>) => void;
  errors: Record<string, string>;
  clearError: (path?: string) => void;
}) {
  const unitsError = errors['units'] ?? errors['defaultUnitId'];
  return (
    <Section
      title="Units and prices"
      description="Stock is counted in the base unit. Packs contain a whole number of base units. Each unit has its own price."
      aside={
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus aria-hidden className="size-4" />}
          disabled={form.units.length >= 8}
          onClick={() =>
            setForm((f) => ({
              ...f,
              units: [
                ...f.units,
                { id: newId(), label: '', factor: '', price: '', sellable: true, inUse: false },
              ],
            }))
          }
        >
          Add pack size
        </Button>
      }
    >
      <div
        role="table"
        aria-label="Units and prices"
        className="overflow-hidden rounded-lg border border-line"
      >
        <div
          role="row"
          className="grid grid-cols-[3.25rem_minmax(0,1fr)_12.5rem_8.5rem_3rem_2.25rem] items-center gap-2 bg-surface-muted px-3 py-1.5 text-xs font-semibold text-ink-subtle"
        >
          <span role="columnheader">Default</span>
          <span role="columnheader">Unit</span>
          <span role="columnheader">Contains</span>
          <span role="columnheader" className="text-right">
            Price
          </span>
          <span role="columnheader" className="text-center">
            Sold
          </span>
          <span role="columnheader" className="sr-only">
            Remove
          </span>
        </div>
        {form.units.map((u, i) => {
          const isBase = u.factor === '1' && form.units.findIndex((x) => x.factor === '1') === i;
          const listedPrice = offer?.unitId === u.id ? offer.price : null;
          const suggestion =
            !listedPrice && (!isBase || u.price === '') ? suggestPrice(form, u.id) : null;
          const priceError = errors[`units.${i}.pricePaisa`];
          const factorError = errors[`units.${i}.baseUnitsPerUnit`];
          const labelError = errors[`units.${i}.label`];
          return (
            <div key={u.id} role="row" className="border-t border-line px-3 py-2">
              <div className="grid grid-cols-[3.25rem_minmax(0,1fr)_12.5rem_8.5rem_3rem_2.25rem] items-center gap-2">
                <span role="cell" className="flex justify-center">
                  <input
                    type="radio"
                    name="default-unit"
                    aria-label={`Default selling unit: ${u.label || 'unnamed'}`}
                    checked={form.defaultUnitId === u.id}
                    disabled={!u.sellable}
                    onChange={() => setForm((f) => ({ ...f, defaultUnitId: u.id }))}
                    className="size-4 accent-accent-600"
                  />
                </span>
                <span role="cell" className="min-w-0">
                  <input
                    aria-label={isBase ? 'Base unit name' : `Unit ${i + 1} name`}
                    value={u.label}
                    placeholder={isBase ? 'Tablet' : 'Strip, Box…'}
                    onChange={(e) => {
                      const label = e.target.value;
                      clearError(`units.${i}.label`);
                      setForm((f) => ({
                        ...f,
                        units: f.units.map((x) => (x.id === u.id ? { ...x, label } : x)),
                        baseUnitPlural:
                          isBase && !f.pluralEdited ? autoPlural(label) : f.baseUnitPlural,
                      }));
                    }}
                    aria-invalid={Boolean(labelError) || undefined}
                    className={inputClass(Boolean(labelError))}
                  />
                </span>
                <span
                  role="cell"
                  className="flex min-w-0 items-center gap-1.5 text-[13px] text-ink-subtle"
                >
                  {isBase ? (
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0 rounded bg-accent-50 px-1.5 py-0.5 text-xs font-medium text-accent-700">
                        Base
                      </span>
                      <input
                        aria-label="Base unit plural"
                        value={form.baseUnitPlural}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            baseUnitPlural: e.target.value,
                            pluralEdited: true,
                          }))
                        }
                        title="Plural used for stock, e.g. 1,240 tablets"
                        className={inputClass(
                          Boolean(errors['baseUnitPlural']),
                          'h-8 min-w-0 px-2 text-xs',
                        )}
                      />
                    </span>
                  ) : (
                    <>
                      <IntegerInput
                        aria-label={`${u.label || 'Unit'} contains how many ${form.baseUnitPlural}`}
                        value={u.factor}
                        onChange={(v) => {
                          updateUnit(u.id, { factor: v === '1' ? '' : v });
                          clearError(`units.${i}.baseUnitsPerUnit`);
                        }}
                        disabled={u.inUse}
                        invalid={Boolean(factorError)}
                        className="w-16"
                        placeholder="10"
                      />
                      <span className="truncate">{form.baseUnitPlural || 'base units'}</span>
                      {u.inUse && (
                        <Lock
                          aria-label="Locked: stock recorded in this unit"
                          className="size-3.5 shrink-0"
                        />
                      )}
                    </>
                  )}
                </span>
                <span role="cell">
                  <MoneyInput
                    aria-label={`Price per ${u.label || 'unit'}`}
                    aria-describedby={listedPrice ? 'listed-price-hint' : undefined}
                    value={u.price}
                    onKeyDown={(e) => {
                      if (
                        listedPrice &&
                        e.key === 'Tab' &&
                        !e.shiftKey &&
                        !e.ctrlKey &&
                        !e.altKey &&
                        !e.metaKey &&
                        !e.nativeEvent.isComposing &&
                        !e.currentTarget.value
                      ) {
                        updateUnit(u.id, { price: listedPrice });
                        clearError(`units.${i}.pricePaisa`);
                      }
                    }}
                    onChange={(v) => {
                      updateUnit(u.id, { price: v });
                      clearError(`units.${i}.pricePaisa`);
                    }}
                    invalid={Boolean(priceError)}
                    placeholder={listedPrice ?? (u.sellable ? '0.00' : 'Not sold')}
                  />
                </span>
                <span role="cell" className="flex justify-center">
                  <input
                    type="checkbox"
                    aria-label={`${u.label || 'Unit'} is sold`}
                    checked={u.sellable}
                    onChange={(e) => {
                      const sellable = e.target.checked;
                      setForm((f) => {
                        const units = f.units.map((x) => (x.id === u.id ? { ...x, sellable } : x));
                        const fallback = units.find((x) => x.sellable)?.id ?? f.defaultUnitId;
                        return {
                          ...f,
                          units,
                          defaultUnitId:
                            !sellable && f.defaultUnitId === u.id ? fallback : f.defaultUnitId,
                        };
                      });
                    }}
                    className="size-4 accent-accent-600"
                  />
                </span>
                <span role="cell" className="flex justify-center">
                  {!isBase && (
                    <button
                      type="button"
                      aria-label={`Remove ${u.label || 'unit'}`}
                      title={
                        u.inUse ? 'Removing hides this unit; past records keep it.' : 'Remove unit'
                      }
                      onClick={() =>
                        setForm((f) => {
                          const units = f.units.filter((x) => x.id !== u.id);
                          return {
                            ...f,
                            units,
                            barcodes: f.barcodes.filter((b) => b.unitId !== u.id),
                            defaultUnitId:
                              f.defaultUnitId === u.id
                                ? (units.find((x) => x.sellable)?.id ?? units[0]!.id)
                                : f.defaultUnitId,
                            lowStockUnitId:
                              f.lowStockUnitId === u.id ? units[0]!.id : f.lowStockUnitId,
                          };
                        })
                      }
                      className="rounded p-1.5 text-ink-subtle hover:bg-surface-sunken hover:text-danger-700"
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </button>
                  )}
                </span>
              </div>
              {listedPrice && (
                <p id="listed-price-hint" className="mt-1 text-right text-xs text-ink-subtle">
                  Press <Kbd>Tab</Kbd> to use the DRAP pack price of Rs {listedPrice} or type your
                  own price.
                </p>
              )}
              {(labelError || factorError || priceError || suggestion !== null) && (
                <div className="mt-1 grid grid-cols-[3.25rem_minmax(0,1fr)_12.5rem_8.5rem_3rem_2.25rem] gap-2 text-xs">
                  <span />
                  <span role="alert" className="font-medium text-danger-700">
                    {labelError}
                  </span>
                  <span role="alert" className="font-medium text-danger-700">
                    {factorError}
                  </span>
                  <span className="text-right">
                    {priceError ? (
                      <span role="alert" className="font-medium text-danger-700">
                        {priceError}
                      </span>
                    ) : (
                      suggestion !== null &&
                      formatPaisa(paisa(suggestion), { symbol: null }).replace(/,/g, '') !==
                        u.price && (
                        <button
                          type="button"
                          onClick={() =>
                            updateUnit(u.id, {
                              price: formatPaisa(paisa(suggestion), { symbol: null }).replace(
                                /,/g,
                                '',
                              ),
                            })
                          }
                          className="rounded px-1 font-medium text-accent-700 underline-offset-2 hover:underline"
                          title="Proportional to another unit's price. Click to use it; you can still edit it."
                        >
                          Use {formatPaisa(paisa(suggestion))}?
                        </button>
                      )
                    )}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {unitsError && (
        <p role="alert" className="mt-1.5 text-xs font-medium text-danger-700">
          {unitsError}
        </p>
      )}
      {form.units.some((u) => u.inUse) && (
        <p className="mt-1.5 flex items-center gap-1 text-xs text-ink-subtle">
          <Lock aria-hidden className="size-3" /> Pack sizes with recorded stock are locked so stock
          history stays correct. Add a new unit instead.
        </p>
      )}
    </Section>
  );
}

function BarcodesSection({
  form,
  setForm,
  errors,
  clearError,
}: {
  form: ProductForm;
  setForm: Dispatch<SetStateAction<ProductForm>>;
  errors: Record<string, string>;
  clearError: (path?: string) => void;
}) {
  const largest = [...form.units].sort((a, b) => Number(b.factor || 0) - Number(a.factor || 0))[0];
  const [code, setCode] = useState('');
  const [unitId, setUnitId] = useState(largest?.id ?? '');
  const [entryError, setEntryError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const effectiveUnit = form.units.some((u) => u.id === unitId) ? unitId : (largest?.id ?? '');

  const addBarcode = async () => {
    const trimmed = code.trim();
    if (!trimmed) return;
    if (trimmed.length < 4 || /\s/.test(trimmed))
      return setEntryError('Barcode must be at least 4 characters without spaces');
    if (form.barcodes.some((b) => b.code === trimmed))
      return setEntryError('This barcode is already listed');
    setChecking(true);
    const r = await call('checkBarcode', { code: trimmed, productId: form.isNew ? null : form.id });
    setChecking(false);
    if (r.ok && !r.data.available) return setEntryError(`Already used by ${r.data.usedBy}`);
    setForm((f) => ({
      ...f,
      barcodes: [...f.barcodes, { key: newId(), code: trimmed, unitId: effectiveUnit }],
    }));
    setCode('');
    setEntryError(null);
    inputRef.current?.focus();
  };

  const classified = code.trim() ? classifyBarcode(code) : null;
  const checkDigitWarning =
    classified &&
    classified.kind !== 'UNKNOWN' &&
    classified.kind !== 'GS1-ELEMENT-STRING' &&
    !classified.checkDigitValid;

  return (
    <Section
      title="Barcodes"
      description="Each barcode identifies one pack size. Scanning it at checkout adds that unit."
    >
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="relative">
            <ScanBarcode
              aria-hidden
              className="pointer-events-none absolute top-2 left-2.5 size-5 text-ink-subtle"
            />
            <input
              ref={inputRef}
              aria-label="Scan or type a barcode"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setEntryError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void addBarcode();
                }
              }}
              placeholder="Scan or type a barcode, then Enter"
              aria-invalid={Boolean(entryError) || undefined}
              className={inputClass(Boolean(entryError), 'pl-9 tabular')}
            />
          </div>
          {entryError ? (
            <p role="alert" className="mt-1 text-xs font-medium text-danger-700">
              {entryError}
            </p>
          ) : (
            checkDigitWarning && (
              <p className="mt-1 text-xs text-warn-700">
                {classified.kind} check digit does not match. Check the number — it may have been
                typed wrongly.
              </p>
            )
          )}
        </div>
        <select
          aria-label="Pack size for this barcode"
          value={effectiveUnit}
          onChange={(e) => setUnitId(e.target.value)}
          className={inputClass(false, 'w-36')}
        >
          {form.units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.label || 'Unnamed unit'}
            </option>
          ))}
        </select>
        <Button
          variant="secondary"
          icon={<Plus aria-hidden className="size-4" />}
          onClick={() => void addBarcode()}
          disabled={checking || !code.trim()}
        >
          Add
        </Button>
      </div>
      {form.barcodes.length > 0 ? (
        <ul
          className="mt-2 divide-y divide-line rounded-lg border border-line"
          aria-label="Barcodes"
        >
          {form.barcodes.map((b, i) => {
            const error = errors[`barcodes.${i}.code`] ?? errors[`barcodes.${i}.unitId`];
            return (
              <li key={b.key} className="px-3 py-1.5">
                <div className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 truncate font-mono text-sm tabular">
                    {b.code}
                  </span>
                  <select
                    aria-label={`Pack size for barcode ${b.code}`}
                    value={b.unitId}
                    onChange={(e) => {
                      const next = e.target.value;
                      clearError(`barcodes.${i}.unitId`);
                      setForm((f) => ({
                        ...f,
                        barcodes: f.barcodes.map((x) =>
                          x.key === b.key ? { ...x, unitId: next } : x,
                        ),
                      }));
                    }}
                    className={inputClass(false, 'h-8 w-36')}
                  >
                    {form.units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label || 'Unnamed unit'}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label={`Remove barcode ${b.code}`}
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        barcodes: f.barcodes.filter((x) => x.key !== b.key),
                      }))
                    }
                    className="rounded p-1.5 text-ink-subtle hover:bg-surface-sunken hover:text-danger-700"
                  >
                    <Trash2 aria-hidden className="size-4" />
                  </button>
                </div>
                {error && (
                  <p role="alert" className="mt-0.5 text-xs font-medium text-danger-700">
                    {error}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <Notice className="mt-2">
          No barcode yet. The product can still be found by name at checkout.
        </Notice>
      )}
    </Section>
  );
}
