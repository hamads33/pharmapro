import { ImagePlus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { TextField, useFieldErrors } from '../../components/form';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { call } from '../../lib/bridge';
import { accentScale, applyAccent, useBranding } from '../../lib/branding';

const PRESETS = [
  '#6a5bc4',
  '#0e766b',
  '#1d4ed8',
  '#be185d',
  '#c2410c',
  '#15803d',
  '#0f172a',
  '#7c3aed',
];

/** Reads an image file and scales it to at most 256 px (PNG), so the logo stays small. */
function readLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 256 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('This file is not an image PharmaPro can read.'));
    img.src = url;
  });
}

/** Settings › Branding: the pharmacy's name, logo and colour across the app and its printouts. */
export function BrandingSection() {
  const { branding } = useBranding();
  // Re-mounted when the saved branding changes, so the form starts from it.
  return (
    <BrandingForm
      key={`${branding.appName}|${branding.accentHex}|${branding.logo?.length ?? 0}|${branding.tagline}`}
    />
  );
}

function BrandingForm() {
  const { branding, reload } = useBranding();
  const [form, setForm] = useState(branding);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const errors = useFieldErrors();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  // Live preview of the colour while choosing; restored if not saved.
  useEffect(() => {
    applyAccent(form.accentHex);
    return () => applyAccent(branding.accentHex);
  }, [form.accentHex, branding.accentHex]);

  const save = async () => {
    setBusy(true);
    const r = await call('saveBranding', form);
    setBusy(false);
    if (r.ok) {
      reload();
      toast('ok', 'Branding saved');
      setMessage(null);
    } else {
      errors.set(r.error.fieldErrors ?? {});
      setMessage(r.error.fieldErrors ? null : r.error.message);
    }
  };
  const scale = form.accentHex ? accentScale(form.accentHex) : null;

  return (
    <section className="rounded-2xl bg-surface shadow-md" data-testid="branding">
      <div className="border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">Branding</h2>
      </div>
      <div className="grid gap-6 px-5 py-4 text-sm lg:grid-cols-[1fr_18rem]">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label="Application name"
              value={form.appName ?? ''}
              onChange={(v) => setForm((f) => ({ ...f, appName: v || null }))}
              error={errors.get('appName')}
              hint="Shown in the window title and sidebar, e.g. “Shifa POS”."
            />
            <TextField
              label="Tagline"
              value={form.tagline ?? ''}
              onChange={(v) => setForm((f) => ({ ...f, tagline: v || null }))}
              error={errors.get('tagline')}
              hint="Optional, printed under the name on reports."
            />
          </div>
          <div>
            <p className="mb-2 font-medium">Brand colour</p>
            <div className="flex flex-wrap items-center gap-2">
              {PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  aria-pressed={form.accentHex === c}
                  onClick={() => setForm((f) => ({ ...f, accentHex: c }))}
                  className="size-9 rounded-full ring-offset-2 aria-pressed:ring-2 aria-pressed:ring-ink"
                  style={{ background: c }}
                />
              ))}
              <label className="ml-2 inline-flex items-center gap-2">
                <input
                  type="color"
                  value={form.accentHex ?? '#6a5bc4'}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, accentHex: e.target.value.toLowerCase() }))
                  }
                  className="size-9 cursor-pointer rounded-full border-0 bg-transparent"
                  aria-label="Custom colour"
                />
                <span className="text-ink-subtle">Custom</span>
              </label>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setForm((f) => ({ ...f, accentHex: null }))}
              >
                Default
              </Button>
            </div>
            {errors.get('accentHex') && (
              <p className="mt-1 text-danger-700">{errors.get('accentHex')}</p>
            )}
          </div>
          <div>
            <p className="mb-2 font-medium">Logo</p>
            <div className="flex items-center gap-3">
              <div className="flex size-20 items-center justify-center overflow-hidden rounded-2xl bg-surface-sunken">
                {form.logo ? (
                  <img src={form.logo} alt="Logo" className="size-full object-contain" />
                ) : (
                  <ImagePlus aria-hidden className="size-6 text-ink-subtle" />
                )}
              </div>
              <input
                ref={file}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  try {
                    const logo = await readLogo(f);
                    setForm((v) => ({ ...v, logo }));
                  } catch (err) {
                    setMessage((err as Error).message);
                  }
                }}
              />
              <Button onClick={() => file.current?.click()}>Choose image…</Button>
              {form.logo && (
                <Button
                  variant="danger"
                  icon={<Trash2 aria-hidden className="size-4" />}
                  onClick={() => setForm((f) => ({ ...f, logo: null }))}
                >
                  Remove
                </Button>
              )}
            </div>
            <p className="mt-1 text-xs text-ink-subtle">
              Used in the sidebar, window icon, sign-in screen, receipts and PDF reports.
            </p>
          </div>
          {message && <Notice tone="warning">{message}</Notice>}
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save branding'}
          </Button>
        </div>
        <div aria-label="Preview" className="rounded-[22px] bg-night p-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center overflow-hidden rounded-[14px] bg-white/10">
              {form.logo ? (
                <img src={form.logo} alt="" className="size-full object-cover" />
              ) : (
                <span aria-hidden>✳</span>
              )}
            </div>
            <div>
              <p className="font-semibold">{form.appName ?? 'PharmaPro'}</p>
              <p className="text-xs text-white/60">{form.tagline ?? 'Pharmacy POS'}</p>
            </div>
          </div>
          {scale && (
            <div className="mt-4 flex gap-1.5">
              {Object.values(scale).map((c) => (
                <span key={c} className="h-6 flex-1 rounded-md" style={{ background: c }} />
              ))}
            </div>
          )}
          <div className="mt-4 rounded-xl bg-white p-3 text-ink">
            <p className="text-xs text-ink-subtle">Preview</p>
            <p className="mt-1 font-medium text-accent-700">Paramol 500 mg</p>
            <span className="mt-2 inline-block rounded-full bg-accent-600 px-3 py-1 text-xs text-white">
              Selected
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
