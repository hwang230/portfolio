export const P = {
  black: '#000000',
  navy: '#1D2B53',
  plum: '#7E2553',
  green: '#008751',
  brown: '#AB5236',
  dgray: '#5F574F',
  lgray: '#C2C3C7',
  white: '#FFF1E8',
  red: '#FF004D',
  orange: '#FFA300',
  yellow: '#FFEC27',
  lime: '#00E436',
  blue: '#29ADFF',
  lavender: '#83769C',
  pink: '#FF77A8',
  peach: '#FFCCAA',
} as const;

export type PaletteKey = keyof typeof P;
export type PaletteColor = (typeof P)[PaletteKey];

export const PALETTE_LIST: readonly PaletteColor[] = Object.values(P);
