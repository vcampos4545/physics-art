// Every tunable of the galaxy piece, the ranges the panel allows, and the
// helpers that resolve a preset into a complete, valid settings object.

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
import { SCENARIOS, type Scenario } from './initial';
import { PALETTE_IDS, type PaletteId } from './palettes';

export const COLOR_MODES = ['population', 'speed', 'galaxy', 'doppler'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

export const STAR_COUNTS = [16384, 32768, 65536, 131072, 262144, 524288] as const;
export const SOURCE_COUNTS = [1024, 2048, 3072, 4096, 6144, 8192] as const;

export interface GalaxySettings {
  seed: number;
  scenario: Scenario;
  sim: {
    /** Stars in total: the massive sources plus massless tracers. */
    stars: number;
    /** Massive disk particles that carry the self-gravity. */
    sources: number;
    /** Simulation time units per second. */
    timeScale: number;
    /** Plummer softening length of the sources. */
    softening: number;
    /** Largest leapfrog step; a frame is split into equal steps no longer than this. */
    maxStep: number;
    maxSubsteps: number;
    /** Pairwise halo friction (a stand-in for dynamical friction) that lets galaxies merge. */
    friction: number;
    /** How fast gas tracers shed random motion and follow the local flow (per time unit). */
    gasDrag: number;
    /** Start a new seed after this much simulated time (0 = never). */
    cycle: number;
  };
  galaxy: {
    halo: number;
    bulge: number;
    toomreQ: number;
    young: number;
    gas: number;
    thickness: number;
  };
  camera: {
    distance: number;
    /** Degrees above the orbital plane. */
    elevation: number;
    azimuth: number;
    /** Degrees per second of slow orbit. */
    orbitSpeed: number;
    /** Degrees of slow up-and-down sway. */
    sway: number;
    fov: number;
  };
  stars: {
    /** Sprite diameter in CSS pixels. */
    size: number;
    brightness: number;
    colorMode: ColorMode;
    /** How strongly compressed regions light up young stars and gas. */
    starburst: number;
    /** Faint persistent trails (0 = off). */
    trails: number;
    /** Trail fade time constant, seconds. */
    trailLength: number;
  };
  glow: {
    /** Soft unresolved starlight under the points. */
    diffuse: number;
    /** Glowing gas in compressed regions. */
    emission: number;
    /** Dust lanes from the cold gas. */
    dust: number;
    /** Faint stars far behind the scene. */
    fieldStars: number;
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
 * The schema: one entry per leaf of GalaxySettings, keyed by dotted path.
 * The panel is built from it and presets are validated against it.
 * Entries marked rebuild start the simulation over when they change.
 */
export const SCHEMA: Schema = {
  seed: n(0, 9999, 1, 'seed', true),
  scenario: choice(SCENARIOS, 'scenario', true),

  'sim.stars': choice(STAR_COUNTS, 'stars', true),
  'sim.sources': choice(SOURCE_COUNTS, 'gravity sources', true),
  'sim.timeScale': n(0, 8, 0.05, 'time speed'),
  'sim.softening': n(0.02, 0.4, 0.005, 'softening', true),
  'sim.maxStep': n(0.005, 0.05, 0.001, 'max step'),
  'sim.maxSubsteps': n(1, 6, 1, 'max steps / frame'),
  'sim.friction': n(0, 3, 0.01, 'halo friction'),
  'sim.gasDrag': n(0, 5, 0.05, 'gas cooling'),
  'sim.cycle': n(0, 600, 1, 'new seed after (time)'),

  'galaxy.halo': n(1, 12, 0.1, 'halo / disk mass', true),
  'galaxy.bulge': n(0, 1, 0.01, 'bulge / disk mass', true),
  'galaxy.toomreQ': n(0.6, 3, 0.01, 'Toomre Q', true),
  'galaxy.young': n(0, 0.7, 0.01, 'young stars', true),
  'galaxy.gas': n(0, 0.4, 0.01, 'gas', true),
  'galaxy.thickness': n(0.02, 0.3, 0.005, 'thickness', true),

  'camera.distance': n(5, 120, 0.5, 'distance'),
  'camera.elevation': n(-89, 89, 0.5, 'elevation'),
  'camera.azimuth': n(-360, 360, 0.5, 'azimuth'),
  'camera.orbitSpeed': n(-10, 10, 0.05, 'orbit speed'),
  'camera.sway': n(0, 40, 0.5, 'sway'),
  'camera.fov': n(15, 80, 1, 'field of view'),

  'stars.size': n(0.5, 6, 0.05, 'size (px)'),
  'stars.brightness': n(0, 4, 0.01, 'brightness'),
  'stars.colorMode': choice(COLOR_MODES, 'colour by'),
  'stars.starburst': n(0, 3, 0.01, 'starburst'),
  'stars.trails': n(0, 1, 0.01, 'trails'),
  'stars.trailLength': n(0.1, 10, 0.05, 'trail length (s)'),

  'glow.diffuse': n(0, 3, 0.01, 'diffuse light'),
  'glow.emission': n(0, 3, 0.01, 'gas glow'),
  'glow.dust': n(0, 3, 0.01, 'dust lanes'),
  'glow.fieldStars': n(0, 2, 0.01, 'field stars'),

  'post.palette': choice(PALETTE_IDS, 'palette'),
  'post.exposure': n(0.1, 4, 0.01, 'exposure'),
  'post.bloomIntensity': n(0, 3, 0.01, 'bloom intensity'),
  'post.bloomRadius': n(0, 1, 0.01, 'bloom radius'),
  'post.saturation': n(0, 2, 0.01, 'saturation'),
  'post.vignette': n(0, 1, 0.01, 'vignette'),
  'post.grain': n(0, 0.2, 0.001, 'grain'),
};

/** The default look ("Tidal Embrace"): two spirals on a collision course, gold cores and ice-blue arms. */
export const DEFAULT_SETTINGS: GalaxySettings = {
  seed: 3,
  scenario: 'merger',
  sim: {
    stars: 65536,
    sources: 4096,
    timeScale: 1.6,
    softening: 0.08,
    maxStep: 0.03,
    maxSubsteps: 1,
    friction: 0.35,
    gasDrag: 1,
    cycle: 150,
  },
  galaxy: {
    halo: 4,
    bulge: 0.25,
    toomreQ: 1.3,
    young: 0.35,
    gas: 0.1,
    thickness: 0.08,
  },
  camera: {
    distance: 38,
    elevation: 52,
    azimuth: -30,
    orbitSpeed: 0.8,
    sway: 6,
    fov: 38,
  },
  stars: {
    size: 1.6,
    brightness: 1,
    colorMode: 'population',
    starburst: 1,
    trails: 0,
    trailLength: 1.5,
  },
  glow: {
    diffuse: 0.8,
    emission: 0.8,
    dust: 0.7,
    fieldStars: 0.5,
  },
  post: {
    palette: 'aurelian',
    exposure: 1.1,
    bloomIntensity: 0.6,
    bloomRadius: 0.65,
    saturation: 1.05,
    vignette: 0.5,
    grain: 0.02,
  },
};

export type { DeepPartial };

export function cloneSettings(s: GalaxySettings): GalaxySettings {
  return clone(s);
}

/** Overlay a partial settings tree onto a base, returning a new object. */
export function mergeSettings(base: GalaxySettings, patch: DeepPartial<GalaxySettings>): GalaxySettings {
  return merge(base, patch);
}

/** Problems with a settings object, or an empty list when it is valid. */
export function validateSettings(s: GalaxySettings): string[] {
  const errors = validateAgainst(SCHEMA, s);
  if (s.sim && s.sim.sources > s.sim.stars) errors.push('sim.sources: more sources than stars');
  return errors;
}

/** The settings whose change needs a fresh simulation. */
export function rebuildKey(s: GalaxySettings): string {
  return Object.entries(SCHEMA)
    .filter(([, spec]) => 'rebuild' in spec && spec.rebuild)
    .map(([path]) => String(getPath(s, path)))
    .join('|');
}
