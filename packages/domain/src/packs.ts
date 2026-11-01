/**
 * Medicine names and pack sizes as DRAP lists them, turned into PharmaPro's product shape, and the
 * tablet / strip / box pack template. Pure functions: nothing here creates products or stock.
 */
const FORMS: Array<[RegExp, string, string, string]> = [
  // pattern, dosage form, base unit, base plural
  [/\btab(let)?s?\b/i, 'Tablet', 'Tablet', 'tablets'],
  [/\bcap(sule)?s?\b/i, 'Capsule', 'Capsule', 'capsules'],
  [/\bsyrup\b/i, 'Syrup', 'Bottle', 'bottles'],
  [/\bsusp(ension)?\b/i, 'Suspension', 'Bottle', 'bottles'],
  [/\bdrops?\b/i, 'Drops', 'Bottle', 'bottles'],
  [/\binj(ection)?\b|\bvial\b|\bampoule\b/i, 'Injection', 'Vial', 'vials'],
  [/\binfusion\b/i, 'Infusion', 'Bottle', 'bottles'],
  [/\bcream\b/i, 'Cream', 'Tube', 'tubes'],
  [/\bointment\b/i, 'Ointment', 'Tube', 'tubes'],
  [/\bgel\b/i, 'Gel', 'Tube', 'tubes'],
  [/\blotion\b/i, 'Lotion', 'Bottle', 'bottles'],
  [/\binhaler\b/i, 'Inhaler', 'Inhaler', 'inhalers'],
  [/\bsachets?\b/i, 'Sachet', 'Sachet', 'sachets'],
  [/\bpowder\b/i, 'Powder', 'Pack', 'packs'],
  [/\bsuppositor(y|ies)\b/i, 'Suppository', 'Suppository', 'suppositories'],
  [/\bspray\b/i, 'Spray', 'Bottle', 'bottles'],
];
const STRENGTH =
  /(\d+(?:\.\d+)?\s?(?:mg|mcg|µg|g|ml|iu|%|units?)(?:\s?\/\s?\d*(?:\.\d+)?\s?(?:mg|ml|g|tab|dose))?(?:\s?\+\s?\d+(?:\.\d+)?\s?(?:mg|mcg|g|ml|iu))*)/i;

export interface ParsedMedicineName {
  brandName: string;
  strength: string;
  dosageForm: string;
  baseUnit: string;
  basePlural: string;
}

/** "Panadol 500mg Tablet" → brand Panadol, strength 500mg, form Tablet. */
export function parseMedicineName(name: string): ParsedMedicineName {
  const clean = name.replace(/\s+/g, ' ').trim();
  const form = FORMS.find(([re]) => re.test(clean));
  const strength = STRENGTH.exec(clean)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
  let brand = clean;
  if (strength) brand = brand.replace(strength, ' ');
  if (form) brand = brand.replace(form[0], ' ');
  brand =
    brand
      .replace(/\s+/g, ' ')
      .replace(/[\s,/-]+$/, '')
      .trim() || clean;
  return {
    brandName: brand.slice(0, 120),
    strength: strength.slice(0, 40),
    dosageForm: form?.[1] ?? '',
    baseUnit: form?.[2] ?? 'Pack',
    basePlural: form?.[3] ?? 'packs',
  };
}

export interface PackShape {
  /** Base units per strip (blister), when the pack is strips. */
  perStrip: number | null;
  /** Strips per box, when the pack is a box of strips. */
  stripsPerBox: number | null;
  /** Base units in one DRAP pack (the unit the DRAP price is for). */
  perPack: number;
}

/**
 * DRAP pack sizes, in the many ways they are written: "(10x10's pack)", "10 x 10's", "2x14’s",
 * "20's", "20s", "20,s", "20" (counts), "100ml", "120 ml x 1's", "2 x 5ml" (bottles/vials/tubes).
 */
export function parsePackSize(pack: string): PackShape {
  const p = pack
    .replace(/[()]/g, ' ')
    .replace(/[’`´]/g, "'")
    .replace(/,s\b/gi, "'s")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const volume = '(?:ml|g|gm|mg|l|mcg)';
  // "120 ml x 1's", "100mlx2": count of bottles/tubes.
  const volThenCount = new RegExp(`\\d+(?:\\.\\d+)?\\s*${volume}\\s*[x×]\\s*(\\d+)`).exec(p);
  if (volThenCount)
    return { perStrip: null, stripsPerBox: null, perPack: Math.max(1, Number(volThenCount[1])) };
  // "2 x 5ml": count of bottles/ampoules.
  const countThenVol = new RegExp(`(\\d+)\\s*[x×]\\s*\\d+(?:\\.\\d+)?\\s*${volume}\\b`).exec(p);
  if (countThenVol)
    return { perStrip: null, stripsPerBox: null, perPack: Math.max(1, Number(countThenVol[1])) };
  const grid = /(\d+)\s*[x×]\s*(\d+)/.exec(p);
  if (grid) {
    const strips = Number(grid[1]);
    const per = Number(grid[2]);
    return { perStrip: per, stripsPerBox: strips, perPack: strips * per };
  }
  if (new RegExp(`\\d\\s*${volume}\\b`).test(p))
    return { perStrip: null, stripsPerBox: null, perPack: 1 };
  const count = /(\d+)\s*'?s\b/.exec(p) ?? /^(\d+)$/.exec(p) ?? /^(\d+)\b/.exec(p);
  const n = count ? Number(count[1]) : 1;
  return { perStrip: null, stripsPerBox: null, perPack: Math.max(1, n) };
}

export interface TemplateUnit {
  label: string;
  baseUnitsPerUnit: number;
  pricePaisa: number | null;
}

/**
 * Tablet / strip / box template. The price is for one `priceOf` unit; the other units' prices
 * are proportional (rounded to whole paisa), and the person can change any of them before saving.
 */
export function packUnits(input: {
  baseUnit: string;
  perStrip: number | null;
  stripsPerBox: number | null;
  pricePaisa: number | null;
  priceOf: 'box' | 'strip' | 'base';
}): TemplateUnit[] {
  const { perStrip, stripsPerBox } = input;
  const perBox = perStrip && stripsPerBox ? perStrip * stripsPerBox : null;
  const basePrice =
    input.pricePaisa === null
      ? null
      : input.priceOf === 'box' && perBox
        ? input.pricePaisa / perBox
        : input.priceOf === 'strip' && perStrip
          ? input.pricePaisa / perStrip
          : input.pricePaisa;
  const at = (factor: number) => (basePrice === null ? null : Math.round(basePrice * factor));
  const units: TemplateUnit[] = [{ label: input.baseUnit, baseUnitsPerUnit: 1, pricePaisa: at(1) }];
  if (perStrip && perStrip > 1)
    units.push({ label: 'Strip', baseUnitsPerUnit: perStrip, pricePaisa: at(perStrip) });
  if (perBox && stripsPerBox && stripsPerBox > 1)
    units.push({
      label: 'Box',
      baseUnitsPerUnit: perBox,
      pricePaisa: input.priceOf === 'box' ? input.pricePaisa : at(perBox),
    });
  if (input.priceOf === 'strip' && perStrip && units[1]) units[1].pricePaisa = input.pricePaisa;
  return units;
}
