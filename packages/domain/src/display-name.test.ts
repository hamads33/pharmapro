import { describe, expect, it } from 'vitest';
import { displayName, displayNameText } from './display-name';

describe('displayName (display only)', () => {
  it.each([
    ['*AUGMENTIN 625MG TAB 2X6', 'Augmentin 625 mg Tab', '2×6'],
    ['*PANADOL 500MG TAB 20X10', 'Panadol 500 mg Tab', '20×10'],
    ['RISEK 20MG CAP 14S', 'Risek 20 mg Cap', "14's"],
    ['*CALPOL 120MG/5ML SYP 60ML', 'Calpol 120 mg/5 ml Syp 60 ml', null],
    ['FLAGYL DS 400MG TAB 2X10', 'Flagyl DS 400 mg Tab', '2×10'],
    ['INSULIN MIXTARD 30/70 100IU 10ML', 'Insulin Mixtard 30/70 100 IU 10 ml', null],
    ['DEPO-MEDROL 40MG INJ 1ML', 'Depo-Medrol 40 mg Inj 1 ml', null],
    ['*SURBEX Z TAB 30S', 'Surbex Z Tab', "30's"],
    ['VENTOLIN INHALER 100MCG', 'Ventolin Inhaler 100 mcg', null],
    ['METFORMIN HCL 500MG SR', 'Metformin HCl 500 mg SR', null],
    ['CALCIUM + VITAMIN D3 TAB', 'Calcium + Vitamin D3 Tab', null],
    // Mixed-case names keep their own capitalisation; only the marker and pack are cleaned.
    ["*Askprin 150mg Tablet 3 x 10's", 'Askprin 150mg Tablet', '3×10'],
    [
      'Prevenar 13V Suspension for Injection (1X50)',
      'Prevenar 13V Suspension for Injection',
      '1×50',
    ],
    ["Panadol 500mg Tablet (20's pack)", 'Panadol 500mg Tablet', "20's"],
    ['Equirab 1000 IU/5 ml', 'Equirab 1000 IU/5 ml', null],
    ['BRUFEN DS SUSPENSION 120ML', 'Brufen DS Suspension 120 ml', null],
    ['XYNOSINE NASAL SPRAY 0.1%', 'Xynosine Nasal Spray 0.1%', null],
  ])('%s', (raw, name, pack) => {
    expect(displayName(raw)).toEqual({ name, pack });
  });

  it('never returns an empty name and leaves short or blank input readable', () => {
    expect(displayName('*').name).toBe('*');
    expect(displayName('').name).toBe('');
    expect(displayName('ORS').name).toBe('ORS');
  });

  it('text form joins name and pack', () => {
    expect(displayNameText('*AUGMENTIN 625MG TAB 2X6')).toBe('Augmentin 625 mg Tab · 2×6');
    expect(displayNameText('Equirab 1000 IU/5 ml')).toBe('Equirab 1000 IU/5 ml');
  });
});
