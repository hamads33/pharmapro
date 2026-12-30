import { useState } from 'react';
import { Package } from 'lucide-react';
import { presets } from './Retail';
const files = import.meta.glob<string>('./art/*.webp', { eager: true, import: 'default' });
type Product = {
  photo?: string | undefined;
  retailType?: { key: string } | undefined;
  dosageForm: string;
  brandName: string;
  retailUnit?: string | undefined;
};
export function artKey(p: Product) {
  const unit = p.retailUnit?.trim().toLowerCase() ?? '';
  const form = p.dosageForm.trim().toLowerCase();
  if (!p.retailType && form) {
    const variant = (form + ' ' + unit).replaceAll('-', ' ');
    if (/\beffervescent\b/.test(variant)) return 'effervescent';
    if (/\brespules?\b/.test(variant)) return 'respule';
    if (/\bampou?les?\b/.test(variant)) return 'ampoule';
    if (/infusion/.test(form) && /bottle/.test(variant)) return 'infusion-bottle';
    const match = variant
      .split(' ')
      .slice(0, form.split(' ').length)
      .join(' ')
      .match(
        /\b(tablet|capsule|syrup|suspension|drops|spray|injection|infusion|cream|gel|ointment|lotion|patch|inhaler|sachet|powder|suppository|syringe)s?\b/,
      );
    return match?.[1] ?? 'medicine-box';
  }
  const name = p.brandName.trim().toLowerCase();
  const preset = p.retailType
    ? presets.find((x) => x.key === p.retailType?.key)
    : presets.find((x) => [x.label, ...x.aliases].some((a) => a.toLowerCase() === name));
  const pack = Object.entries(preset?.packageArt ?? {}).find(
    ([k]) => k.toLowerCase() === unit,
  )?.[1];
  if (pack) return pack;
  if (
    preset &&
    preset.art !== 'generic-box' &&
    (!unit || unit === preset.suggestedUnit.toLowerCase())
  )
    return preset.art;
  return unit === 'bottle' ? 'generic-bottle' : 'generic-box';
}
export function Artwork({ product, className }: { product: Product; className: string }) {
  const key = artKey(product);
  const photo = product.photo?.startsWith('data:image/png;base64,') ? product.photo : undefined;
  const primary = photo ?? files['./art/' + key + '.webp'];
  const fallback = files['./art/' + (photo ? key : 'generic-box') + '.webp'];
  return (
    <Picture
      key={primary + ':' + fallback}
      primary={primary}
      fallback={fallback}
      className={className}
    />
  );
}
function Picture({
  primary,
  fallback,
  className,
}: {
  primary: string | undefined;
  fallback: string | undefined;
  className: string;
}) {
  const [fail, set] = useState(0);
  const url = fail === 0 ? primary : fail === 1 && fallback !== primary ? fallback : undefined;
  return url ? (
    <img
      className={className + ' object-contain'}
      src={url}
      alt=""
      loading="lazy"
      onError={() => set((f) => f + 1)}
    />
  ) : (
    <Package aria-hidden className={className} />
  );
}
