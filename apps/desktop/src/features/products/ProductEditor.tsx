import { Receiving, blankReceipt, receiving } from './Receiving';
import type { Receipt } from './Receiving';
import { RetailPicker, presets } from './Retail';
import { ProductImage } from './ProductImage';
import type { ImageEdit } from './ProductImage';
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
  startPack,
  suggestedContainer,
} from './productForm';
import type { ProductForm, UnitRow } from './productForm';
import { RackField } from './Rack';
import { PackFields } from './PackFields';
import { ReferencePicker } from './ReferencePicker';
import type { ReferencePick } from './ReferencePicker';
import { useToast } from '../../components/Toast';

type SelectedPack = ReferencePick & { original: ProductForm };

function matchesReference(form: ProductForm, original: ProductForm) {
  return !(
    form.brandName !== original.brandName ||
    form.manufacturer !== original.manufacturer ||
    form.dosageForm !== original.dosageForm ||
    form.strength !== original.strength ||
    form.genericName !== original.genericName ||
    original.units.some(
      (old, i) =>
        old.id !== form.units[i]?.id ||
        old.label !== form.units[i]?.label ||
        old.factor !== form.units[i]?.factor,
    )
  );
}

/** A catalogue price belongs to one listed pack, never to an inferred unit or a replacement row. */
function referenceOffer(form: ProductForm, pick: SelectedPack | null) {
  if (!pick || !form.isNew || pick.eligiblePricePaisa === null) return null;
  const { original } = pick;
  if (!matchesReference(form, original)) return null;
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
  purchase,
  onView,
}: {
  open: boolean;
  /** null = new product */
  product: ProductDetail | null;
  readOnly: boolean;
  onClose: () => void;
  onSaved: (saved: ProductDetail, addAnother: boolean, unit?: string, receipt?: Receipt) => void;
  purchase?: { query: string; invoice: string; lines: number };
  onView?: (item: ProductDetail) => void;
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
  const clearPackErrors = () => {
    for (const key of Object.keys(errors.errors)) {
      if (/^(units|barcodes|defaultUnitId|lowStockUnitId|baseUnitPlural)(\.|$)/.test(key))
        errors.clear(key);
    }
  };

  const [size, setSize] = useState('');
  const [rack, setRack] = useState(product?.rack ?? '');
  const [lookup, showLookup] = useState(!product);
  const [findOnly, showFindOnly] = useState(!!purchase);
  const [query, setQuery] = useState(purchase?.query ?? '');
  const [other, setOther] = useState(!!product?.retailType);
  const [brand, setBrand] = useState(product?.retailType?.brand ?? '');
  const [type, setType] = useState(product?.retailType?.label ?? '');
  const [receipt, setReceipt] = useState(blankReceipt);
  const [image, setImage] = useState<ImageEdit>();
  const [loading, setLoading] = useState(false);
  const typed = type.trim().toLowerCase();
  const preset = presets.find(
    (t) => t.label.toLowerCase() === typed || t.aliases.some((a) => a.toLowerCase() === typed),
  );
  const retailType = other
    ? {
        brand,
        key:
          product?.retailType?.label === type
            ? product.retailType.key
            : (preset?.key ?? 'other-custom'),
        label:
          product?.retailType?.label === type
            ? type
            : preset?.label || type.trim() || 'Other / Custom',
      }
    : undefined;
  const hasReceipt = !!(receipt.quantity || receipt.batchNo || receipt.unitCost || receipt.expiry);
  const [rename, setRename] = useState<{ label: string; apply: () => void } | null>(null);
  function renameBase(label: string, after = () => {}, confirm = false) {
    const current = form.units[0];
    if (!current || (!confirm && current.label === label)) {
      after();
      return;
    }
    const apply = () => {
      setForm((prev) => ({
        ...prev,
        baseUnitPlural: autoPlural(label),
        units: prev.units.map((u, i) => (i ? u : { ...u, label })),
      }));
      clearPackErrors();
      after();
    };
    if (
      confirm ||
      hasReceipt ||
      form.units.length > 1 ||
      current.price ||
      pendingCode ||
      form.barcodes.length
    )
      setRename({ label, apply });
    else apply();
  }
  const [custom, setCustom] = useState(!!product);
  const [pending, ask] = useState<null | (() => void)>(null);
  const [chosen, choose] = useState<ProductDetail | null>(null);
  const [pendingCode, rememberCode] = useState('');
  const saving = useRef(false);
  function replace(action: () => void) {
    if (
      hasReceipt ||
      form.barcodes.length ||
      size.trim() ||
      pendingCode ||
      refPick ||
      form.units.some((u) => u.price || (u.factor && u.factor !== '1')) ||
      custom
    )
      ask(() => action);
    else action();
  }
  function resetPack(next: ProductForm) {
    setReceipt(blankReceipt);
    setType('');
    setBrand('');
    setSize('');
    setForm(next);
    setCustom(false);
    setRefPick(null);
    clearPackErrors();
    rememberCode('');
    setMessage(null);
  }
  function manual(nonMedicine: boolean) {
    replace(() => {
      const name = form.brandName || (/^\d+$/.test(query.trim()) ? '' : query.trim());
      setOther(nonMedicine);
      showLookup(false);
      showFindOnly(false);
      resetPack(
        startPack(
          {
            ...form,
            brandName: name,
            dosageForm: '',
            genericName: '',
            strength: nonMedicine !== other ? '' : form.strength,
          },
          nonMedicine ? ['Piece'] : [],
        ),
      );
    });
  }
  function pickReference(p: ReferencePick) {
    replace(() => {
      const original = formFromReference(form, p.medicine, p.pack, p.eligiblePricePaisa);
      const offer = referenceOffer(original, { ...p, original });
      if (p.acceptPrice && offer) {
        const exact = original.units.find((u) => u.id === offer.unitId);
        if (exact && !exact.price)
          original.units = original.units.map((u) =>
            u === exact ? { ...u, price: offer.price } : u,
          );
      }
      resetPack(original);
      setRefPick({
        ...p,
        original: { ...original, units: original.units.map((u) => ({ ...u, price: '' })) },
      });
      setCustom(true);
      setOther(false);
      showLookup(false);
      showFindOnly(false);
      for (const key of ['brandName', 'genericName', 'manufacturer', 'strength', 'dosageForm'])
        errors.clear(key);
    });
  }
  async function selectExisting(id: string, code?: string) {
    const r = await call('getProduct', { id });
    if (!r.ok || !r.data.isActive) {
      setMessage(r.ok ? 'This product is disabled.' : r.error.message);
      return;
    }
    const item = r.data;
    const exact = item.barcodes.find((b) => b.code === code);
    const accept = () => {
      if (!purchase) {
        onView?.(item);
        return;
      }
      if (exact || item.units.length === 1)
        onSaved(item, false, exact?.unitId ?? item.units[0]!.id);
      else choose(item);
    };
    if (dirty) ask(() => accept);
    else accept();
  }
  function invalid(fields: Record<string, string>) {
    errors.set(fields);
    setMessage('Please correct the highlighted fields.');
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>('dialog[open] [aria-invalid=true]');
      el?.closest('details')?.setAttribute('open', '');
      el?.focus();
    });
  }
  const dirty =
    brand !== (product?.retailType?.brand ?? '') ||
    image !== undefined ||
    type !== (product?.retailType?.label ?? '') ||
    hasReceipt ||
    !!size ||
    rack !== (product?.rack ?? '') ||
    !!pendingCode ||
    JSON.stringify(form) !== baseline;
  const update = (patch: Partial<ProductForm>) => {
    for (const key of Object.keys(patch)) errors.clear(key);
    setForm((f) => ({ ...f, ...patch }));
  };
  const updateUnit = (id: string, patch: Partial<UnitRow>) =>
    setForm((f) => ({ ...f, units: f.units.map((u) => (u.id === id ? { ...u, ...patch } : u)) }));

  const requestClose = () =>
    busy ? undefined : dirty && !readOnly ? setConfirmDiscard(true) : onClose();

  const save = async (addAnother: boolean) => {
    if (
      readOnly ||
      busy ||
      loading ||
      rename ||
      saving.current ||
      findOnly ||
      chosen ||
      pending ||
      confirmDiscard
    )
      return;
    if (product && !dirty) {
      onSaved(product, false);
      return;
    }
    if (refPick && !matchesReference(form, refPick.original)) {
      const old = referenceOffer(refPick.original, { ...refPick, original: refPick.original });
      if (old && form.units.some((u) => u.id === old.unitId && u.price === old.price)) {
        setMessage('Pack details changed. Clear the catalogue price and enter your selling price.');
        return;
      }
    }
    if (pendingCode) {
      setMessage('Add or remove the typed barcode before saving.');
      return;
    }
    if (!form.units.length) {
      setMessage('Choose the form and selling unit first.');
      return;
    }
    const { input, errors: clientErrors } = toInput(form);
    if (!form.brandName.trim()) clientErrors['brandName'] = 'Enter a name';
    if (!custom && form.units.some((u) => !u.label.trim()))
      clientErrors['units.0.label'] = 'Enter a selling unit';
    if (Object.keys(clientErrors).length) {
      invalid(clientErrors);
      setMessage('Please correct the highlighted fields.');
      return;
    }
    if (size.trim() && !refPick && !other && !product) {
      input.dosageForm = [form.dosageForm, size.trim()].join(' ');
      if (input.dosageForm.length > 40) {
        setMessage('Shorten the size so form and size fit 40 characters.');
        return;
      }
    }
    if (
      !custom &&
      form.units.slice(1).some((u) => !/^\d+$/.test(u.factor) || Number(u.factor) < 2)
    ) {
      invalid(
        Object.fromEntries(
          form.units.flatMap((u, i) =>
            i && (!/^\d+$/.test(u.factor) || Number(u.factor) < 2)
              ? [['units.' + i + '.baseUnitsPerUnit', 'Enter a whole number above one']]
              : [],
          ),
        ),
      );
      return;
    }
    if (rack !== (product?.rack ?? '')) input.rack = rack;
    if (retailType) input.retailType = retailType;
    if (image !== undefined) input.photoPixels = image?.pixels ?? null;
    const count = receiving(form, receipt);
    if (!product && hasReceipt) {
      if (count.err || !count.unit || count.cost === null) {
        setMessage(count.err || 'Check the received stock.');
        return;
      }
      if (!purchase)
        input.opening = {
          unitId: count.unit.id,
          quantity: count.q,
          batchNo: receipt.batchNo,
          expiryDate: count.iso,
          unitCostPaisa: count.cost,
        };
    }
    saving.current = true;
    setBusy(true);
    setMessage(null);
    const r = await call('saveProduct', input);
    if (!r.ok) {
      saving.current = false;
      setBusy(false);
      invalid(r.error.fieldErrors ?? {});
      setMessage(r.error.message);
      return;
    }
    errors.set({});
    if (refPick && matchesReference(form, refPick.original)) {
      // Record which exact reference pack this product is (audited). The product is saved either way.
      const l = await call('linkReferencePack', {
        productId: r.data.id,
        medicineId: refPick.medicineId,
        packId: refPick.packId,
      });
      setRefPick(null);
      if (!l.ok) toast('warn', `Saved, but not linked to the reference: ${l.error.message}`);
    }
    saving.current = false;
    setBusy(false);
    onSaved(
      r.data,
      addAnother,
      purchase && hasReceipt ? count.unit?.id : form.defaultUnitId,
      purchase && hasReceipt ? { ...receipt, unitId: count.unit!.id } : undefined,
    );
    if (addAnother) {
      const next = emptyForm();
      setType('');
      setBrand('');
      setReceipt(blankReceipt);
      setImage(undefined);
      setRack('');
      setQuery('');
      setOther(false);
      setCustom(false);
      showLookup(true);
      rememberCode('');
      setRefPick(null);
      setSize('');
      setForm(next);
      setBaseline(JSON.stringify(next));
      requestAnimationFrame(() => document.getElementById('product-brand')?.focus());
    }
  };

  function selectForm(dosageForm: string) {
    if (form.dosageForm === dosageForm) return;
    replace(() => {
      const label = suggestedContainer(dosageForm);
      resetPack(startPack({ ...form, dosageForm }, label ? [label] : []));
      showLookup(false);
      errors.clear('dosageForm');
    });
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void save(false);
    }
  };

  const stock = (prices?: ReactNode) =>
    !product && !readOnly && form.units.length > 0 ? (
      <Receiving
        prices={prices}
        f={form}
        r={receipt}
        purchase={!!purchase}
        update={(r) => {
          setReceipt(r);
          setMessage(null);
        }}
      />
    ) : null;
  const title = findOnly
    ? 'Find and add a product'
    : readOnly
      ? 'Product details'
      : product
        ? 'Edit product'
        : 'Add product';
  return (
    <Dialog
      open={open}
      onClose={requestClose}
      variant="sheet"
      width="max-w-[52rem]"
      title={title}
      initialFocus={readOnly ? undefined : findOnly ? 'input' : '#product-brand'}
      description={
        purchase ? (
          <span>
            New purchase · {purchase.invoice} · {purchase.lines} lines stay open
          </span>
        ) : readOnly ? (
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
            {!product && !purchase && (
              <Button
                variant="secondary"
                onClick={() => void save(true)}
                disabled={busy || loading || !form.units.length}
              >
                Save &amp; add another
              </Button>
            )}
            {!findOnly && !chosen && (
              <Button
                variant="primary"
                onClick={() => void save(false)}
                disabled={busy || loading || !form.units.length}
              >
                {busy ? 'Saving…' : purchase ? 'Save & return to purchase' : 'Save product'}
              </Button>
            )}
          </>
        )
      }
    >
      <div onKeyDown={onKeyDown}>
        <fieldset disabled={readOnly || busy} className="space-y-4">
          {chosen ? (
            <div className="space-y-3">
              <h3>
                {chosen.brandName} {chosen.strength} · Choose the purchased pack
              </h3>
              {chosen.units.map((u) => (
                <Button key={u.id} variant="secondary" onClick={() => onSaved(chosen, false, u.id)}>
                  {u.label} × {u.baseUnitsPerUnit}
                </Button>
              ))}
              <Button variant="ghost" onClick={() => choose(null)}>
                Back
              </Button>
            </div>
          ) : (
            <>
              {!product && !findOnly && (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant={!other ? 'primary' : 'secondary'}
                    onClick={() => {
                      if (other) manual(false);
                    }}
                  >
                    Medicine
                  </Button>
                  <Button
                    size="sm"
                    variant={other ? 'primary' : 'secondary'}
                    onClick={() => {
                      if (!other) manual(true);
                    }}
                  >
                    Other product
                  </Button>
                  {!other && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto"
                      onClick={() => showLookup(!lookup)}
                    >
                      {lookup
                        ? 'Hide search'
                        : refPick
                          ? 'Change catalogue pack'
                          : 'Search catalogue'}
                    </Button>
                  )}
                </div>
              )}
              {lookup && !product && (
                <ReferencePicker
                  key={form.id}
                  initial={query}
                  onQuery={setQuery}
                  onUse={(id, code) => void selectExisting(id, code)}
                  onPick={pickReference}
                />
              )}
              {findOnly ? (
                <div className="flex gap-3">
                  <Button variant="secondary" onClick={() => manual(false)}>
                    Enter medicine manually
                  </Button>
                  <Button variant="secondary" onClick={() => manual(true)}>
                    Add other product
                  </Button>
                </div>
              ) : (
                <>
                  <Section title={other ? 'Product' : lookup ? 'Or enter it manually' : 'Medicine'}>
                    <div className={other ? 'grid grid-cols-8 gap-3' : 'grid grid-cols-6 gap-3'}>
                      {other && (
                        <RetailPicker
                          value={type}
                          type={setType}
                          change={setType}
                          choose={(item) => {
                            if (item.key === 'other-custom' || product || custom)
                              setType(item.label);
                            else renameBase(item.suggestedUnit, () => setType(item.label));
                          }}
                        />
                      )}
                      <TextField
                        id="product-brand"
                        label={other ? 'Product name' : product ? 'Brand name' : 'Medicine name'}
                        required
                        value={form.brandName}
                        onChange={(v) => {
                          update({ brandName: v });
                          errors.clear('brandName');
                        }}
                        error={errors.get('brandName')}
                        placeholder={other ? 'e.g. Orange juice' : 'e.g. Panadol'}
                        fieldClassName="col-span-2"
                      />
                      <TextField
                        label={other ? 'Size (optional)' : 'Strength'}
                        value={form.strength}
                        onChange={(v) => update({ strength: v })}
                        error={errors.get('strength')}
                        placeholder={other ? 'As printed' : '500 mg'}
                        fieldClassName="col-span-2"
                      />
                      {!other &&
                        (product || refPick ? (
                          <TextField
                            label="Dosage form"
                            value={form.dosageForm}
                            onChange={(v) => update({ dosageForm: v })}
                            error={errors.get('dosageForm')}
                            list="dosage-forms"
                            fieldClassName="col-span-3 sm:col-span-2"
                          />
                        ) : (
                          <label className="col-span-2 text-[13px] font-medium text-ink-muted">
                            Medicine form
                            <select
                              aria-label="Medicine form"
                              className={inputClass(false, 'mt-1')}
                              value={form.dosageForm}
                              onChange={(e) => selectForm(e.target.value)}
                            >
                              <option value="">Choose form</option>
                              {[...DOSAGE_FORMS, 'Other'].map((d) => (
                                <option key={d}>{d}</option>
                              ))}
                            </select>
                          </label>
                        ))}
                      {other && (
                        <TextField
                          fieldClassName="col-span-2"
                          label="Brand (optional)"
                          maxLength={100}
                          value={brand}
                          onChange={setBrand}
                        />
                      )}
                      <datalist id="dosage-forms">
                        {DOSAGE_FORMS.map((d) => (
                          <option key={d} value={d} />
                        ))}
                      </datalist>
                    </div>
                  </Section>

                  {!product && !other && !refPick && !form.dosageForm && (
                    <div className="flex flex-wrap gap-2">
                      {['Tablet', 'Capsule', 'Syrup', 'Injection', 'Cream', 'Drops', 'Other'].map(
                        (d) => (
                          <Button
                            key={d}
                            size="sm"
                            variant="secondary"
                            onClick={() => selectForm(d)}
                          >
                            {d}
                          </Button>
                        ),
                      )}
                    </div>
                  )}
                  {!product && !other && !form.dosageForm && !refPick && (
                    <p className="rounded-lg bg-surface-muted p-3 text-sm">
                      Choose the form to see the right packaging and price fields.
                    </p>
                  )}
                  {refPick && !matchesReference(form, refPick.original) && (
                    <Notice>
                      Pack details changed. Saving will not link this entry to the catalogue.
                    </Notice>
                  )}
                  {refPick && (
                    <p className="text-sm">
                      {refPick.description} · {form.genericName} · {form.manufacturer}
                    </p>
                  )}
                  {custom ? (
                    <UnitsSection
                      form={form}
                      offer={referenceOffer(form, refPick)}
                      setForm={setForm}
                      updateUnit={updateUnit}
                      errors={errors.errors}
                      clearError={errors.clear}
                    />
                  ) : (
                    (other || form.dosageForm) && (
                      <PackFields
                        size={size}
                        setSize={setSize}
                        key={form.units[0]?.id ?? form.dosageForm}
                        form={form}
                        change={update}
                        other={other}
                        suggestions={
                          preset ? [preset.suggestedUnit, ...preset.otherSuggestions] : []
                        }
                        rename={(label, confirm) => renameBase(label, undefined, confirm)}
                        receiving={hasReceipt}
                        stock={stock}
                        replace={(labels) => replace(() => resetPack(startPack(form, labels)))}
                        errors={errors.errors}
                        clear={errors.clear}
                        custom={() => setCustom(true)}
                      />
                    )
                  )}
                  {custom && stock()}
                  {product && (
                    <p className="rounded-xl bg-surface-muted p-3 text-sm">
                      On hand · {product.onHandBase ?? '—'} {product.baseUnitPlural}. Use Inventory
                      to record another batch or adjust stock.
                    </p>
                  )}
                  {form.units.length > 0 && (
                    <div className="grid grid-cols-[minmax(9rem,1fr)_minmax(0,2fr)] items-start gap-3">
                      <RackField value={rack} onChange={setRack} />
                      <BarcodesSection
                        key={form.units[0]?.id}
                        remember={rememberCode}
                        purchase={!!purchase}
                        selectExisting={(id, code) => void selectExisting(id, code)}
                        form={form}
                        setForm={setForm}
                        errors={errors.errors}
                        clearError={errors.clear}
                      />
                    </div>
                  )}
                  <details className="rounded-xl border border-line p-3">
                    <summary className="cursor-pointer text-sm font-semibold">
                      More options · Image, SKU and stock alert
                    </summary>
                    {!readOnly && (
                      <fieldset disabled={loading}>
                        <ProductImage
                          setLoading={setLoading}
                          change={setImage}
                          product={{
                            photo: image === undefined ? product?.photo : image?.preview,
                            retailType,
                            brandName: form.brandName,
                            dosageForm: form.dosageForm,
                            retailUnit: form.units[0]?.label,
                          }}
                        />
                      </fieldset>
                    )}
                    <div className="my-4 grid grid-cols-6 gap-3">
                      {!other && (
                        <TextField
                          label="Generic name"
                          value={form.genericName}
                          onChange={(v) => update({ genericName: v })}
                          error={errors.get('genericName')}
                          placeholder="Active ingredient(s)"
                          hint="Shown separately from the brand at checkout."
                          fieldClassName="col-span-6 sm:col-span-3"
                        />
                      )}{' '}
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
                    <Section title="Stock alert and status">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor="low-stock"
                            className="text-[13px] font-medium text-ink-muted"
                          >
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
                          <p className="text-xs text-ink-subtle">
                            Leave empty for no low-stock warning.
                          </p>
                        </div>
                        <Checkbox
                          label="Active"
                          checked={form.isActive}
                          onChange={(v) => update({ isActive: v })}
                          hint="Disabled products stay in stock records but cannot be sold or purchased."
                        />
                      </div>
                    </Section>
                  </details>
                </>
              )}
            </>
          )}
        </fieldset>
      </div>
      <ConfirmDialog
        open={!!rename}
        title="Change selling unit?"
        confirmLabel="Change unit"
        onCancel={() => setRename(null)}
        onConfirm={() => {
          rename?.apply();
          setRename(null);
        }}
      >
        Keep all quantities, prices and barcodes with the new unit {rename?.label || 'you enter'}?
        Review the pack counts before saving.
      </ConfirmDialog>
      <ConfirmDialog
        open={!!pending}
        title="Replace the current product details?"
        confirmLabel="Replace"
        onCancel={() => ask(null)}
        onConfirm={() => {
          pending?.();
          ask(null);
        }}
      >
        This replaces packaging, prices, codes and receiving details.
      </ConfirmDialog>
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
  remember,
  purchase,
  selectExisting,
  form,
  setForm,
  errors,
  clearError,
}: {
  remember: (code: string) => void;
  purchase: boolean;
  selectExisting: (id: string, code: string) => void;
  form: ProductForm;
  setForm: Dispatch<SetStateAction<ProductForm>>;
  errors: Record<string, string>;
  clearError: (path?: string) => void;
}) {
  const largest = [...form.units].sort((a, b) => Number(b.factor || 0) - Number(a.factor || 0))[0];
  const [code, setCode] = useState('');
  const [owner, setOwner] = useState<{ id: string; unit: string } | null>(null);
  const [unitId, setUnitId] = useState(largest?.id ?? '');
  const [entryError, setEntryError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const effectiveUnit = form.units.some((u) => u.id === unitId) ? unitId : (largest?.id ?? '');

  const addBarcode = async () => {
    if (checking) return;
    const trimmed = code.trim();
    if (!trimmed) return;
    if (trimmed.length < 4 || /\s/.test(trimmed))
      return setEntryError('Barcode must be at least 4 characters without spaces');
    if (form.barcodes.some((b) => b.code === trimmed))
      return setEntryError('This barcode is already listed');
    setChecking(true);
    const r = await call('checkBarcode', { code: trimmed, productId: form.isNew ? null : form.id });
    setChecking(false);
    if (inputRef.current?.value.trim() !== trimmed) return;
    if (!r.ok) return setEntryError(r.error.message);
    if (!r.data.available) {
      setEntryError('Already used by ' + r.data.usedBy);
      const list = await call('listProducts', { query: trimmed, status: 'all', limit: 12 });
      if (list.ok)
        for (const x of list.data.items) {
          const detail = await call('getProduct', { id: x.id });
          if (!detail.ok) continue;
          const match = detail.data.barcodes.find((b) => b.code === trimmed);
          if (match && inputRef.current?.value.trim() === trimmed) {
            setOwner({
              id: x.id,
              unit: detail.data.units.find((u) => u.id === match.unitId)?.label ?? '',
            });
            break;
          }
        }
      return;
    }
    setForm((f) => ({
      ...f,
      barcodes: [...f.barcodes, { key: newId(), code: trimmed, unitId: effectiveUnit }],
    }));
    setCode('');
    remember('');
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
    <Section title="Barcode (optional)">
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
                remember(e.target.value.trim());
                setOwner(null);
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
              {owner && (
                <>
                  <span> · {owner.unit}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setCode('');
                      remember('');
                      setOwner(null);
                      setEntryError(null);
                    }}
                  >
                    Remove code
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => selectExisting(owner.id, code.trim())}
                  >
                    {purchase ? 'Use existing' : 'View existing item'}
                  </Button>
                </>
              )}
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
