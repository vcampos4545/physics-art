// Every tunable of the interference piece, the ranges the panel allows, and
// the helpers that resolve a preset into a complete, valid settings object.

import {
  type DeepPartial,
  type Schema,
  choice,
  cloneSettings as clone,
  getPath,
  mergeSettings as merge,
  num as n,
  validateAgainst,
} from '../../lib/settings';
import { PALETTE_IDS, type PaletteId } from './palettes';

/** How the arrays are laid out on the canvas. */
export const SCENES = ['single', 'horizon', 'facing', 'triangle', 'ring', 'scatter'] as const;
export type Scene = (typeof SCENES)[number];

/**
 * analytic: exact superposition of point sources in open space.
 * wave: the scalar wave equation on a GPU grid, with walls, slits, lenses and rods.
 */
export const SOLVERS = ['analytic', 'wave'] as const;
export type Solver = (typeof SOLVERS)[number];

/** The wave medium (wave solver only). */
export const MEDIA = ['open', 'slits', 'cavity', 'lens', 'crystal'] as const;
export type Medium = (typeof MEDIA)[number];

/**
 * Frequency ratios of the arrays. In unison every array shares one frequency
 * and they all interfere with each other; otherwise each array is its own
 * band, in its own colour.
 */
export const CHORDS = {
  unison: [1, 1, 1],
  octave: [1, 2, 1.5],
  fifth: [1, 1.5, 2],
  triad: [1, 1.25, 1.5],
  tritone: [1, Math.SQRT2, 2],
} as const;
export type Chord = keyof typeof CHORDS;
export const CHORD_IDS = Object.keys(CHORDS) as Chord[];

/** Field rows: the analytic field and the wave grid are this many texels tall. */
export const DETAIL = [300, 450, 600, 900] as const;

export interface InterferenceSettings {
  seed: number;
  scene: Scene;
  solver: Solver;
  sim: {
    /** Rows of the field texture (or wave grid). */
    detail: number;
    /** Simulated seconds per second. */
    timeScale: number;
  };
  waves: {
    /** Wavelength of the first band, in screen heights. */
    wavelength: number;
    /** Wavefronts per second of the first band. */
    frequency: number;
    chord: Chord;
    /** Depth of a slow frequency sweep, as a fraction of the frequency. */
    chirp: number;
    /** Sweeps per second. */
    chirpRate: number;
  };
  array: {
    /** Elements per array. */
    elements: number;
    /** Element spacing in wavelengths. Above 0.5 grating lobes can appear. */
    spacing: number;
    /** 0 uniform weights, 1 a full Hann taper (lower side lobes, wider beam). */
    taper: number;
    /** Steering angle from broadside, degrees. */
    steer: number;
    /** Amplitude of the slow steering sweep, degrees. */
    sweep: number;
    /** Seconds per sweep. */
    sweepPeriod: number;
    /** Focal distance in screen heights; 0 steers a far-field beam instead. */
    focus: number;
    /** Topological charge of a ring array (phase winds this many turns). */
    vortex: number;
    /** How much element count, spacing and wavelength drift with slow noise. */
    breathe: number;
    /** Degrees per second the arrays turn around the centre. */
    orbit: number;
  };
  medium: {
    walls: Medium;
    slits: number;
    /** Slit width in wavelengths. */
    slitWidth: number;
    /** Slit centre spacing in wavelengths. */
    slitGap: number;
    /** Uniform loss (per second), mainly for the cavity. */
    loss: number;
  };
  render: {
    /** Time-averaged intensity: the glowing beams. */
    envelope: number;
    /** Instantaneous field: the moving crests. */
    ripples: number;
    /** Crest sharpness. */
    sharpness: number;
    /** Thin lines along wavefronts. */
    contours: number;
    /** Wavefront lines per wavelength. */
    contourDensity: number;
    /** Topographic lines of equal intensity, every 3 dB. */
    isolines: number;
    /** 0 band colour, 1 colour by the local phase. */
    phaseColor: number;
    /** Dynamic range shown, dB. */
    range: number;
    /** Intensity gain, dB. */
    gain: number;
    /** Seconds the picture takes to fade (0 = none). */
    persistence: number;
    emitters: number;
    walls: number;
  };
  post: {
    palette: PaletteId;
    exposure: number;
    bloomIntensity: number;
    bloomRadius: number;
    saturation: number;
    vignette: number;
    grain: number;
  };
}

/**
 * The schema: one entry per leaf of InterferenceSettings, keyed by dotted
 * path. The panel is built from it and presets are validated against it.
 * Entries marked rebuild restart the wave solver when they change.
 */
