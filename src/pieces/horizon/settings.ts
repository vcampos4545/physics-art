// Every tunable of the black hole piece, the ranges the panel allows, and the
// helpers that resolve a preset into a complete, valid settings object.
// Lengths are in Schwarzschild radii (rs), the hole's own unit.

import {
  type DeepPartial,
  type Schema,
  bool,
  choice,
  cloneSettings as clone,
  mergeSettings as merge,
  num as n,
  validateAgainst,
} from '../../lib/settings';
import { PALETTE_IDS, type PaletteId } from './palettes';

/**
 * The finish.
 * luminous: light on a dark sky.
 * contours: the same, with fine isophote lines drawn through the light.
 * ink: dark ink on pale paper, the light read as the density of the ink.
 */
export const FINISHES = ['luminous', 'contours', 'ink'] as const;
export type Finish = (typeof FINISHES)[number];

export interface HorizonSettings {
  seed: number;
  camera: {
    /** From the hole, rs. */
    distance: number;
    /** Degrees above the disk. */
    elevation: number;
    /** Degrees around the hole's axis. */
    azimuth: number;
    /** Degrees per second of the slow drift around the hole. */
    orbit: number;
    /** Degrees the elevation swings, slowly, about its setting. */
    sway: number;
    /** Degrees the picture is turned. */
    roll: number;
    /** Vertical field of view, degrees. */
    fov: number;
    /** Where the hole sits in the frame, in screen heights from the centre. */
    shiftX: number;
    shiftY: number;
  };
  disk: {
    inner: number;
    outer: number;
    /** Half thickness over radius. */
    thickness: number;
    /** Optical depth: how much light the gas gives and hides. */
    density: number;
    brightness: number;
    /** Domain warp of the noise. */
    turbulence: number;
    /** 0 soft clouds, 1 fine bright threads. */
    filaments: number;
    /** How much of the finest structure shows; low values leave long smooth bands. */
    detail: number;
    /** How much of the disk is empty. */
    gaps: number;
    /** Size of the structure, rs. */
    scale: number;
    /** Stretch along the orbit. */
    stretch: number;
    /** Art speed of the orbital flow (rs/c per second). */
    flow: number;
    /** How fast the structure changes on its own. */
    evolve: number;
    /** How steeply the gas cools outward. */
    falloff: number;
  };
  light: {
    /** 1 is general relativity; 0 lets light run straight. */
    lensing: number;
    /** Brightening and blueshift of the side that comes towards you. */
    doppler: number;
    /** Gravitational redshift deep in the well. */
    redshift: number;
  };
  sky: {
    /** Glow of the empty sky. */
    ambient: number;
    stars: number;
    /** Angular size of the stars, milliradians. */
    starSize: number;
    nebula: number;
    nebulaScale: number;
  };
  extras: {
    /** Brightness of a glowing body on an orbit; 0 is none. */
    body: number;
    /** Its radius, rs. */
    bodySize: number;
    /** Its orbit, rs. */
    bodyOrbit: number;
    /** Tilt of its orbit to the disk, degrees. */
    bodyTilt: number;
    /** Brightness of the spacetime grid; 0 is none. */
    grid: number;
    /** Line spacing, rs. */
    gridSpacing: number;
    /** How far the grid sinks towards the hole. */
    gridDip: number;
  };
  look: {
    palette: PaletteId;
    finish: Finish;
    /** Isophote lines per doubling of brightness (contours and ink). */
    lines: number;
    exposure: number;
    bloomIntensity: number;
    bloomRadius: number;
    saturation: number;
    vignette: number;
    grain: number;
  };
  quality: {
    /** Render resolution, in CSS pixels per pixel of the trace. */
    resolution: number;
    /** Step length as a share of the distance from the hole. */
    step: number;
    /** Most steps a ray may take. */
    maxSteps: number;
    /** Temporal smoothing, 0 none. */
    smoothing: number;
    /** Lower the resolution when frames run long. */
    adaptive: boolean;
  };
}

