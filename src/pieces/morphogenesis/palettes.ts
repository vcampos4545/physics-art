// Named colour schemes. Each sets the dark ground the tissue grows over, a
// three-stop ramp the tissue is coloured through (from old, deep or slow to
// young, thin or fast), the luminous contour and the tint of the highlight.

export interface Palette {
  name: string;
  /** The empty substrate between the tissue. */
  ground: string;
  /** Tissue colours from old (or deep, or still) to young (or thin, or changing). */
  ramp: [string, string, string];
  /** The thin luminous line along the tissue's edge. */
  edge: string;
  /** Tint of the specular highlight. */
  sheen: string;
}

export const PALETTES = {
  nacre: {
    name: 'Nacre',
    ground: '#04060b',
    ramp: ['#24375a', '#6684ad', '#efdcbc'],
    edge: '#ffb874',
    sheen: '#fff3e2',
  },
  ember: {
    name: 'Ember',
    ground: '#070304',
    ramp: ['#3d0d16', '#b4442f', '#ffcf8f'],
    edge: '#ffd9a0',
    sheen: '#ffe8d2',
  },
  lichen: {
    name: 'Lichen',
    ground: '#050705',
    ramp: ['#1a2b1c', '#74904a', '#e6d384'],
    edge: '#ff9d62',
    sheen: '#f8f1d8',
  },
  abyss: {
    name: 'Abyss',
    ground: '#02050a',
    ramp: ['#062633', '#127a80', '#7cf0d2'],
    edge: '#b4f6ff',
    sheen: '#e2fffa',
  },
  indigo: {
    name: 'Indigo and Gold',
    ground: '#04040b',
    ramp: ['#14133d', '#3a3f96', '#a796e6'],
    edge: '#ffc85e',
    sheen: '#ffe8bd',
  },
  bone: {
    name: 'Bone',
    ground: '#060606',
    ramp: ['#221f1c', '#6e665c', '#dcd1bf'],
    edge: '#ffe0b8',
    sheen: '#ffffff',
  },
  malachite: {
    name: 'Malachite',
    ground: '#020604',
    ramp: ['#05281d', '#1f8060', '#a6e6c0'],
    edge: '#f0d68e',
    sheen: '#efffef',
  },
  orchid: {
    name: 'Orchid',
    ground: '#07040a',
    ramp: ['#2b1038', '#8c3f8e', '#f4b0cc'],
    edge: '#ffd6a0',
    sheen: '#fff0f4',
  },
} as const satisfies Record<string, Palette>;

export type PaletteId = keyof typeof PALETTES;
export const PALETTE_IDS = Object.keys(PALETTES) as PaletteId[];
