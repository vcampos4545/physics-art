import { type LifelikeSettings, lifelikeSchema } from '../../automata/rules/lifelike';
import { BASE_DEFAULTS, PresetBook, type Preset, baseSchema } from '../../automata/settings';

/** Life-like rules (two states) offered in the panel. */
export const LIFE_RULES = [
  'Conway B3/S23',
  'HighLife B36/S23',
  'Day & Night B3678/S34678',
  'Seeds B2/S',
  'Move B368/S245',
  'Diamoeba B35678/S5678',
  'Coral B3/S45678',
  'Maze B3/S12345',
] as const;

export const SCHEMA = { ...baseSchema(), ...lifelikeSchema(LIFE_RULES) };

/** The default look ("Afterglow"): ivory newborns, amber and rose elders, teal trails. */
export const DEFAULTS: LifelikeSettings = {
  ...BASE_DEFAULTS,
  seed: 7,
  sim: { cellSize: 3, speed: 24, warmup: 300, autoRenew: true },
  look: { style: 'soft', dotSize: 0.8, smoothing: 0.05, intensity: 1, glow: 0.6 },
  brush: { radius: 10 },
  rule: { rule: 'Conway B3/S23', density: 0.32, trail: 22 },
  colors: {
    alive: ['#ffe9c4', '#f0a35e', '#c9495f'],
    ageScale: 60,
    dying: '#7a5aa8',
    trail: '#1a4f73',
    trailGain: 0.5,
  },
  post: {
    ...BASE_DEFAULTS.post,
    background: '#04050a',
    backgroundGlow: '#0b1220',
    bloomIntensity: 0.7,
    bloomRadius: 0.65,
  },
};

export const PRESETS: readonly Preset<LifelikeSettings>[] = [
  {
    id: 'afterglow',
    name: 'Afterglow',
    description: "Conway's rule as soft light: ivory newborns, amber and rose elders, and teal trails where cells have lived.",
    settings: {},
  },
  {
    id: 'beadwork',
    name: 'Beadwork',
    description: 'Large round beads in jade and bone; gliders leave short jade wakes.',
    settings: {
      seed: 21,
      sim: { cellSize: 9, speed: 10 },
      look: { style: 'dots', dotSize: 0.82, smoothing: 0.08, glow: 0.35 },
      rule: { density: 0.3, trail: 6 },
      colors: { alive: ['#f4ecd8', '#9fd6b8', '#3f9c86'], ageScale: 25, trail: '#1b4a44', trailGain: 0.6 },
      post: { background: '#050807', backgroundGlow: '#0b1614', bloomIntensity: 0.45 },
    },
  },
  {
    id: 'replicators',
    name: 'Replicators',
    description: 'HighLife (B36/S23), with long violet trails that record where its replicators have spread.',
    settings: {
      seed: 36,
      sim: { cellSize: 2.5, speed: 30 },
      rule: { rule: 'HighLife B36/S23', density: 0.3, trail: 60 },
      colors: { alive: ['#e8f4ff', '#8fb8ff', '#c08bff'], ageScale: 80, trail: '#3a1f66', trailGain: 0.9 },
      post: { background: '#05040b', backgroundGlow: '#110b22', bloomIntensity: 0.8 },
    },
  },
  {
    id: 'tides',
    name: 'Tides',
    description: 'Day & Night (B3678/S34678): continents of light and dark that creep and erode, in moonlit greys and sea blue.',
    settings: {
      seed: 5,
      sim: { cellSize: 3, speed: 18 },
      look: { smoothing: 0.12, glow: 0.3, intensity: 0.9 },
      rule: { rule: 'Day & Night B3678/S34678', density: 0.5, trail: 10 },
      colors: { alive: ['#cfe3f0', '#6f9cbf', '#2e5577'], ageScale: 120, trail: '#16324a', trailGain: 0.6 },
      post: { background: '#030509', backgroundGlow: '#0a1424', bloomIntensity: 0.4, vignette: 0.6 },
    },
  },
  {
    id: 'coral',
    name: 'Coral',
    description: 'Coral (B3/S45678): colonies that grow ivory rims around rose and amber hearts, then get sown anew.',
    settings: {
      seed: 12,
      sim: { cellSize: 3, speed: 16, warmup: 200 },
      look: { smoothing: 0.08, glow: 0.45 },
      rule: { rule: 'Coral B3/S45678', density: 0.3, trail: 30 },
      colors: { alive: ['#fff0d6', '#f08a6a', '#a8325a'], ageScale: 60, trail: '#16324a', trailGain: 0.5 },
      post: { background: '#06040a', backgroundGlow: '#150c18', bloomIntensity: 0.55 },
    },
  },
];

export const BOOK = new PresetBook<LifelikeSettings>(SCHEMA, DEFAULTS, PRESETS);
