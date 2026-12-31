// Named colour schemes. Each sets the night (sky, horizon light, ground), the
// celestial body, and the three-stop ramp the lines are coloured through.

export interface Palette {
  name: string;
  /** Sky overhead. */
  skyTop: string;
  /** Sky at the horizon; distant ridges dissolve into it. */
  skyLow: string;
  /** Band of light along the horizon, and the mist in the valleys. */
  glow: string;
  /** Sun, moon or corona. */
  body: string;
  /** Ground between the lines. */
  ground: string;
  /** Line colours from low to high (or near to far, or shaded to lit). */
  ramp: [string, string, string];
  /** The light a passing wave pulse carries. */
  pulse: string;
}

export const PALETTES = {
  moonrise: {
    name: 'Moonrise',
    skyTop: '#03050d',
    skyLow: '#0c1429',
    glow: '#2f4a80',
    body: '#ffe8cd',
    ground: '#03050b',
    ramp: ['#1c4a7c', '#5fa3c7', '#ffd2a1'],
    pulse: '#fff0d6',
  },
  alpenglow: {
    name: 'Alpenglow',
    skyTop: '#05040e',
    skyLow: '#190e20',
    glow: '#6d3045',
    body: '#ffb890',
    ground: '#07040b',
    ramp: ['#2e3269', '#b0607a', '#ffcf9f'],
    pulse: '#ffe9cf',
  },
  dune: {
    name: 'Dune',
    skyTop: '#080509',
    skyLow: '#190b09',
    glow: '#6b2f1a',
    body: '#ffca85',
    ground: '#0a0504',
    ramp: ['#4f2238', '#bd6239', '#ffdca2'],
    pulse: '#fff3d1',
  },
  ivory: {
    name: 'Ivory',
    skyTop: '#040405',
    skyLow: '#08080a',
    glow: '#2c2d33',
    body: '#f2ede2',
    ground: '#040405',
    ramp: ['#4c5058', '#b9b5ac', '#fff8ea'],
    pulse: '#ffc98a',
  },
  tide: {
    name: 'Tide',
    skyTop: '#02060a',
    skyLow: '#05161f',
    glow: '#174f58',
    body: '#eef6e2',
    ground: '#02070a',
    ramp: ['#0f4c63', '#38b0a6', '#f0eccb'],
    pulse: '#ffb48c',
  },
  sumi: {
    name: 'Sumi',
    skyTop: '#08090c',
    skyLow: '#23262c',
    glow: '#5b5f66',
    body: '#ff5638',
    ground: '#060709',
    ramp: ['#4a5059', '#979a9c', '#f1e9dc'],
    pulse: '#ff8f6b',
  },
  aurora: {
    name: 'Aurora',
    skyTop: '#03040e',
    skyLow: '#081226',
    glow: '#1b4a5c',
    body: '#d8fff0',
    ground: '#03040b',
    ramp: ['#4338b0', '#2fcfa4', '#e2a5ff'],
    pulse: '#eafff4',
  },
  corona: {
    name: 'Corona',
    skyTop: '#030305',
    skyLow: '#140d12',
    glow: '#5a3a34',
    body: '#ffeed2',
    ground: '#030304',
    ramp: ['#46324a', '#b07f5c', '#ffeccb'],
    pulse: '#ffffff',
  },
} as const satisfies Record<string, Palette>;

export type PaletteId = keyof typeof PALETTES;
export const PALETTE_IDS = Object.keys(PALETTES) as PaletteId[];
