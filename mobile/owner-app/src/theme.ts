/** Same look as the desktop redesign: night ink, lavender accent, soft grey canvas. */
export const C = {
  canvas: '#F2F2F5',
  surface: '#FFFFFF',
  night: '#14141F',
  night2: '#24243A',
  ink: '#16161D',
  muted: '#5C5C6E',
  subtle: '#8A8A9C',
  line: '#E6E6EC',
  accent: '#8B7CF6',
  accentSoft: '#EEEBFF',
  accentInk: '#5B4BD1',
  ok: '#15803D',
  okSoft: '#E8F7EE',
  warn: '#B45309',
  warnSoft: '#FDF3E3',
  bad: '#B42318',
  badSoft: '#FDECEA',
  white: '#FFFFFF',
} as const;

export const F = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  light: 'PlusJakartaSans_300Light',
} as const;

export const R = { sm: 12, md: 18, lg: 24, xl: 30, pill: 999 } as const;

export const shadow = {
  shadowColor: '#14141F',
  shadowOpacity: 0.07,
  shadowRadius: 18,
  shadowOffset: { width: 0, height: 8 },
  elevation: 3,
} as const;

/** Card gradients (lavender, mint, peach) used for the headline tiles. */
export const GRADIENTS = {
  lavender: ['#B7ACFF', '#8B7CF6'],
  mint: ['#BDF0DC', '#7FD8B4'],
  peach: ['#FFD9C2', '#FFB38A'],
  night: ['#2A2A44', '#14141F'],
} as const;
