/** Same look as the desktop: neutral canvas, white panels and ink controls. */
export const C = {
  canvas: '#F5F5F5',
  surface: '#FFFFFF',
  night: '#0A0A0A',
  night2: '#262626',
  ink: '#0A0A0A',
  muted: '#404040',
  subtle: '#696969',
  line: '#E5E5E5',
  accent: '#0A0A0A',
  accentSoft: '#EEEEEE',
  accentInk: '#262626',
  ok: '#15803D',
  okSoft: '#ECFDF3',
  warn: '#B45309',
  warnSoft: '#FFFAEB',
  bad: '#DC2626',
  badSoft: '#FEF2F2',
  white: '#FFFFFF',
} as const;

export const F = {
  regular: 'Outfit_400Regular',
  medium: 'Outfit_500Medium',
  semibold: 'Outfit_600SemiBold',
  bold: 'Outfit_700Bold',
  light: 'Outfit_300Light',
} as const;

export const R = { sm: 10, md: 14, lg: 18, xl: 22, pill: 999 } as const;

export const shadow = {
  shadowColor: '#0A0A0A',
  shadowOpacity: 0.03,
  shadowRadius: 2,
  shadowOffset: { width: 0, height: 1 },
  elevation: 0,
} as const;

/** Headline tiles: the desktop's sand totals gradient, a soft sage and near-black. */
export const GRADIENTS = {
  lavender: ['#FFFFFF', '#F5F5F5'],
  mint: ['#FAFAFA', '#EEEEEE'],
  peach: ['#FFFFFF', '#F5F5F5'],
  night: ['#262626', '#0A0A0A'],
} as const;
