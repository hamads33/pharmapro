import type { SVGProps } from 'react';

/**
 * Dosage-form icons (20px grid, 1.6 stroke, currentColor). Chosen from the product's form field,
 * or its name when the form is empty. Default: a pill.
 */
type Kind = 'tablet' | 'capsule' | 'bottle' | 'injection' | 'tube' | 'drops' | 'inhaler' | 'sachet';

export function formKind(form: string, name = ''): Kind {
  // The form field decides; the name is only a fallback when the form says nothing.
  return kindOf(form) ?? kindOf(name) ?? 'capsule';
}

function kindOf(text: string): Kind | null {
  const f = text.toLowerCase();
  if (!f.trim()) return null;
  if (/inhal|aerosol|rotacap|\bmdi\b|\bpuff/.test(f)) return 'inhaler';
  if (/inj|syringe|vial|ampou?le|\bamp\b|insulin|infusion|\biv\b/.test(f)) return 'injection';
  if (/drop|\bgtt|eye|ear|nasal|spray/.test(f)) return 'drops';
  if (/cream|oint|gel\b|tube|lotion|paste|\bung/.test(f)) return 'tube';
  if (/syr|susp|solution|liquid|elixir|mixture|bottle|\bsyp\b|\bmix\b/.test(f)) return 'bottle';
  if (/sachet|powder|granul|\bors\b/.test(f)) return 'sachet';
  if (/cap/.test(f)) return 'capsule';
  if (/tab|caplet|lozenge|eff/.test(f)) return 'tablet';
  return null;
}

const paths: Record<Kind, React.ReactNode> = {
  // Round tablet seen at an angle: top face with a score line, and its edge.
  tablet: (
    <>
      <ellipse cx="10" cy="8" rx="7" ry="3.5" />
      <path d="M3 8v2.5C3 12.4 6.1 14 10 14s7-1.6 7-3.5V8" />
      <path d="M7.2 6.3 12.8 9.7" />
    </>
  ),
  // Two-tone capsule (the default "pill"): one half filled.
  capsule: (
    <>
      <path d="M8.6 3.9a3.6 3.6 0 0 1 5.1 0l2.4 2.4a3.6 3.6 0 0 1 0 5.1l-4.7 4.7a3.6 3.6 0 0 1-5.1 0l-2.4-2.4a3.6 3.6 0 0 1 0-5.1Z" />
      <path
        d="M6.25 6.25 3.9 8.6a3.6 3.6 0 0 0 0 5.1l2.4 2.4a3.6 3.6 0 0 0 5.1 0l2.35-2.35Z"
        fill="currentColor"
      />
    </>
  ),
  // Syrup / suspension bottle.
  bottle: (
    <>
      <path d="M8 2.5h4v2.5H8z" />
      <path d="M7.5 5h5l1 2.2v8.3A2 2 0 0 1 11.5 17.5h-3a2 2 0 0 1-2-2V7.2Z" />
      <path d="M6.5 10.5h7" />
    </>
  ),
  // Syringe: plunger, barrel with marks, needle.
  injection: (
    <>
      <path d="m14.5 2.5 3 3M16 4l-2.5 2.5" />
      <path d="m12.5 5 2.5 2.5-7.5 7.5H5v-2.5z" />
      <path d="m5 15-2.5 2.5M9 9l1 1M7.5 10.5l1 1" />
    </>
  ),
  // Ointment tube.
  tube: (
    <>
      <path d="M6 3.5h8l-1 9H7z" />
      <path d="M7 12.5h6v1.5a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z" />
      <path d="M8.5 15v2.5h3V15M6 6h8" />
    </>
  ),
  // Dropper.
  drops: (
    <>
      <path d="M8.5 2.5h3v3h-3z" />
      <path d="M8 5.5h4v6.5a2 2 0 0 1-4 0z" />
      <path d="M10 15.5c-.8 1-1.2 1.6-1.2 2.1a1.2 1.2 0 0 0 2.4 0c0-.5-.4-1.1-1.2-2.1Z" />
    </>
  ),
  // Metered-dose inhaler.
  inhaler: (
    <>
      <path d="M9 2.5h4v8H9z" />
      <path d="M7 9.5h7.5v4.5a3 3 0 0 1-3 3H7z" />
      <path d="M4 13h3M3.5 15.5H7" />
    </>
  ),
  // Sachet / powder.
  sachet: (
    <>
      <path d="M5 4.5h10v11H5z" />
      <path d="M5 7h10M7.5 4.5 8.5 3h3l1 1.5" />
    </>
  ),
};

export function FormIcon({
  form,
  name,
  ...props
}: { form: string; name?: string } & SVGProps<SVGSVGElement>) {
  const kind = formKind(form, name);
  return (
    <svg
      viewBox="0 0 20 20"
      width={20}
      height={20}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-form={kind}
      {...props}
    >
      {paths[kind]}
    </svg>
  );
}
