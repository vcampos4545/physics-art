import { type LifelikeSettings, lifelikeSchema } from '../../automata/rules/lifelike';
import { BASE_DEFAULTS, PresetBook, type Preset, baseSchema } from '../../automata/settings';

/** "Generations" rules: Life-like birth and survival plus dying states (C). */
export const GENERATIONS_RULES = [
  "Brian's Brain B2/S/C3",
  'Star Wars B2/S345/C4',
  'Frogs B34/S12/C3',
  'Sticks B2/S3456/C6',
  'Spirals B234/S2/C5',
  'Belzhab B23/S23/C8',
] as const;

export const SCHEMA = { ...baseSchema(), ...lifelikeSchema(GENERATIONS_RULES) };

/** The default look ("Synapse"): ice-white firing cells, violet refractory wakes, deep blue trails. */
export const DEFAULTS: LifelikeSettings = {
  ...BASE_DEFAULTS,
  seed: 3,
  sim: { cellSize: 2.5, speed: 20, warmup: 40, autoRenew: true },
  look: { style: 'soft', dotSize: 0.8, smoothing: 0.04, intensity: 1.2, glow: 0.7 },
  brush: { radius: 8 },
  rule: { rule: "Brian's Brain B2/S/C3", density: 0.2, trail: 4 },
  colors: {
    alive: ['#e6f6ff', '#e6f6ff', '#e6f6ff'],
    ageScale: 10,
    dying: '#8a5cf0',
    trail: '#0f3550',
    trailGain: 0.8,
  },
  post: {
    ...BASE_DEFAULTS.post,
    background: '#030409',
    backgroundGlow: '#0a0f24',
    bloomIntensity: 0.8,
  },
};

export const PRESETS: readonly Preset<LifelikeSettings>[] = [
  {
    id: 'synapse',
    name: 'Synapse',
    description: "Brian's Brain: ice-white firing cells chased by violet refractory wakes over a deep blue memory.",
    settings: {},
  },
  {
    id: 'star-wars',
    name: 'Star Wars',
    description: 'B2/S345/C4: rigid crystalline ships and beams in gold and copper.',
    settings: {
      seed: 11,
      sim: { cellSize: 3, speed: 18 },
      rule: { rule: 'Star Wars B2/S345/C4', density: 0.25, trail: 8 },
      colors: { alive: ['#fff3d6', '#ffd48a', '#f0a35e'], ageScale: 20, dying: '#b8612a', trail: '#3a1a0c', trailGain: 0.6 },
      post: { background: '#060404', backgroundGlow: '#170d08', bloomIntensity: 0.7 },
    },
  },
  {
    id: 'spirals',
    name: 'Spirals',
    description: 'B234/S2/C5: tight rotating cores that throw off waves, in coral fading through plum.',
    settings: {
      seed: 8,
      sim: { cellSize: 3, speed: 16 },
      look: { smoothing: 0.06, intensity: 0.8 },
      rule: { rule: 'Spirals B234/S2/C5', density: 0.15, trail: 6 },
      colors: { alive: ['#ffe6d6', '#ff9a7a', '#e0607a'], ageScale: 12, dying: '#6a2456', trail: '#1c0a28', trailGain: 0.5 },
      post: { background: '#06040a', backgroundGlow: '#170a1c', bloomIntensity: 0.75 },
    },
  },
  {
    id: 'lantern',
    name: 'Lanterns',
    description: "Brian's Brain as large dots: a swarm of drifting lanterns in amber and jade.",
    settings: {
      seed: 19,
      sim: { cellSize: 8, speed: 9 },
      look: { style: 'dots', dotSize: 0.78, smoothing: 0.07, glow: 0.45 },
      rule: { density: 0.18, trail: 3 },
      colors: { alive: ['#ffd88a', '#ffd88a', '#ffd88a'], dying: '#2f8f7a', trail: '#0f2a26', trailGain: 0.6 },
      post: { background: '#040605', backgroundGlow: '#0b1512', bloomIntensity: 0.55 },
    },
  },
];

export const BOOK = new PresetBook<LifelikeSettings>(SCHEMA, DEFAULTS, PRESETS);
