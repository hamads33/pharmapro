/** Same look as the desktop: warm neutral canvas, white cards, near-black, one sage accent. */
export const C = {
  canvas: '#F2F1EE',
  surface: '#FFFFFF',
  night: '#1C1917',
  night2: '#292524',
  ink: '#1C1917',
  muted: '#44403C',
  subtle: '#78716C',
  line: '#EEECE8',
  accent: '#4D7C5F',
  accentSoft: '#E8F0EA',
  accentInk: '#3E664D',
  ok: '#15803D',
  okSoft: '#ECFDF3',
  warn: '#B45309',
  warnSoft: '#FFFAEB',
  bad: '#DC2626',
  badSoft: '#FEF2F2',
  white: '#FFFFFF',
} as const;

export const F = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  light: 'PlusJakartaSans_300Light',
} as const;

export const R = { sm: 12, md: 16, lg: 24, xl: 24, pill: 999 } as const;

export const shadow = {
  shadowColor: '#1C1917',
  shadowOpacity: 0.03,
  shadowRadius: 2,
  shadowOffset: { width: 0, height: 1 },
  elevation: 0,
} as const;

/** Headline tiles: the desktop's sand totals gradient, a soft sage and near-black. */
export const GRADIENTS = {
  lavender: ['#F5EDE4', '#EDE6DA'],
  mint: ['#EEF4EF', '#E1ECE4'],
  peach: ['#F5EDE4', '#EDE6DA'],
  night: ['#292524', '#1C1917'],
} as const;
