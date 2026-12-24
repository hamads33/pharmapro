import { CircleAlert, CircleCheck, Printer, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type {
  PharmacyProfile,
  PharmacyProfileInput,
  PrinterSetup,
  PrintOutcomeView,
  ReceiptDesignInput,
  ReceiptFormatInput,
} from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import {
  Checkbox,
  IntegerInput,
  Field,
  SelectField,
  TextAreaField,
  TextField,
  useFieldErrors,
} from '../../components/form';
import { Segmented } from '../../components/ListTable';
import { Notice } from '../../components/Notice';
import { StatusIndicator } from '../../components/StatusIndicator';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { formatDateTime } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { ReceiptPreviewFrame } from '../printing/ReceiptPreviewFrame';

function Card({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-surface shadow-md">
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-5 py-2.5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {aside}
      </div>
      <div className="space-y-4 px-5 py-4">{children}</div>
    </section>
  );
}

function AdminNote() {
  return (
    <Notice title="Administrator only">
      Only an administrator can change receipt and printer settings.
    </Notice>
  );
}

// ---------------------------------------------------------------------------------------------
// Pharmacy profile (receipt header)
// ---------------------------------------------------------------------------------------------

export function PharmacyProfileSection({ onSaved }: { onSaved: () => void }) {
  const profile = useIpcQuery('getPharmacyProfile', undefined);
  if (!profile.data) return <Card title="Pharmacy profile">Loading…</Card>;
  return (
    <ProfileForm
      key={profile.data.updatedAt ?? 'new'}
      profile={profile.data}
      onSaved={() => {
        profile.reload();
        onSaved();
      }}
    />
  );
}

function ProfileForm({ profile, onSaved }: { profile: PharmacyProfile; onSaved: () => void }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const errors = useFieldErrors();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<PharmacyProfileInput>({
    name: profile.name,
    address1: profile.address1,
    address2: profile.address2,
    phone: profile.phone,
    licenceNo: profile.licenceNo,
    footer: profile.footer,
  });
  const set = (k: keyof PharmacyProfileInput) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    errors.clear(k);
  };
  const save = async () => {
    setBusy(true);
    const r = await call('savePharmacyProfile', form);
    setBusy(false);
    if (!r.ok) {
      errors.set(r.error.fieldErrors ?? {});
      toast('warn', r.error.message);
      return;
    }
    toast(
      'ok',
      'Pharmacy profile saved. New receipts use it; past receipts keep what they printed.',
    );
    onSaved();
  };
  return (
    <Card
      title="Pharmacy profile"
      aside={
        !profile.configured && (
          <span className="text-xs font-medium text-warn-700">
            Not set up — receipts print without a header
          </span>
        )
      }
    >
      {!isAdmin && <AdminNote />}
      <fieldset disabled={!isAdmin || busy} className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Pharmacy name"
          required
          value={form.name}
          onChange={set('name')}
          error={errors.get('name')}
          fieldClassName="sm:col-span-2"
          placeholder="As printed on receipts"
          maxLength={60}
        />
        <TextField
          label="Address line 1"
          value={form.address1}
          onChange={set('address1')}
          error={errors.get('address1')}
          maxLength={60}
        />
        <TextField
          label="Address line 2"
          value={form.address2}
          onChange={set('address2')}
          error={errors.get('address2')}
          placeholder="City"
          maxLength={60}
        />
        <TextField
          label="Phone"
          value={form.phone}
          onChange={set('phone')}
          error={errors.get('phone')}
          placeholder="03xx-xxxxxxx"
          maxLength={30}
        />
        <TextField
          label="Licence number"
          value={form.licenceNo}
          onChange={set('licenceNo')}
          error={errors.get('licenceNo')}
          hint="Optional. Licence type depends on province (D-01)."
          maxLength={40}
        />
        <TextAreaField
          label="Receipt footer"
          value={form.footer}
          onChange={set('footer')}
          error={errors.get('footer')}
          fieldClassName="sm:col-span-2"
          hint="Printed at the bottom of every receipt, e.g. a thank-you note. Up to 200 characters."
          maxLength={200}
        />
      </fieldset>
      {isAdmin && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-ink-subtle">
            Each sale keeps the profile it was sold under, so reprints match the original receipt.
          </p>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save profile'}
          </Button>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Receipt layout (paper, margins, size) with live preview
// ---------------------------------------------------------------------------------------------

export function ReceiptLayoutSection({ onSaved }: { onSaved: () => void }) {
  const { isAdmin } = useAuth();
  const setup = useIpcQuery('getPrinterSetup', undefined);
  if (!isAdmin)
    return (
      <Card title="Receipt layout">
        <AdminNote />
      </Card>
    );
  if (!setup.data)
    return (
      <Card title="Receipt layout">
        {setup.status === 'error' ? setup.error.message : 'Loading…'}
      </Card>
    );
  return (
    <LayoutForm
      key={JSON.stringify(setup.data.settings)}
      setup={setup.data}
      onSaved={() => {
        setup.reload();
        onSaved();
      }}
    />
  );
}

const DEFAULT_DESIGN: ReceiptDesignInput = {
  showLogo: false,
  headerAlign: 'center',
  shopNameSize: 'large',
  headerNote: null,
  showCashier: true,
  showItemNumbers: true,
  showSummary: true,
  showQr: false,
  policyNote: null,
  compact: false,
};
type ToggleKey =
  'showLogo' | 'showQr' | 'showCashier' | 'showItemNumbers' | 'showSummary' | 'compact';

type FormatText = Record<
  Exclude<keyof ReceiptFormatInput, 'paperWidthMm' | 'fontSize' | 'design'>,
  string
>;

function LayoutForm({ setup, onSaved }: { setup: PrinterSetup; onSaved: () => void }) {
  const toast = useToast();
  const errors = useFieldErrors();
  const f0 = setup.settings.format;
  const [paper, setPaper] = useState<58 | 80>(f0.paperWidthMm);
  const [fontSize, setFontSize] = useState(f0.fontSize);
  const [text, setText] = useState<FormatText>({
    printableWidthMm: String(f0.printableWidthMm),
    marginTopMm: String(f0.marginTopMm),
    marginRightMm: String(f0.marginRightMm),
    marginBottomMm: String(f0.marginBottomMm),
    marginLeftMm: String(f0.marginLeftMm),
  });
  const [design, setDesign] = useState<ReceiptDesignInput>(f0.design ?? DEFAULT_DESIGN);
  const [source, setSource] = useState<'sample' | 'latest'>('sample');
  const [busy, setBusy] = useState(false);
  const latest = useIpcQuery('listSales', { limit: 1 });
  const latestSaleId = latest.data?.items[0]?.id ?? null;

  const format: ReceiptFormatInput = {
    paperWidthMm: paper,
    fontSize,
    printableWidthMm: Number(text.printableWidthMm || 0),
    marginTopMm: Number(text.marginTopMm || 0),
    marginRightMm: Number(text.marginRightMm || 0),
    marginBottomMm: Number(text.marginBottomMm || 0),
    marginLeftMm: Number(text.marginLeftMm || 0),
    design,
  };
  const setD = <K extends keyof ReceiptDesignInput>(k: K, v: ReceiptDesignInput[K]) =>
    setDesign((d) => ({ ...d, [k]: v }));
  const toggle = (k: ToggleKey, label: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-muted">
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-[var(--color-night)]"
        checked={design[k]}
        onChange={(e) => setD(k, e.target.checked)}
      />
      <span>
        <span className="block text-[13px] font-medium">{label}</span>
        <span className="block text-xs text-ink-subtle">{hint}</span>
      </span>
    </label>
  );
  const previewInput = {
    source:
      source === 'latest' && latestSaleId
        ? { kind: 'sale' as const, saleId: latestSaleId }
        : { kind: 'sample' as const },
    format,
  };
  const preview = useIpcQuery('previewReceipt', previewInput, { debounceMs: 250 });
  // Problems found while previewing are shown on the fields straight away, before saving.
  const live = preview.status === 'error' ? (preview.error.fieldErrors ?? {}) : {};
  const fieldError = (k: string) => errors.get(`format.${k}`) ?? live[`format.${k}`];

  const field = (k: keyof FormatText, label: string, hint?: string) => (
    <Field label={label} hint={hint} error={fieldError(k)} id={`fmt-${k}`}>
      {({ id, describedBy, invalid }) => (
        <div className="flex items-center gap-1.5">
          <IntegerInput
            id={id}
            aria-describedby={describedBy}
            invalid={invalid}
            className="w-20"
            value={text[k]}
            onChange={(v) => {
              setText((t) => ({ ...t, [k]: v }));
              errors.clear(`format.${k}`);
            }}
          />
          <span className="text-xs text-ink-subtle">mm</span>
        </div>
      )}
    </Field>
  );

  const save = async () => {
    setBusy(true);
    const r = await call('savePrinterSettings', { ...setup.settings, format });
    setBusy(false);
    if (!r.ok) {
      errors.set(r.error.fieldErrors ?? {});
      toast('warn', r.error.message);
      return;
    }
    toast('ok', 'Receipt layout saved.');
    onSaved();
  };

  return (
    <Card title="Receipt layout">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_auto]">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <SelectField
              label="Paper width"
              hint="XP-T80Q: 80 mm"
              value={String(paper)}
              onChange={(v) => {
                const w = Number(v) as 58 | 80;
                setPaper(w);
                setText((t) => ({ ...t, printableWidthMm: w === 80 ? '72' : '48' }));
              }}
              options={[
                { value: '80', label: '80 mm' },
                { value: '58', label: '58 mm' },
              ]}
            />
            <SelectField
              label="Text size"
              value={fontSize}
              onChange={(v) => setFontSize(v as 'normal' | 'large')}
              options={[
                { value: 'normal', label: 'Normal' },
                { value: 'large', label: 'Large (easier to read)' },
              ]}
            />
          </div>
          {field(
            'printableWidthMm',
            'Printable width',
            'XP-T80Q prints 72 mm wide on 80 mm paper.',
          )}
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium text-ink-muted">Extra margins</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {field('marginTopMm', 'Top')}
              {field('marginBottomMm', 'Bottom')}
              {field('marginLeftMm', 'Left')}
              {field('marginRightMm', 'Right')}
            </div>
          </fieldset>
          <fieldset className="rounded-2xl border border-line p-4" data-testid="receipt-designer">
            <legend className="px-1 text-[13px] font-semibold">Design</legend>
            <div className="grid grid-cols-2 gap-4">
              <SelectField
                label="Receipt style"
                value={design.layout ?? 'standard'}
                onChange={(v) => setD('layout', v as 'standard' | 'classic')}
                options={[
                  { value: 'standard', label: 'Modern - stacked items' },
                  { value: 'classic', label: 'Classic - table, words & barcode' },
                ]}
              />
              <SelectField
                label="Header alignment"
                value={design.headerAlign}
                onChange={(v) => setD('headerAlign', v as 'center' | 'left')}
                options={[
                  { value: 'center', label: 'Centred' },
                  { value: 'left', label: 'Left' },
                ]}
              />
              <SelectField
                label="Pharmacy name size"
                value={design.shopNameSize}
                onChange={(v) => setD('shopNameSize', v as ReceiptDesignInput['shopNameSize'])}
                options={[
                  { value: 'normal', label: 'Normal' },
                  { value: 'large', label: 'Large' },
                  { value: 'xl', label: 'Extra large' },
                ]}
              />
              <TextField
                label="Header note"
                hint="Under the address, e.g. Open 24 hours"
                value={design.headerNote ?? ''}
                onChange={(v) => setD('headerNote', v || null)}
                maxLength={120}
              />
              <TextField
                label="Policy note"
                hint="At the bottom, e.g. return policy"
                value={design.policyNote ?? ''}
                onChange={(v) => setD('policyNote', v || null)}
                maxLength={120}
              />
            </div>
            <fieldset className="mt-4">
              <legend className="mb-2 text-[13px] font-semibold">Section text sizes</legend>
              <div className="grid grid-cols-2 gap-3">
                {(['header', 'meta', 'items', 'totals', 'total', 'footer'] as const).map(
                  (section) => (
                    <SelectField
                      key={section}
                      label={
                        {
                          header: 'Address and contact',
                          meta: 'Invoice details',
                          items: 'Products',
                          totals: 'Payment details',
                          total: 'Grand total',
                          footer: 'Footer',
                        }[section]
                      }
                      value={String(
                        design.sectionSizes?.[section] ?? (section === 'total' ? 17 : 12),
                      )}
                      onChange={(v) =>
                        setD('sectionSizes', {
                          header: 12,
                          meta: 12,
                          items: 12,
                          totals: 12,
                          total: 17,
                          footer: 12,
                          ...design.sectionSizes,
                          [section]: Number(v),
                        })
                      }
                      options={(section === 'total'
                        ? [14, 16, 17, 18, 20, 22, 24, 28]
                        : [10, 11, 12, 13, 14, 16, 18, 20]
                      ).map((n) => ({ value: String(n), label: `${n} px` }))}
                    />
                  ),
                )}
              </div>
            </fieldset>
            <fieldset className="mt-4 space-y-3">
              <legend className="text-[13px] font-semibold">Receipt logo</legend>
              <p className="text-xs text-ink-subtle">
                Upload a receipt-only logo, converted to black and white for thermal paper.
              </p>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Upload receipt logo"
                className="block w-full text-sm text-ink-muted"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  if (file.size > 5 * 1024 * 1024) {
                    toast('warn', 'Choose an image smaller than 5 MB.');
                    return;
                  }
                  const url = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result));
                    reader.onerror = () => reject(new Error('Could not read image'));
                    reader.readAsDataURL(file);
                  });
                  try {
                    const img = new Image();
                    img.src = url;
                    await img.decode();
                    const scale = Math.min(1, 384 / Math.max(img.width, img.height));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(img.width * scale));
                    canvas.height = Math.max(1, Math.round(img.height * scale));
                    const ctx = canvas.getContext('2d')!;
                    ctx.fillStyle = '#fff';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    for (let i = 0; i < pixels.data.length; i += 4) {
                      const value =
                        pixels.data[i]! * 0.299 +
                          pixels.data[i + 1]! * 0.587 +
                          pixels.data[i + 2]! * 0.114 >=
                        160
                          ? 255
                          : 0;
                      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
                    }
                    ctx.putImageData(pixels, 0, 0);
                    setDesign((d) => ({
                      ...d,
                      receiptLogo: canvas.toDataURL('image/png'),
                      showLogo: true,
                    }));
                  } catch {
                    toast('warn', 'This image could not be read. Choose a PNG or JPEG.');
                  } finally {
                    // Data URL is released with this upload handler.
                  }
                }}
              />
              <SelectField
                label="Logo width"
                value={String(design.logoWidthMm ?? 32)}
                onChange={(v) => setD('logoWidthMm', Number(v))}
                options={[16, 24, 32, 40, 48].map((n) => ({ value: String(n), label: `${n} mm` }))}
              />
              {design.receiptLogo && (
                <Button variant="ghost" size="sm" onClick={() => setD('receiptLogo', null)}>
                  Use branding logo instead
                </Button>
              )}
            </fieldset>
            <div className="mt-3 grid gap-1 sm:grid-cols-2">
              {toggle('showLogo', 'Print logo', 'From Settings › Branding, in black and white')}
              {toggle('showQr', 'QR code', 'Receipt number, date and total for quick returns')}
              {toggle('showCashier', 'Cashier name', 'Who made the sale')}
              {toggle('showItemNumbers', 'Line numbers', '1., 2., 3. before each medicine')}
              {toggle('showSummary', 'Items summary', 'Number of items and units')}
              {toggle('compact', 'Compact spacing', 'Tighter lines to save paper')}
            </div>
            <div className="mt-2 flex justify-end">
              <Button size="sm" variant="ghost" onClick={() => setDesign(DEFAULT_DESIGN)}>
                Reset design
              </Button>
            </div>
          </fieldset>
          <p className="text-xs text-ink-subtle">
            The paper is cut where the receipt ends, so long bills print as one continuous strip. If
            the left or right edge is cut off on paper, add a few millimetres of margin on that side
            and print a test.
          </p>
          <div className="flex justify-end">
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save layout'}
            </Button>
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-ink-muted">Preview (actual size)</span>
            <Segmented
              label="Preview content"
              value={source}
              onChange={setSource}
              options={[
                { value: 'sample', label: 'Sample' },
                ...(latestSaleId ? [{ value: 'latest' as const, label: 'Latest sale' }] : []),
              ]}
            />
          </div>
          <div className="rounded-lg bg-surface-sunken p-4">
            {preview.data ? (
              <ReceiptPreviewFrame
                html={preview.data.html}
                paperWidthMm={preview.data.paperWidthMm}
                title="Receipt preview"
              />
            ) : (
              <p className="w-72 text-sm text-ink-subtle">
                {preview.status === 'error' ? preview.error.message : 'Preparing preview…'}
              </p>
            )}
          </div>
          {preview.status === 'error' && preview.data && (
            <p className="text-xs text-danger-700">
              {Object.values(live)[0] ?? preview.error.message} — showing the last valid preview.
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Receipt printer: device, automatic printing, test print, honest status
// ---------------------------------------------------------------------------------------------

export function PrinterSection({ onChanged }: { onChanged: () => void }) {
  const { isAdmin } = useAuth();
  const setup = useIpcQuery('getPrinterSetup', undefined);
  if (!isAdmin)
    return (
      <Card title="Receipt printer">
        <AdminNote />
      </Card>
    );
  if (!setup.data)
    return (
      <Card title="Receipt printer">
        {setup.status === 'error' ? setup.error.message : 'Reading installed printers…'}
      </Card>
    );
  return (
    <PrinterForm
      key={JSON.stringify(setup.data.settings)}
      setup={setup.data}
      reload={() => {
        setup.reload();
        onChanged();
      }}
    />
  );
}

function PrinterForm({ setup, reload }: { setup: PrinterSetup; reload: () => void }) {
  const toast = useToast();
  const [printerName, setPrinterName] = useState(setup.settings.printerName ?? '');
  const [autoPrint, setAutoPrint] = useState(setup.settings.autoPrint);
  const [busy, setBusy] = useState<null | 'save' | 'test' | 'confirm'>(null);
  const [test, setTest] = useState<PrintOutcomeView | null>(null);
  const dirty =
    (printerName || null) !== setup.settings.printerName || autoPrint !== setup.settings.autoPrint;
  const simulatedMode = setup.driverMode === 'simulated';

  const options = setup.installed.map((p) => ({
    value: p.name,
    label: p.displayName + (p.reportedStatus && !p.simulated ? ` — ${p.reportedStatus}` : ''),
  }));
  if (setup.settings.printerName && setup.selectedMissing)
    options.unshift({
      value: setup.settings.printerName,
      label: `${setup.settings.printerName} — not installed`,
    });

  const save = async () => {
    setBusy('save');
    const r = await call('savePrinterSettings', {
      ...setup.settings,
      printerName: printerName || null,
      autoPrint,
    });
    setBusy(null);
    if (!r.ok) return toast('warn', r.error.message);
    toast('ok', 'Printer settings saved. Print a test receipt to check it.');
    reload();
  };
  const runTest = async () => {
    setBusy('test');
    setTest(null);
    const r = await call('printTestReceipt');
    setBusy(null);
    if (!r.ok) return toast('warn', r.error.message);
    setTest(r.data);
    reload();
  };
  const confirm = async (printedCorrectly: boolean) => {
    setBusy('confirm');
    const r = await call('confirmTestPrint', { printedCorrectly, note: '' });
    setBusy(null);
    if (!r.ok) return toast('warn', r.error.message);
    setTest(null);
    toast(
      printedCorrectly ? 'ok' : 'warn',
      printedCorrectly
        ? 'Recorded: the test receipt printed correctly.'
        : 'Recorded: the test receipt did not print correctly.',
    );
    reload();
  };

  const h = setup.health;
  const lastTest = setup.lastTest;
  const askConfirm = test?.outcome === 'completed' && !test.simulated;

  return (
    <div className="space-y-4">
      <Card
        title="Receipt printer"
        aside={
          <StatusIndicator
            state={h.state}
            label={h.label}
            className="text-xs font-medium text-ink-muted"
          />
        }
      >
        {simulatedMode && (
          <Notice tone="preview" title="Simulated printer (test mode)">
            This development build prints to a simulated printer. Nothing comes out on paper and no
            result here proves that a real printer works. Installed copies of the app always use the
            Windows printer driver.
          </Notice>
        )}
        <p className="text-sm text-ink-muted">{h.detail}</p>
        {setup.listError && (
          <Notice tone="warning" title="Printer list unavailable">
            {setup.listError}
          </Notice>
        )}
        {!setup.listError && setup.installed.length === 0 && (
          <Notice tone="warning" title="No printers installed in Windows">
            Install the Xprinter XP-T80Q driver first (see “Set up the XP-T80Q” below), then press
            Refresh.
          </Notice>
        )}
        {setup.selectedMissing && (
          <Notice tone="warning" title="Selected printer not found">
            “{setup.settings.printerName}” is not installed in Windows now. Check the USB cable and
            the driver, or choose the printer again. Receipts wait safely until it is fixed.
          </Notice>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <SelectField
            label="Printer (installed in Windows)"
            value={printerName}
            onChange={setPrinterName}
            placeholder={options.length ? 'Choose the receipt printer' : 'No printers found'}
            options={options}
            fieldClassName="min-w-72 flex-1"
            disabled={busy !== null}
          />
          <Button
            variant="secondary"
            disabled={busy !== null}
            icon={<RefreshCw aria-hidden className="size-4" />}
            onClick={reload}
          >
            Refresh
          </Button>
        </div>
        <Checkbox
          label="Print the receipt automatically after each sale"
          hint="Off: receipts wait in Sales history until someone presses Print."
          checked={autoPrint}
          onChange={setAutoPrint}
          disabled={busy !== null}
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {dirty && (
            <span className="mr-auto text-xs font-medium text-warn-700">Unsaved changes</span>
          )}
          <Button variant="primary" disabled={busy !== null || !dirty} onClick={() => void save()}>
            {busy === 'save' ? 'Saving…' : 'Save printer'}
          </Button>
        </div>
      </Card>

      <Card title="Test print">
        <p className="text-sm text-ink-muted">
          Prints a sample receipt marked “TEST RECEIPT · NOT A SALE”. No sale, stock or receipt
          number is used. Windows accepting the job does not prove paper came out, so check the
          printer and answer below.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            disabled={busy !== null || !setup.settings.printerName || dirty}
            icon={<Printer aria-hidden className="size-4" />}
            onClick={() => void runTest()}
          >
            {busy === 'test' ? 'Printing test…' : 'Print test receipt'}
          </Button>
          {!setup.settings.printerName && (
            <span className="text-xs text-ink-subtle">Choose and save a printer first.</span>
          )}
          {dirty && <span className="text-xs text-ink-subtle">Save the printer first.</span>}
        </div>
        {test && (
          <div
            role="status"
            className={
              test.outcome === 'completed'
                ? 'flex items-start gap-2 rounded-lg bg-surface-sunken px-3 py-2 text-[13px] text-ok-700'
                : 'flex items-start gap-2 rounded-lg bg-surface-sunken px-3 py-2 text-[13px] text-danger-700'
            }
          >
            {test.outcome === 'completed' ? (
              <CircleCheck aria-hidden className="mt-px size-4 shrink-0" />
            ) : (
              <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
            )}
            <span>
              {test.outcome === 'completed'
                ? test.simulated
                  ? 'The simulated printer accepted the test (nothing was printed on paper).'
                  : `Windows accepted the test receipt for “${test.printerName}”.`
                : test.message}
            </span>
          </div>
        )}
        {askConfirm && (
          <div className="rounded-lg border border-line px-3.5 py-3">
            <p className="text-sm font-semibold text-ink">
              Did the test receipt come out correctly?
            </p>
            <p className="mt-0.5 text-xs text-ink-subtle">
              Check: all text readable, nothing cut off at the edges, amounts lined up on the right,
              paper cut after the receipt.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={busy !== null}
                onClick={() => void confirm(true)}
              >
                Yes, it printed correctly
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy !== null}
                onClick={() => void confirm(false)}
              >
                No, there is a problem
              </Button>
            </div>
          </div>
        )}
        <dl className="grid grid-cols-[10rem_1fr] gap-y-1 text-[13px]">
          <dt className="text-ink-subtle">Last test</dt>
          <dd className="text-ink">
            {lastTest
              ? `${formatDateTime(lastTest.at)} · ${lastTest.outcome === 'completed' ? 'accepted by the driver' : lastTest.outcome}${lastTest.simulated ? ' (simulated)' : ''}`
              : 'Never'}
          </dd>
          <dt className="text-ink-subtle">Checked on paper</dt>
          <dd className="text-ink">
            {setup.confirmation
              ? `${formatDateTime(setup.confirmation.at)} by ${setup.confirmation.byName} on “${setup.confirmation.printerName}”`
              : 'Not yet confirmed by anyone'}
          </dd>
        </dl>
      </Card>

      <Card title="Set up the XP-T80Q">
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-muted">
          <li>
            Install the Windows driver from Xprinter (XP-T80Q / “80mm Series” printer driver) before
            plugging in.
          </li>
          <li>
            Connect the USB cable, switch the printer on and load 80 mm thermal paper (shiny side
            towards the print head).
          </li>
          <li>
            In Windows Settings › Printers, open the printer’s preferences: paper “80 × 3276 mm”
            (roll), cut after each document.
          </li>
          <li>
            Print a Windows test page from the printer’s properties to prove the driver works.
          </li>
          <li>
            Here: Refresh, choose the printer, Save, then Print test receipt and answer the
            question.
          </li>
        </ol>
        <p className="text-xs text-ink-subtle">
          Full guide: docs/PRINTER_SETUP.md. The app never shows a printer as working until a test
          receipt is confirmed on paper.
        </p>
      </Card>
    </div>
  );
}
