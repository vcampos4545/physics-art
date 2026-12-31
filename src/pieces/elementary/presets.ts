import { BASE_DEFAULTS, PresetBook, type Preset, baseSchema } from '../../automata/settings';
import { choice, color, num, palette } from '../../lib/settings';
import { COLOR_MODES, type ElementarySettings, MAX_PALETTE, STARTS } from './rule';

export const SCHEMA = {
  ...baseSchema(),
  'rule.rule': num(0, 255, 1, 'rule number'),
  'rule.start': choice(STARTS, 'start', true),
  'rule.density': num(0.02, 0.98, 0.01, 'random density'),
  'rule.noise': num(0, 0.01, 0.0001, 'noise'),
  'colors.colorBy': choice(COLOR_MODES, 'colour by'),
  'colors.palette': palette('palette', 2, MAX_PALETTE),
  'colors.runScale': num(1, 200, 1, 'run scale (rows)'),
  'colors.history': num(10, 2000, 1, 'history fade (rows)'),
  'colors.head': color('leading edge'),
  'colors.headGain': num(0, 2, 0.01, 'leading edge glow'),
};

/** The default look ("Rule 30"): Wolfram's chaotic rule from a single cell, coloured by the pattern that fired each cell. */
export const DEFAULTS: ElementarySettings = {
  ...BASE_DEFAULTS,
  seed: 30,
  sim: { cellSize: 3, speed: 30, warmup: 170, autoRenew: true },
  look: { style: 'smooth', dotSize: 0.8, smoothing: 0, intensity: 1, glow: 0.4 },
  brush: { radius: 6 },
  rule: { rule: 30, start: 'single cell', density: 0.5, noise: 0 },
  colors: {
    colorBy: 'pattern',
    palette: ['#e3a857', '#9fc7c0', '#e07a5f', '#f1e4c8'],
    runScale: 12,
    history: 260,
    head: '#fff1d6',
    headGain: 0.6,
  },
  post: {
    ...BASE_DEFAULTS.post,
    background: '#05060b',
    backgroundGlow: '#0c1322',
    bloomIntensity: 0.5,
  },
};

export const PRESETS: readonly Preset<ElementarySettings>[] = [
  {
    id: 'rule-30',
    name: 'Rule 30',
    description: 'Rule 30 from a single cell: order on one side, chaos on the other, each cell tinted by the pattern that fired it.',
    settings: {},
  },
  {
    id: 'rule-110',
    name: 'Rule 110',
    description: 'Rule 110, the Turing-complete one: gliders crossing a teal lattice, lit by how long each cell stays alive.',
    settings: {
      seed: 110,
      look: { intensity: 0.8 },
      rule: { rule: 110, start: 'random', density: 0.5 },
      colors: {
        colorBy: 'run',
        palette: ['#0b2a30', '#1d6f7a', '#9fe0cf', '#f2e3b3'],
        runScale: 5,
        history: 300,
        head: '#d8fff2',
      },
      post: { background: '#030807', backgroundGlow: '#08161a' },
    },
  },
  {
    id: 'sierpinski',
    name: 'Sierpinski Rain',
    description: 'Rule 90 with a trace of noise: every stray cell opens a new nested triangle.',
    settings: {
      seed: 90,
      sim: { speed: 36, warmup: 300 },
      rule: { rule: 90, start: 'single cell', noise: 0.00004 },
      colors: {
        colorBy: 'run',
        palette: ['#f2ede4', '#c9a04a', '#7a4a32'],
        runScale: 6,
        history: 400,
        head: '#ffffff',
        headGain: 0.4,
      },
      post: { background: '#0a0b0e', backgroundGlow: '#121318', bloomIntensity: 0.35, grain: 0.035 },
    },
  },
  {
    id: 'loom',
    name: 'Loom',
    description: 'Rule 73 from noise, in large beads: warp threads and woven panels, like cloth coming off the loom.',
    settings: {
      seed: 45,
      sim: { cellSize: 7, speed: 14, warmup: 200 },
      look: { style: 'dots', dotSize: 0.78, glow: 0.3 },
      rule: { rule: 73, start: 'random', density: 0.5 },
      colors: {
        colorBy: 'pattern',
        palette: ['#c46a1f', '#1f7d86', '#e8b48a', '#6b3fa0', '#d8c39a'],
        history: 160,
        headGain: 0.5,
      },
      post: { background: '#060406', backgroundGlow: '#140a10', bloomIntensity: 0.4 },
    },
  },
];

export const BOOK = new PresetBook<ElementarySettings>(SCHEMA, DEFAULTS, PRESETS);
