import { BASE_DEFAULTS, PresetBook, type Preset, baseSchema } from '../../automata/settings';
import { choice, color, num, palette } from '../../lib/settings';
import { type CyclicSettings, MAX_PALETTE, MAX_RANGE, NEIGHBORHOODS } from './rule';

export const SCHEMA = {
  ...baseSchema(),
  'rule.states': num(2, 24, 1, 'states', true),
  'rule.threshold': num(1, 30, 1, 'threshold'),
  'rule.range': num(1, MAX_RANGE, 1, 'range'),
  'rule.neighborhood': choice(NEIGHBORHOODS, 'neighbourhood'),
  'colors.palette': palette('palette', 2, MAX_PALETTE),
  'colors.arm': color('arm'),
  'colors.armGain': num(0, 3, 0.01, 'arm brightness'),
  'colors.contrast': num(0, 8, 0.01, 'crest contrast'),
  'colors.floor': num(0, 1, 0.01, 'trough brightness'),
  'colors.rest': num(0, 1, 0.01, 'resting brightness'),
  'colors.restAfter': num(0, 60, 1, 'rest after (generations)'),
};

/** The default look ("Spiral Garden"): R3/T5/C8 Moore, round spirals whose crests run ivory, amber and teal over a dark ground. */
export const DEFAULTS: CyclicSettings = {
  ...BASE_DEFAULTS,
  seed: 14,
  sim: { cellSize: 3, speed: 8, warmup: 400, autoRenew: true },
  look: { style: 'soft', dotSize: 0.8, smoothing: 0.05, intensity: 0.85, glow: 0.8 },
  brush: { radius: 12 },
  rule: { states: 8, threshold: 5, range: 3, neighborhood: 'Moore' },
  colors: {
    palette: ['#f6e7cf', '#e3a857', '#b8612a', '#5a2440', '#1d4f7a', '#3f9c96'],
    arm: '#fff1d6',
    armGain: 0.1,
    contrast: 4,
    floor: 0.08,
    rest: 0.45,
    restAfter: 6,
  },
  post: {
    ...BASE_DEFAULTS.post,
    background: '#04050a',
    backgroundGlow: '#0b1220',
    bloomIntensity: 0.5,
  },
};

export const PRESETS: readonly Preset<CyclicSettings>[] = [
  {
    id: 'spiral-garden',
    name: 'Spiral Garden',
    description: 'Range 3, threshold 5, 8 states, Moore neighbourhood: round spirals whose crests run ivory, amber and teal over a dark ground.',
    settings: {},
  },
  {
    id: 'labyrinth',
    name: 'Labyrinth',
    description: "Griffeath's 14-state rule (R1/T1, von Neumann): square spirals that tile the plane like a maze, in gold on black.",
    settings: {
      seed: 3,
      sim: { warmup: 500 },
      rule: { states: 14, threshold: 1, range: 1, neighborhood: 'von Neumann' },
      colors: {
        palette: ['#ffe2b0', '#d9a441', '#a0563f', '#5a2440', '#2a1838', '#1f4a72'],
        arm: '#ffe2b0',
        armGain: 0.35,
        contrast: 3,
        floor: 0.1,
        rest: 0.4,
        restAfter: 4,
      },
      post: { background: '#060406', backgroundGlow: '#140a10' },
    },
  },
  {
    id: 'three-thirteen',
    name: '313',
    description: 'The 313 rule (R1/T3/C3, Moore): three colours chasing each other into tight, turbulent spirals.',
    settings: {
      seed: 313,
      sim: { speed: 10, warmup: 150 },
      rule: { states: 3, threshold: 3, range: 1, neighborhood: 'Moore' },
      colors: {
        palette: ['#0d1f33', '#1f4a72', '#7a2f45'],
        arm: '#ffd9a0',
        armGain: 0.4,
        contrast: 1.5,
        floor: 0.15,
        rest: 0.5,
        restAfter: 3,
      },
      post: { background: '#04050a', backgroundGlow: '#0c1322' },
    },
  },
  {
    id: 'embroidery',
    name: 'Embroidery',
    description: 'The Spiral Garden rule stitched in small beads: rose, ink and sea-glass threads curling round each other.',
    settings: {
      seed: 4,
      sim: { cellSize: 4.5, speed: 6, warmup: 400 },
      look: { style: 'dots', dotSize: 0.75, smoothing: 0.1, intensity: 0.9, glow: 0.3 },
      colors: {
        palette: ['#f2e3b3', '#e07a5f', '#6a3355', '#2c3f7a', '#1d6f7a', '#9fc7c0'],
        arm: '#fff5e0',
        armGain: 0.1,
        contrast: 3,
        floor: 0.1,
      },
      post: { background: '#05060a', backgroundGlow: '#0c1220', bloomIntensity: 0.4 },
    },
  },
];

export const BOOK = new PresetBook<CyclicSettings>(SCHEMA, DEFAULTS, PRESETS);
