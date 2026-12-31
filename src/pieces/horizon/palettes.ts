// Colour schemes for the black hole. The disk ramp runs from the coolest,
// slowest gas (and the side that recedes) to the hottest (and the side that
// comes towards you), so the Doppler shift moves along it.

export interface Palette {
  name: string;
  /** Five stops, cool to hot. */
  disk: readonly [string, string, string, string, string];
  /** The empty sky, kept dark. */
  sky: string;
  /** Two nebula tones. */
  nebula: readonly [string, string];
  stars: string;
  /** The orbiting body. */
  body: string;
  /** The spacetime grid. */
  grid: string;
  /** Paper and ink for the ink finish. */
  paper: string;
  ink: string;
}

export const PALETTES = {
  veil: {
    name: 'Veil',
    disk: ['#0b1634', '#284a85', '#9a7c9c', '#f0bf78', '#fff7e6'],
    sky: '#03040b',
    nebula: ['#14244c', '#3b2140'],
    stars: '#dfe6ff',
    body: '#bfe4ff',
    grid: '#6f83c9',
    paper: '#efe8da',
    ink: '#1d1a2a',
  },
  furnace: {
    name: 'Furnace',
    disk: ['#2a0702', '#8a1d06', '#e0601a', '#ffc15c', '#fff6df'],
    sky: '#050302',
    nebula: ['#3a160c', '#1d1a2a'],
    stars: '#fff0dc',
    body: '#ffe2b0',
    grid: '#b0603a',
    paper: '#f1e6d2',
    ink: '#2a1408',
  },
  nacre: {
    name: 'Nacre',
    disk: ['#141a2c', '#46506e', '#a59bbf', '#e3dbe8', '#ffffff'],
    sky: '#030407',
    nebula: ['#23283a', '#3b2a3c'],
    stars: '#f2f0ff',
    body: '#ffd9c2',
    grid: '#8a90b0',
    paper: '#ece9e2',
    ink: '#202430',
  },
  abyss: {
    name: 'Abyss',
    disk: ['#021619', '#06485a', '#1f9aa6', '#9be7dc', '#f2fffb'],
    sky: '#010508',
    nebula: ['#062a3a', '#141a44'],
    stars: '#dff8ff',
    body: '#ffd38a',
    grid: '#2f8796',
    paper: '#e6ece8',
    ink: '#0d2a30',
  },
  orchid: {
    name: 'Orchid',
    disk: ['#14062a', '#4d1670', '#b23a9c', '#f08cc0', '#fff0f6'],
    sky: '#05030a',
    nebula: ['#26103e', '#0d2a3a'],
    stars: '#f6e8ff',
    body: '#9ff0d4',
    grid: '#9a5ab8',
    paper: '#f0e8ee',
    ink: '#2a1030',
  },
  jade: {
    name: 'Jade',
    disk: ['#061612', '#124a3a', '#3f9a6e', '#c8e6a0', '#fffbe6'],
    sky: '#020605',
    nebula: ['#164a3c', '#4a3c14'],
    stars: '#effff2',
    body: '#ffb59a',
    grid: '#4f9a7a',
    paper: '#ece9dc',
    ink: '#13241c',
  },
  sumi: {
    name: 'Sumi',
    disk: ['#141414', '#3a3836', '#7a746c', '#c4bcb0', '#f4efe6'],
    sky: '#040404',
    nebula: ['#1c1c1c', '#2a2620'],
    stars: '#f4f0e8',
    body: '#d8452c',
    grid: '#8c8378',
    paper: '#efe9dc',
    ink: '#16140f',
  },
} as const satisfies Record<string, Palette>;

export type PaletteId = keyof typeof PALETTES;
export const PALETTE_IDS = Object.keys(PALETTES) as PaletteId[];
