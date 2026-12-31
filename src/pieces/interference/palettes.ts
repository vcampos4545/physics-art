// Named colour schemes. Each sets the ground, one colour per frequency band
// (each array sings in its own colour when they are not in unison), a cycle
// of three colours that phase is mapped through, and the walls' tint.

export interface Palette {
  name: string;
  background: string;
  /** Faint glow at the centre of the ground. */
  backgroundGlow: string;
  /** One colour per frequency band. */
  bands: [string, string, string];
  /** Phase is mapped smoothly around this cycle of three colours. */
  phase: [string, string, string];
  /** Emitter markers. */
  emitter: string;
  /** Walls, slits, lenses and rods of the wave medium. */
  wall: string;
}

export const PALETTES = {
  tidewater: {
    name: 'Tidewater',
    background: '#020509',
    backgroundGlow: '#08141d',
    bands: ['#56d6cf', '#ff8d6a', '#f0d29a'],
    phase: ['#43c7d4', '#7d83ff', '#ff8f86'],
    emitter: '#fff1dc',
    wall: '#9fb4c4',
  },
  nacre: {
    name: 'Nacre',
    background: '#050409',
    backgroundGlow: '#120f22',
    bands: ['#a9c6ff', '#ffb0cf', '#cdf5e4'],
    phase: ['#9fb6ff', '#ffaed6', '#bff2df'],
    emitter: '#ffffff',
    wall: '#c9c2e0',
  },
  ember: {
    name: 'Ember',
    background: '#070304',
    backgroundGlow: '#1a0a08',
    bands: ['#ff9a4f', '#ff5470', '#ffd9a2'],
    phase: ['#ff7b3f', '#ffd27e', '#d94f8c'],
    emitter: '#fff0dc',
    wall: '#d6a48c',
  },
  verdigris: {
    name: 'Verdigris',
    background: '#020706',
    backgroundGlow: '#06191a',
    bands: ['#5fe0b0', '#e7b660', '#7ea8ff'],
    phase: ['#52d9b0', '#e9c06a', '#6f9cff'],
    emitter: '#f4ffe9',
    wall: '#a7c4b4',
  },
  ink: {
    name: 'Ink',
    background: '#050506',
    backgroundGlow: '#101114',
    bands: ['#ece6da', '#b8c7da', '#e2c8ae'],
    phase: ['#ece6da', '#9fb2c9', '#d9b99c'],
    emitter: '#ffffff',
    wall: '#8a8c92',
  },
  aurora: {
    name: 'Aurora',
    background: '#02040a',
    backgroundGlow: '#0a0d22',
    bands: ['#6cefc3', '#9a86ff', '#ff72aa'],
    phase: ['#5ee8c4', '#8f7cff', '#ff6fa8'],
    emitter: '#f2fff9',
    wall: '#a3a8d6',
  },
} as const satisfies Record<string, Palette>;

export type PaletteId = keyof typeof PALETTES;
export const PALETTE_IDS = Object.keys(PALETTES) as PaletteId[];