export const SCHEMA: Schema = {
  seed: n(0, 9999, 1, 'seed', true),
  scene: choice(SCENES, 'scene'),
  solver: choice(SOLVERS, 'solver', true),

  'sim.detail': choice(DETAIL, 'field rows', true),
  'sim.timeScale': n(0, 8, 0.01, 'time speed'),

  'waves.wavelength': n(0.012, 0.12, 0.001, 'wavelength', true),
  'waves.frequency': n(0.05, 3, 0.01, 'frequency (Hz)', true),
  'waves.chord': choice(CHORD_IDS, 'chord'),
  'waves.chirp': n(0, 0.4, 0.01, 'chirp depth'),
  'waves.chirpRate': n(0, 0.5, 0.005, 'chirp rate (Hz)'),

  'array.elements': n(2, 64, 1, 'elements'),
  'array.spacing': n(0.2, 2, 0.01, 'spacing (λ)'),
  'array.taper': n(0, 1, 0.01, 'taper'),
  'array.steer': n(-80, 80, 0.5, 'steer (°)'),
  'array.sweep': n(0, 80, 0.5, 'sweep (°)'),
  'array.sweepPeriod': n(4, 120, 1, 'sweep period (s)'),
  'array.focus': n(0, 2, 0.01, 'focus distance'),
  'array.vortex': n(0, 8, 1, 'vortex charge'),
  'array.breathe': n(0, 1, 0.01, 'breathe'),
  'array.orbit': n(-12, 12, 0.1, 'orbit (°/s)'),

  'medium.walls': choice(MEDIA, 'medium', true),
  'medium.slits': n(1, 7, 1, 'slits', true),
  'medium.slitWidth': n(0.5, 6, 0.1, 'slit width (λ)', true),
  'medium.slitGap': n(2, 20, 0.1, 'slit spacing (λ)', true),
  'medium.loss': n(0, 1, 0.01, 'loss'),

  'render.envelope': n(0, 2, 0.01, 'beams (intensity)'),
  'render.ripples': n(0, 2, 0.01, 'ripples (field)'),
  'render.sharpness': n(1, 24, 0.1, 'crest sharpness'),
  'render.contours': n(0, 2, 0.01, 'wavefront lines'),
  'render.contourDensity': n(1, 4, 1, 'lines per wavelength'),
  'render.isolines': n(0, 2, 0.01, 'intensity contours'),
  'render.phaseColor': n(0, 1, 0.01, 'colour by phase'),
  'render.range': n(10, 60, 0.5, 'dynamic range (dB)'),
  'render.gain': n(-20, 30, 0.5, 'gain (dB)'),
  'render.persistence': n(0, 10, 0.05, 'persistence (s)'),
  'render.emitters': n(0, 2, 0.01, 'emitters'),
  'render.walls': n(0, 2, 0.01, 'walls'),

  'post.palette': choice(PALETTE_IDS, 'palette'),
  'post.exposure': n(0.1, 4, 0.01, 'exposure'),
  'post.bloomIntensity': n(0, 3, 0.01, 'bloom intensity'),
  'post.bloomRadius': n(0, 1, 0.01, 'bloom radius'),
  'post.saturation': n(0, 2, 0.01, 'saturation'),
  'post.vignette': n(0, 1, 0.01, 'vignette'),
  'post.grain': n(0, 0.2, 0.001, 'grain'),
};

/** The default look ("Chorus"): three arrays a major triad apart, beams sweeping and crossing. */
export const DEFAULT_SETTINGS: InterferenceSettings = {
  seed: 7,
  scene: 'triangle',
  solver: 'analytic',
  sim: { detail: 600, timeScale: 1 },
  waves: { wavelength: 0.03, frequency: 0.55, chord: 'triad', chirp: 0, chirpRate: 0.05 },
  array: {
    elements: 28,
    spacing: 0.62,
    taper: 0.3,
    steer: 0,
    sweep: 28,
    sweepPeriod: 46,
    focus: 0.55,
    vortex: 0,
    breathe: 0.7,
    orbit: 0.6,
  },
  medium: { walls: 'open', slits: 2, slitWidth: 1.5, slitGap: 6, loss: 0.05 },
  render: {
    envelope: 1,
    ripples: 0.9,
    sharpness: 8,
    contours: 0.35,
    contourDensity: 1,
    isolines: 0,
    phaseColor: 0.15,
    range: 26,
    gain: 2,
    persistence: 0.25,
    emitters: 0.5,
    walls: 0.8,
  },
  post: {
    palette: 'tidewater',
    exposure: 1.2,
    bloomIntensity: 0.85,
    bloomRadius: 0.6,
    saturation: 1.05,
    vignette: 0.45,
    grain: 0.02,
  },
};

export type { DeepPartial };

export function cloneSettings(s: InterferenceSettings): InterferenceSettings {
  return clone(s);
}

export function mergeSettings(base: InterferenceSettings, patch: DeepPartial<InterferenceSettings>): InterferenceSettings {
  return merge(base, patch);
}

/** Problems with a settings object, or an empty list when it is valid. */
export function validateSettings(s: InterferenceSettings): string[] {
  const errors = validateAgainst(SCHEMA, s);
  if (s.array && !Number.isInteger(s.array.elements)) errors.push('array.elements: not a whole number');
  return errors;
}

/** The settings whose change needs a fresh wave grid. */
export function rebuildKey(s: InterferenceSettings): string {
  return Object.entries(SCHEMA)
    .filter(([, spec]) => 'rebuild' in spec && spec.rebuild)
    .map(([path]) => String(getPath(s, path)))
    .join('|');
}
