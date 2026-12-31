// Named colour schemes. Each one sets the ground, the star populations, the
// glowing gas, the colour dust leaves behind, and one hue per galaxy.

export interface Palette {
  name: string;
  background: string;
  /** Faint glow at the centre of the ground. */
  backgroundGlow: string;
  /** Old bulge stars: the warm cores. */
  core: string;
  /** Old disk stars. */
  disk: string;
  /** Young stars in the arms. */
  young: string;
  /** Young stars at their brightest, in fresh compressions. */
  hot: string;
  /** Glowing gas where it is compressed (star-forming knots). */
  emission: string;
  /** What light turns into behind thick dust (transmitted colour). */
  dust: string;
  /** One colour per galaxy, for the galaxy colour mode. */
  galaxies: [string, string, string, string];
}

export const PALETTES = {
  aurelian: {
    name: 'Aurelian',
    background: '#030409',
    backgroundGlow: '#0a0f1e',
    core: '#ffbf74',
    disk: '#f1dcc2',
    young: '#86b4ff',
    hot: '#dcecff',
    emission: '#ff6a8f',
    dust: '#1c0e08',
    galaxies: ['#ffb46a', '#7cb6ff', '#e78fd2', '#9fe2c4'],
  },
  ember: {
    name: 'Ember',
    background: '#060304',
    backgroundGlow: '#170a0a',
    core: '#ff8a4a',
    disk: '#ffc08a',
    young: '#ffe2b0',
    hot: '#fff6e2',
    emission: '#ff3c56',
    dust: '#120404',
    galaxies: ['#ff8a4a', '#ffd28c', '#ff4f6a', '#c98a5a'],
  },
  iris: {
    name: 'Iris',
    background: '#04030b',
    backgroundGlow: '#110a26',
    core: '#d2a6ff',
    disk: '#a9b4ff',
    young: '#62e8ff',
    hot: '#e2fdff',
    emission: '#ff5fcf',
    dust: '#0a0618',
    galaxies: ['#c59bff', '#5fe0ff', '#ff7ad9', '#8fa0ff'],
  },
  jade: {
    name: 'Jade',
    background: '#020706',
    backgroundGlow: '#06171a',
    core: '#f2d59a',
    disk: '#b6dcc6',
    young: '#58e0c4',
    hot: '#e4fff6',
    emission: '#ff8a66',
    dust: '#0a0d08',
    galaxies: ['#f2d59a', '#58e0c4', '#ff8a66', '#9fc0ff'],
  },
  silver: {
    name: 'Silver',
    background: '#050506',
    backgroundGlow: '#101114',
    core: '#f6eee2',
    disk: '#d8d5cf',
    young: '#c9d7ea',
    hot: '#ffffff',
    emission: '#e9c7bd',
    dust: '#0b0b0c',
    galaxies: ['#f6eee2', '#c9d7ea', '#e9c7bd', '#d8e6d8'],
  },
} as const satisfies Record<string, Palette>;

export type PaletteId = keyof typeof PALETTES;
export const PALETTE_IDS = Object.keys(PALETTES) as PaletteId[];