export const SCHEMA: Schema = {
  seed: n(0, 9999, 1, 'seed', true),

  'camera.distance': n(6, 120, 0.1, 'distance (rs)'),
  'camera.elevation': n(-89, 89, 0.1, 'elevation (°)'),
  'camera.azimuth': n(-180, 180, 0.1, 'azimuth (°)'),
  'camera.orbit': n(-10, 10, 0.01, 'drift (°/s)'),
  'camera.sway': n(0, 30, 0.1, 'sway (°)'),
  'camera.roll': n(-90, 90, 0.1, 'roll (°)'),
  'camera.fov': n(5, 100, 0.1, 'field of view (°)'),
  'camera.shiftX': n(-0.6, 0.6, 0.005, 'frame across'),
  'camera.shiftY': n(-0.6, 0.6, 0.005, 'frame up'),

  'disk.inner': n(1.6, 12, 0.01, 'inner radius (rs)'),
  'disk.outer': n(3, 60, 0.1, 'outer radius (rs)'),
  'disk.thickness': n(0, 0.3, 0.001, 'thickness'),
  'disk.density': n(0, 4, 0.01, 'density'),
  'disk.brightness': n(0, 4, 0.01, 'brightness'),
  'disk.turbulence': n(0, 2, 0.01, 'turbulence'),
  'disk.filaments': n(0, 1, 0.01, 'filaments'),
  'disk.detail': n(0, 1, 0.01, 'fine detail'),
  'disk.gaps': n(0, 1, 0.01, 'gaps'),
  'disk.scale': n(0.2, 8, 0.01, 'structure size (rs)'),
  'disk.stretch': n(1, 8, 0.01, 'stretch along orbit'),
  'disk.flow': n(0, 40, 0.1, 'flow speed'),
  'disk.evolve': n(0, 2, 0.01, 'evolve'),
  'disk.falloff': n(0, 2, 0.01, 'cooling outward'),

  'light.lensing': n(0, 1.5, 0.01, 'lensing'),
  'light.doppler': n(0, 2, 0.01, 'Doppler'),
  'light.redshift': n(0, 2, 0.01, 'redshift'),

  'sky.ambient': n(0, 2, 0.01, 'sky glow'),
  'sky.stars': n(0, 3, 0.01, 'stars'),
  'sky.starSize': n(0.2, 4, 0.01, 'star size (mrad)'),
  'sky.nebula': n(0, 3, 0.01, 'nebula'),
  'sky.nebulaScale': n(0.3, 6, 0.01, 'nebula scale'),

  'extras.body': n(0, 4, 0.01, 'orbiting body'),
  'extras.bodySize': n(0.1, 2, 0.01, 'body size (rs)'),
  'extras.bodyOrbit': n(2, 30, 0.1, 'body orbit (rs)'),
  'extras.bodyTilt': n(-90, 90, 0.1, 'body orbit tilt (°)'),
  'extras.grid': n(0, 2, 0.01, 'spacetime grid'),
  'extras.gridSpacing': n(0.5, 8, 0.05, 'grid spacing (rs)'),
  'extras.gridDip': n(0, 12, 0.01, 'grid dip'),

  'look.palette': choice(PALETTE_IDS, 'palette'),
  'look.finish': choice(FINISHES, 'finish'),
  'look.lines': n(0.5, 8, 0.01, 'lines per doubling'),
  'look.exposure': n(0.1, 6, 0.01, 'exposure'),
  'look.bloomIntensity': n(0, 3, 0.01, 'glow'),
  'look.bloomRadius': n(0, 1, 0.01, 'glow radius'),
  'look.saturation': n(0, 2, 0.01, 'saturation'),
  'look.vignette': n(0, 1, 0.01, 'vignette'),
  'look.grain': n(0, 0.2, 0.001, 'grain'),

  'quality.resolution': n(0.25, 2, 0.01, 'resolution'),
  'quality.step': n(0.02, 0.4, 0.001, 'step length'),
  'quality.maxSteps': n(40, 1200, 1, 'step budget'),
  'quality.smoothing': n(0, 0.97, 0.01, 'temporal smoothing'),
  'quality.adaptive': bool('adaptive resolution'),
};

/** The default look ("Veil"). */
export const DEFAULT_SETTINGS: HorizonSettings = {
  seed: 7,
  camera: { distance: 30, elevation: 8, azimuth: -30, orbit: 0.8, sway: 3, roll: -9, fov: 36, shiftX: 0, shiftY: 0.02 },
  disk: {
    inner: 3,
    outer: 16,
    thickness: 0.015,
    density: 1.2,
    brightness: 1.2,
    turbulence: 0.8,
    filaments: 0.65,
    detail: 0.85,
    gaps: 0.45,
    scale: 2.2,
    stretch: 3.2,
    flow: 9,
    evolve: 0.35,
    falloff: 0.9,
  },
  light: { lensing: 1, doppler: 1, redshift: 1 },
  sky: { ambient: 0.3, stars: 0.8, starSize: 0.55, nebula: 0.6, nebulaScale: 1.4 },
  extras: { body: 0, bodySize: 0.5, bodyOrbit: 9, bodyTilt: 25, grid: 0, gridSpacing: 2, gridDip: 4 },
  look: {
    palette: 'veil',
    finish: 'luminous',
    lines: 2.5,
    exposure: 1.3,
    bloomIntensity: 0.7,
    bloomRadius: 0.6,
    saturation: 1.05,
    vignette: 0.45,
    grain: 0.025,
  },
  quality: { resolution: 0.75, step: 0.1, maxSteps: 360, smoothing: 0.85, adaptive: true },
};

export type { DeepPartial };

export function cloneSettings(s: HorizonSettings): HorizonSettings {
  return clone(s);
}

export function mergeSettings(base: HorizonSettings, patch: DeepPartial<HorizonSettings>): HorizonSettings {
  return merge(base, patch);
}

/** Problems with a settings object, or an empty list when it is valid. */
export function validateSettings(s: HorizonSettings): string[] {
  const errors = validateAgainst(SCHEMA, s);
  if (s.disk && s.disk.outer <= s.disk.inner) errors.push('disk.outer: must lie outside disk.inner');
  for (const [name, v] of [['quality.maxSteps', s.quality?.maxSteps], ['seed', s.seed]] as const) {
    if (!Number.isInteger(v)) errors.push(`${name}: not a whole number`);
  }
  return errors;
}
