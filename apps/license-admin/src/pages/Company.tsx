import { useEffect, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { Brand, useCompany } from '../Branding';
import type { Company } from '../Branding';
import { ApiError, post } from '../lib/api';
import { Button, Card, Field, Message } from '../ui';

export function CompanyPage() {
  const { company, update } = useCompany();
  const [form, setForm] = useState(company);
  useEffect(() => setForm(company), [company]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const field = (key: keyof Company) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Company branding</h1>
        <p className="mt-1 text-sm text-ink-subtle">
          Your company identity across sign-in and the administration console.
        </p>
      </div>
      <Message m={message} />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMessage(null);
          try {
            const saved = await post<Company>('/vendor/v1/company', form);
            update(saved);
            setForm(saved);
            setMessage({ ok: true, text: 'Company branding saved.' });
          } catch (err) {
            setMessage({
              ok: false,
              text: err instanceof ApiError ? err.message : 'Could not save company branding.',
            });
          } finally {
            setBusy(false);
          }
        }}
        className="space-y-5"
      >
        <Card title="Company identity">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company name" value={form.name} onChange={field('name')} required />
            <Field label="Tagline" value={form.tagline} onChange={field('tagline')} />
            <Field
              label="Support e-mail"
              value={form.supportEmail}
              onChange={field('supportEmail')}
              type="email"
            />
            <Field
              label="Company website"
              value={form.website}
              onChange={field('website')}
              placeholder="https://example.com"
            />
          </div>
        </Card>
        <Card title="Company logo">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex size-20 items-center justify-center rounded-xl border border-line bg-surface-muted">
              {form.logo ? (
                <img src={form.logo} alt="Logo preview" className="size-full object-contain" />
              ) : (
                <ImagePlus className="size-7 text-ink-subtle" aria-hidden />
              )}
            </div>
            <div className="space-y-2">
              <label className="block text-sm font-medium">
                Upload logo
                <input
                  className="mt-2 block max-w-full text-xs"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (
                      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
                      file.size > 200_000
                    ) {
                      setMessage({ ok: false, text: 'Use a PNG, JPEG or WebP logo under 200 KB.' });
                      e.target.value = '';
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => setForm((f) => ({ ...f, logo: String(reader.result) }));
                    reader.onerror = () =>
                      setMessage({ ok: false, text: 'Could not read the image.' });
                    reader.readAsDataURL(file);
                  }}
                />
              </label>
              <p className="text-xs text-ink-subtle">PNG, JPEG or WebP, up to 200 KB.</p>
              {form.logo && (
                <Button onClick={() => setForm((f) => ({ ...f, logo: null }))}>Remove logo</Button>
              )}
            </div>
          </div>
        </Card>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save company branding'}
        </Button>
      </form>
      <div className="rounded-xl border border-line bg-surface p-5">
        <p className="mb-3 text-xs text-ink-subtle">Current published identity</p>
        <Brand />
        <p className="mt-3 text-sm text-ink-subtle">{company.tagline}</p>
      </div>
    </div>
  );
}
