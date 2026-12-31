// Every tunable of the fractal piece, the ranges the panel allows, and the
// helpers that resolve a preset into a complete, valid settings object.

import {
  type DeepPartial,
  type Schema,
  choice,
  cloneSettings as clone,
  mergeSettings as merge,
  num as n,
  validateAgainst,
} from '../../lib/settings';
import { FRACTAL_IDS, type FractalId } from './formulas';
import { PALETTE_IDS, type PaletteId } from './palettes';

export const MAX_ITERATIONS = [2000, 5000, 10000, 20000, 50000] as const;

export interface FractalSettings {
  fractal: FractalId;
  seed: number;
  dive: {
    /** Zoom speed in doublings per second (constant in log scale). */
    speed: number;
    /** How quickly the view turns toward its target (per second). */
    steer: number;
    /** How far, in half-heights, a new target may be from the current one. */
    wander: number;
    /** Seconds between target choices. */
    retarget: number;
    /** Degrees per second of slow turning. */
    rotation: number;
  };
  /** Julia's c, or a in Newton's (z - 1)(z^2 + z + a). Unused by the others. */
  param: {
    re: number;
    im: number;
    /** Radius of the slow drift around (re, im). */
    drift: number;
    /** Drift turns per minute. */
    driftSpeed: number;
    /** Period of the cycle the dive heads into (0 = any of 1 to 4). */
    period: number;
  };
  detail: {
    /** Render scale relative to the screen. */
    resolution: number;
    /** Multiplier on the adaptive iteration budget. */
    iterations: number;
    maxIterations: number;
    /** Temporal accumulation (0 = off). */
    smoothing: number;
  };
  color: {
    palette: PaletteId;
    /** Bands across the view's spread of escape times. */
    bands: number;
    /** Palette cycles per minute. */
    cycle: number;
    filaments: number;
    /** Filament width in pixels. */
    filamentWidth: number;
    glow: number;
    /** How far from the boundary the colour reaches, in pixels. */
    glowRadius: number;
    trap: number;
    trapSize: number;
    interior: number;
  };
  post: {
    exposure: number;
    bloomIntensity: number;
    bloomRadius: number;
    saturation: number;
    vignette: number;
    grain: number;
  };
}

/** One entry per leaf, keyed by dotted path. Entries marked rebuild start a new dive. */
export const SCHEMA: Schema = {
  fractal: choice(FRACTAL_IDS, 'fractal', true),
  seed: n(0, 9999, 1, 'seed', true),

  'dive.speed': n(0, 2, 0.01, 'zoom speed (doublings/s)'),
  'dive.steer': n(0.02, 1, 0.01, 'steering'),
  'dive.wander': n(0.05, 1, 0.01, 'wander'),
  'dive.retarget': n(0.5, 10, 0.1, 'retarget every (s)'),
  'dive.rotation': n(-10, 10, 0.1, 'rotation (deg/s)'),

  'param.re': n(-2, 2, 0.001, 're', true),
  'param.im': n(-2, 2, 0.001, 'im', true),
  'param.drift': n(0, 0.2, 0.001, 'drift radius'),
  'param.driftSpeed': n(0, 4, 0.01, 'drift (turns/min)'),
  'param.period': n(0, 6, 1, 'cycle period (0 = any)', true),

  'detail.resolution': n(0.3, 1, 0.01, 'resolution'),
  'detail.iterations': n(0.25, 4, 0.05, 'iterations'),
  'detail.maxIterations': choice(MAX_ITERATIONS, 'max iterations'),
  'detail.smoothing': n(0, 0.95, 0.01, 'temporal smoothing'),

  'color.palette': choice(PALETTE_IDS, 'palette'),
  'color.bands': n(0.5, 40, 0.1, 'bands'),
  'color.cycle': n(-6, 6, 0.05, 'cycling (per min)'),
  'color.filaments': n(0, 3, 0.01, 'filaments'),
  'color.filamentWidth': n(0.1, 4, 0.05, 'filament width (px)'),
  'color.glow': n(0, 2, 0.01, 'glow'),
  'color.glowRadius': n(1, 400, 1, 'reach (px)'),
  'color.trap': n(0, 2, 0.01, 'orbit trap'),
  'color.trapSize': n(0.01, 1, 0.01, 'trap size'),
  'color.interior': n(0, 2, 0.01, 'interior'),

  'post.exposure': n(0.1, 4, 0.01, 'exposure'),
  'post.bloomIntensity': n(0, 3, 0.01, 'bloom intensity'),
  'post.bloomRadius': n(0, 1, 0.01, 'bloom radius'),
  'post.saturation': n(0, 2, 0.01, 'saturation'),
  'post.vignette': n(0, 1, 0.01, 'vignette'),
  'post.grain': n(0, 0.2, 0.001, 'grain'),
};

/** The default look ("Gilded Descent"): an endless Mandelbrot dive in wine, copper and gold. */
export const DEFAULT_SETTINGS: FractalSettings = {
  fractal: 'mandelbrot',
  seed: 7,
  dive: { speed: 0.35, steer: 0.18, wander: 0.35, retarget: 2.5, rotation: 0.8 },
  param: { re: -0.123, im: 0.745, drift: 0.02, driftSpeed: 0.3, period: 0 },
  detail: { resolution: 0.75, iterations: 1, maxIterations: 20000, smoothing: 0.75 },
  color: {
    palette: 'gilded',
    bands: 6,
    cycle: 0.6,
    filaments: 0.9,
    filamentWidth: 0.9,
    glow: 0.6,
    glowRadius: 60,
    trap: 0.25,
    trapSize: 0.2,
    interior: 1,
  },
  post: { exposure: 1, bloomIntensity: 0.45, bloomRadius: 0.55, saturation: 1, vignette: 0.45, grain: 0.015 },
};

export type { DeepPartial };

export function cloneSettings(s: FractalSettings): FractalSettings {
  return clone(s);
}

export function mergeSettings(base: FractalSettings, patch: DeepPartial<FractalSettings>): FractalSettings {
  return merge(base, patch);
}

export function validateSettings(s: FractalSettings): string[] {
  return validateAgainst(SCHEMA, s);
}
