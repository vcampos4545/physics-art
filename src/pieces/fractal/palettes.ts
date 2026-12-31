// Colour schemes for the dive: a dark ground, a five-stop ramp that the
// escape bands run through (out to the bright middle stop and back, so the
// bands never jump), the hairline filaments at the boundary, an accent for
// the orbit trap and the colour of the set's interior.

export interface Palette {
  name: string;
  /** Far from the set. */
  ground: string;
  /** Dark to light; the bands sweep 0 -> 4 -> 0. */
  stops: [string, string, string, string, string];
  /** Hairlines along the boundary. */
  filament: string;
  /** Orbit-trap highlights. */
  accent: string;
  interior: string;
}

export const PALETTES = {
  gilded: {
    name: 'Gilded',
    ground: '#040306',
    stops: ['#0c0710', '#3a1630', '#94422f', '#dba35a', '#f6e6c4'],
    filament: '#ffd9a0',
    accent: '#ff9d6a',
    interior: '#07040a',
  },
  abyss: {
    name: 'Abyss',
    ground: '#02050a',
    stops: ['#03101b', '#0b3146', '#1f7a80', '#8fd3c1', '#eef4e4'],
    filament: '#c9fff1',
    accent: '#6fb8ff',
    interior: '#02070c',
  },
  nacre: {
    name: 'Nacre',
    ground: '#050409',
    stops: ['#0c0a16', '#33264f', '#8a6294', '#e0b8c4', '#fbf1ea'],
    filament: '#fff0f4',
    accent: '#9fd8ff',
    interior: '#08060e',
  },
  verdigris: {
    name: 'Verdigris',
    ground: '#020605',
    stops: ['#04100d', '#0f3a31', '#3f8a6f', '#c69657', '#f4e6c8'],
    filament: '#e8ffe6',
    accent: '#e38b5b',
    interior: '#030806',
  },
  ember: {
    name: 'Ember',
    ground: '#050202',
    stops: ['#0d0403', '#3c0e0a', '#97301a', '#e48a3d', '#ffe3ad'],
    filament: '#ffd59a',
    accent: '#ff5d4a',
    interior: '#080302',
  },
  moonlight: {
    name: 'Moonlight',
    ground: '#020308',
    stops: ['#05070f', '#151b36', '#45578a', '#b5c2df', '#fbfbff'],
    filament: '#e9efff',
    accent: '#c9a6ff',
    interior: '#04050b',
  },
} as const satisfies Record<string, Palette>;

export type PaletteId = keyof typeof PALETTES;
export const PALETTE_IDS = Object.keys(PALETTES) as PaletteId[];
