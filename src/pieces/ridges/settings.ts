// Every tunable of the ridges piece, the ranges the panel allows, and the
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
import { PALETTE_IDS, type PaletteId } from './palettes';

/**
 * The lead motion. It always runs in full; the sliders of the other two mix
 * them in.
 * fly: the camera travels, ridges rise at the horizon and slide forward.
 * morph: the noise drifts through time and the ridges change in place.
 * wind: the noise travels sideways and leans over, like dunes or water.
 */
export const MODES = ['fly', 'morph', 'wind'] as const;
export type Mode = (typeof MODES)[number];

/** What the line colour ramp follows. */
export const COLOR_BY = ['height', 'depth', 'slope', 'drift'] as const;
export type ColorBy = (typeof COLOR_BY)[number];

/** What hangs over the horizon. */
export const BODIES = ['none', 'moon', 'sun', 'eclipse'] as const;
export type Body = (typeof BODIES)[number];

/** Points along each line. */
export const DETAIL = [480, 720, 960, 1280] as const;

export const MAX_LINES = 260;
export const MAX_OCTAVES = 7;

export interface RidgeSettings {
  seed: number;
  motion: {
    mode: Mode;
    fly: number;
    morph: number;
    wind: number;
    /** Strength of the wave pulses that roll in from the horizon. */
    pulse: number;
    speed: number;
  };
  terrain: {
    /** Noise cells per world unit. */
    scale: number;
    octaves: number;
    /** Amplitude ratio from one octave to the next. */
    roughness: number;
    /** 0 rolling noise, 1 sharp crests (1 - |noise|). */
    ridge: number;
    /** Exponent on the height: higher keeps the lowlands flat and the summits lonely. */
    peaks: number;
    /** World units. */
    amplitude: number;
    /** 1 carves a winding valley down the middle, -1 leaves only a central massif. */
    valley: number;
    valleyWidth: number;
    /** Domain warp: how far slower noise pushes the terrain around. */
    warp: number;
  };
  lines: {
    count: number;
    /** World units between lines. */
    spacing: number;
    /** Stroke width, CSS pixels. */
    width: number;
    /** How much the stroke differs from line to line. */
    variation: number;
    brightness: number;
    /** 0 lines evenly lit, 1 light only along the crests. */
    crest: number;
    /** Light from the sun or moon on the slopes that face it. */
    rim: number;
    colorBy: ColorBy;
    /** Veil of the line's colour hanging below it. */
    fill: number;
    /** Length of the veil, relative to the amplitude. */
    fillDepth: number;
    /** Lines closer than this on screen (CSS pixels) thin out towards the horizon. */
    minGap: number;
    detail: number;
  };
  view: {
    /** Camera height, world units. */
    height: number;
    /** Degrees; positive looks down and lifts the horizon. */
    tilt: number;
    /** Focal length in screen heights. */
    lens: number;
    /** Distance of the nearest line. */
    near: number;
    /** How much the camera sways and follows the valley. */
    sway: number;
  };
  sky: {
    body: Body;
    /** Radius in screen heights. */
    size: number;
    /** Position across the screen, -1..1. */
    x: number;
    /** Height of its centre over the horizon, screen heights. */
    altitude: number;
    /** Light along the horizon and around the body. */
    glow: number;
    stars: number;
    /** Distance haze: far ridges dissolve into the sky. */
    haze: number;
    /** Mist lying in the low ground. */
    mist: number;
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
 * The schema: one entry per leaf of RidgeSettings, keyed by dotted path. The
 * panel is built from it and presets are validated against it.
 */
export const SCHEMA: Schema = {
  seed: n(0, 9999, 1, 'seed', true),

  'motion.mode': choice(MODES, 'lead motion'),
  'motion.fly': n(0, 1, 0.01, 'fly over'),
  'motion.morph': n(0, 1, 0.01, 'morph'),
  'motion.wind': n(0, 1, 0.01, 'wind'),
  'motion.pulse': n(0, 1, 0.01, 'wave pulses'),
  'motion.speed': n(0, 4, 0.01, 'speed'),

  'terrain.scale': n(0.05, 3, 0.01, 'noise scale'),
  'terrain.octaves': n(1, MAX_OCTAVES, 1, 'octaves'),
  'terrain.roughness': n(0.2, 0.8, 0.01, 'roughness'),
  'terrain.ridge': n(0, 1, 0.01, 'sharp ridges'),
  'terrain.peaks': n(0.5, 5, 0.01, 'lonely peaks'),
  'terrain.amplitude': n(0, 4, 0.01, 'amplitude'),
  'terrain.valley': n(-1, 1, 0.01, 'massif / valley'),
  'terrain.valleyWidth': n(0.2, 8, 0.01, 'valley width'),
  'terrain.warp': n(0, 2, 0.01, 'warp'),

  'lines.count': n(10, MAX_LINES, 1, 'line count'),
  'lines.spacing': n(0.02, 0.5, 0.005, 'spacing'),
  'lines.width': n(0.4, 5, 0.05, 'stroke width'),
  'lines.variation': n(0, 1, 0.01, 'stroke variation'),
  'lines.brightness': n(0, 3, 0.01, 'brightness'),
  'lines.crest': n(0, 1, 0.01, 'crest light'),
  'lines.rim': n(0, 1, 0.01, 'rim light'),
  'lines.colorBy': choice(COLOR_BY, 'colour by'),
  'lines.fill': n(0, 1, 0.01, 'veil'),
  'lines.fillDepth': n(0.02, 1.5, 0.01, 'veil length'),
  'lines.minGap': n(0, 16, 0.1, 'thin out below (px)'),
  'lines.detail': choice(DETAIL, 'points per line'),

  'view.height': n(0.1, 8, 0.01, 'camera height'),
  'view.tilt': n(-30, 40, 0.1, 'camera tilt (°)'),
  'view.lens': n(0.4, 4, 0.01, 'lens'),
  'view.near': n(0.3, 12, 0.05, 'nearest line'),
  'view.sway': n(0, 1, 0.01, 'sway'),

  'sky.body': choice(BODIES, 'in the sky'),
  'sky.size': n(0.02, 0.6, 0.005, 'size'),
  'sky.x': n(-1, 1, 0.01, 'position'),
  'sky.altitude': n(-0.2, 0.8, 0.005, 'altitude'),
  'sky.glow': n(0, 2, 0.01, 'horizon light'),
  'sky.stars': n(0, 1, 0.01, 'stars'),
  'sky.haze': n(0, 2, 0.01, 'haze'),
  'sky.mist': n(0, 2, 0.01, 'mist'),

  'post.palette': choice(PALETTE_IDS, 'palette'),
  'post.exposure': n(0.1, 4, 0.01, 'exposure'),
  'post.bloomIntensity': n(0, 3, 0.01, 'glow'),
  'post.bloomRadius': n(0, 1, 0.01, 'glow radius'),
  'post.saturation': n(0, 2, 0.01, 'saturation'),
  'post.vignette': n(0, 1, 0.01, 'vignette'),
  'post.grain': n(0, 0.2, 0.001, 'grain'),
};

/** The default look ("Moonrise"): gliding up a winding valley towards a low moon. */
export const DEFAULT_SETTINGS: RidgeSettings = {
  seed: 11,
  motion: { mode: 'fly', fly: 1, morph: 0.25, wind: 0, pulse: 0, speed: 1 },
  terrain: {
    scale: 0.42,
    octaves: 6,
    roughness: 0.48,
    ridge: 0.55,
    peaks: 1.7,
    amplitude: 1.9,
    valley: 0.85,
    valleyWidth: 1.9,
    warp: 0.35,
  },
  lines: {
    count: 240,
    spacing: 0.055,
    width: 1.2,
    variation: 0.5,
    brightness: 1,
    crest: 0.7,
    rim: 0.6,
    colorBy: 'height',
    fill: 0.25,
    fillDepth: 0.25,
    minGap: 4,
    detail: 960,
  },
  view: { height: 0.95, tilt: 5, lens: 1.05, near: 1, sway: 0.7 },
  sky: { body: 'moon', size: 0.11, x: 0.14, altitude: 0.135, glow: 0.8, stars: 0.5, haze: 0.8, mist: 0.6 },
  post: {
    palette: 'moonrise',
    exposure: 1.2,
    bloomIntensity: 0.8,
    bloomRadius: 0.6,
    saturation: 1.05,
    vignette: 0.45,
    grain: 0.025,
  },
};

export type { DeepPartial };

export function cloneSettings(s: RidgeSettings): RidgeSettings {
  return clone(s);
}

export function mergeSettings(base: RidgeSettings, patch: DeepPartial<RidgeSettings>): RidgeSettings {
  return merge(base, patch);
}

/** Problems with a settings object, or an empty list when it is valid. */
export function validateSettings(s: RidgeSettings): string[] {
  const errors = validateAgainst(SCHEMA, s);
  for (const [name, v] of [['terrain.octaves', s.terrain?.octaves], ['lines.count', s.lines?.count]] as const) {
    if (!Number.isInteger(v)) errors.push(`${name}: not a whole number`);
  }
  return errors;
}
