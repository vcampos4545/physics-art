// Every tunable of the fluid piece, the ranges the panel allows, and the
// helpers that resolve a preset into a complete, valid settings object.

import {
  type DeepPartial,
  type ParamSpec,
  bool,
  choice,
  cloneSettings as cloneGeneric,
  color,
  getPath as getGeneric,
  leafPaths,
  mergeSettings as mergeGeneric,
  num,
  palette,
  setPath as setGeneric,
  validateAgainst,
} from '../../lib/settings';

export const BLEND_MODES = ['normal', 'add', 'screen', 'multiply', 'soft-light'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

export const LAYER_IDS = ['dye', 'particles', 'vorticity'] as const;
export type LayerId = (typeof LAYER_IDS)[number];

export const LAYER_ORDERS = [
  'dye, particles, vorticity',
  'dye, vorticity, particles',
  'vorticity, dye, particles',
  'particles, dye, vorticity',
] as const;
export type LayerOrder = (typeof LAYER_ORDERS)[number];

export const ADVECTION_SCHEMES = ['maccormack', 'semi-lagrangian'] as const;
export const PARTICLE_COLOR_MODES = ['populations', 'gradient', 'dye', 'vorticity'] as const;

/** Settings every layer shares. */
export interface LayerSettings {
  enabled: boolean;
  /** How much of the layer is mixed into what lies below it. */
  opacity: number;
  /** Strength of the layer's own signal before blending. */
  intensity: number;
  blend: BlendMode;
  /** Share of the layer that feeds the bloom (glow) pass. */
  glow: number;
}

export interface FluidSettings {
  seed: number;
  sim: {
    /** Velocity cells along the canvas height. */
    resolution: number;
    /** Dye texels per velocity cell. */
    dyeScale: number;
    timeScale: number;
    advection: (typeof ADVECTION_SCHEMES)[number];
    pressureIterations: number;
    /** Vorticity confinement strength (epsilon). */
    confinement: number;
    /** Linear drag, per second. */
    drag: number;
    /** Grid-scale viscosity in cells^2 / s: damps cell-sized noise, keeps larger eddies. */
    viscosity: number;
  };
  forcing: {
    /** Large, slowly evolving circulation from drifting gyres. */
    largeStrength: number;
    /** Size of the large gyres, in canvas heights. */
    largeScale: number;
    /** Medium gyres that seed interacting vortices. */
    mediumStrength: number;
    mediumScale: number;
    /** How fast the gyres wander and breathe. */
    evolution: number;
    /** Wandering stirrers that push and swirl the fluid. */
    stirrers: number;
    stirrerPush: number;
    stirrerSwirl: number;
    stirrerRadius: number;
    stirrerSpeed: number;
    pointerStrength: number;
    pointerRadius: number;
  };
  dye: LayerSettings & {
    /** Dye deposited per second by each stirrer. */
    injection: number;
    injectionRadius: number;
    /** Fraction of dye lost per second. */
    dissipation: number;
    palette: string[];
  };
  particles: LayerSettings & {
    count: number;
    lifetime: number;
    lifeJitter: number;
    /** Time constant of the trail fade, seconds. Longer = longer trails. */
    trailLength: number;
    /** How far old trails are carried by the flow (0 = painted in place). */
    trailDrift: number;
    /** Line half-width in CSS pixels. */
    width: number;
    softness: number;
    roundCaps: boolean;
    /** Opacity of each deposited segment. */
    deposit: number;
    /** Exponent on trail coverage; higher keeps only the fresher, denser strands. */
    contrast: number;
    colorMode: (typeof PARTICLE_COLOR_MODES)[number];
    palette: string[];
    brightnessJitter: number;
    /** Share of particles spawned around the stirrers instead of anywhere. */
    spawnBias: number;
  };
  vorticity: LayerSettings & {
    /** Scales omega before the colour mapping. */
    sensitivity: number;
    /** Exponent shaping the response; higher isolates strong vortices. */
    contrast: number;
    /** Gradient for counter-clockwise (positive) rotation: core-to-edge stops. */
    positive: [string, string, string];
    /** Gradient for clockwise (negative) rotation. */
    negative: [string, string, string];
  };
  post: {
    background: string;
    /** Secondary colour for the soft background gradient. */
    backgroundGlow: string;
    exposure: number;
    bloomIntensity: number;
    bloomRadius: number;
    saturation: number;
    vignette: number;
    grain: number;
  };
  layerOrder: LayerOrder;
}

const layer = (prefix: string): Record<string, ParamSpec> => ({
  [`${prefix}.enabled`]: bool('enabled'),
  [`${prefix}.opacity`]: num(0, 1, 0.01, 'opacity'),
  [`${prefix}.intensity`]: num(0, 4, 0.01, 'intensity'),
  [`${prefix}.blend`]: choice(BLEND_MODES, 'blend'),
  [`${prefix}.glow`]: num(0, 2, 0.01, 'glow'),
});

/**
 * The schema: one entry per leaf of FluidSettings, keyed by dotted path.
 * The panel is built from it and presets are validated against it.
 */
export const SCHEMA: Record<string, ParamSpec> = {
  seed: num(0, 9999, 1, 'seed', true),
  'sim.resolution': choice([128, 192, 256, 320, 384, 448, 512], 'grid rows', true),
  'sim.dyeScale': choice([1, 1.5, 2, 2.5, 3], 'dye detail', true),
  'sim.timeScale': num(0, 3, 0.01, 'time scale'),
  'sim.advection': choice(ADVECTION_SCHEMES, 'advection'),
  'sim.pressureIterations': num(4, 80, 1, 'pressure iterations'),
  'sim.confinement': num(0, 1.5, 0.01, 'vorticity confinement'),
  'sim.drag': num(0, 2, 0.01, 'drag'),
  'sim.viscosity': num(0, 3, 0.01, 'grid-scale viscosity'),

  'forcing.largeStrength': num(0, 3, 0.01, 'large-scale strength'),
  'forcing.largeScale': num(0.3, 3, 0.01, 'large-scale size'),
  'forcing.mediumStrength': num(0, 3, 0.01, 'medium-scale strength'),
  'forcing.mediumScale': num(0.05, 0.6, 0.01, 'medium-scale size'),
  'forcing.evolution': num(0, 1, 0.005, 'evolution speed'),
  'forcing.stirrers': num(0, 8, 1, 'stirrers'),
  'forcing.stirrerPush': num(0, 10, 0.01, 'stirrer push'),
  'forcing.stirrerSwirl': num(-10, 10, 0.01, 'stirrer swirl'),
  'forcing.stirrerRadius': num(0.005, 0.2, 0.001, 'stirrer radius'),
  'forcing.stirrerSpeed': num(0, 1, 0.005, 'stirrer speed'),
  'forcing.pointerStrength': num(0, 40, 0.1, 'pointer strength'),
  'forcing.pointerRadius': num(0.005, 0.2, 0.001, 'pointer radius'),

  ...layer('dye'),
  'dye.injection': num(0, 10, 0.01, 'injection'),
  'dye.injectionRadius': num(0.005, 0.2, 0.001, 'injection radius'),
  'dye.dissipation': num(0, 1, 0.001, 'dissipation'),
  'dye.palette': palette('palette'),

  ...layer('particles'),
  'particles.count': choice([2048, 4096, 8192, 12288, 16384, 32768, 65536, 131072, 196608, 262144], 'count', true),
  'particles.lifetime': num(0.5, 40, 0.1, 'lifetime (s)'),
  'particles.lifeJitter': num(0, 1, 0.01, 'lifetime jitter'),
  'particles.trailLength': num(0.05, 30, 0.01, 'trail length (s)'),
  'particles.trailDrift': num(0, 1, 0.01, 'trail drift'),
  'particles.width': num(0.2, 6, 0.05, 'width (px)'),
  'particles.softness': num(0, 1, 0.01, 'softness'),
  'particles.roundCaps': bool('round caps'),
  'particles.deposit': num(0, 1, 0.005, 'deposit'),
  'particles.contrast': num(0.5, 4, 0.01, 'contrast'),
  'particles.colorMode': choice(PARTICLE_COLOR_MODES, 'colour mode'),
  'particles.palette': palette('palette'),
  'particles.brightnessJitter': num(0, 1, 0.01, 'brightness jitter'),
  'particles.spawnBias': num(0, 1, 0.01, 'spawn near stirrers'),

  ...layer('vorticity'),
  'vorticity.sensitivity': num(0.01, 2, 0.001, 'sensitivity'),
  'vorticity.contrast': num(0.2, 4, 0.01, 'contrast'),
  'vorticity.positive': palette('positive gradient', 3, 3),
  'vorticity.negative': palette('negative gradient', 3, 3),

  'post.background': color('background'),
  'post.backgroundGlow': color('background glow'),
  'post.exposure': num(0.1, 4, 0.01, 'exposure'),
  'post.bloomIntensity': num(0, 3, 0.01, 'bloom intensity'),
  'post.bloomRadius': num(0, 1, 0.01, 'bloom radius'),
  'post.saturation': num(0, 2, 0.01, 'saturation'),
  'post.vignette': num(0, 1, 0.01, 'vignette'),
  'post.grain': num(0, 0.2, 0.001, 'grain'),

  layerOrder: choice(LAYER_ORDERS, 'layer order'),
};

/**
 * The base every preset patches: deep blue-black, teal and plum dye and copper/teal vorticity glow.
 * The particle trails layer is off here; presets that show particles switch it on.
 */
export const DEFAULT_SETTINGS: FluidSettings = {
  seed: 7,
  sim: {
    resolution: 320,
    dyeScale: 2,
    timeScale: 1,
    advection: 'maccormack',
    pressureIterations: 28,
    confinement: 0.32,
    drag: 0.12,
    viscosity: 1,
  },
  forcing: {
    largeStrength: 0.4,
    largeScale: 1.1,
    mediumStrength: 0.3,
    mediumScale: 0.22,
    evolution: 0.06,
    stirrers: 5,
    stirrerPush: 1.2,
    stirrerSwirl: 1.6,
    stirrerRadius: 0.045,
    stirrerSpeed: 0.07,
    pointerStrength: 14,
    pointerRadius: 0.04,
  },
  dye: {
    enabled: true,
    opacity: 0.85,
    intensity: 1.1,
    blend: 'normal',
    glow: 0.15,
    injection: 1,
    injectionRadius: 0.035,
    dissipation: 0.06,
    palette: ['#1d6f7a', '#4a2f6e', '#7a3550', '#1f4a72'],
  },
  particles: {
    enabled: false,
    opacity: 0.8,
    intensity: 0.9,
    blend: 'add',
    glow: 0.35,
    count: 8192,
    lifetime: 9,
    lifeJitter: 0.6,
    trailLength: 3.5,
    trailDrift: 0,
    width: 0.55,
    softness: 0.3,
    roundCaps: false,
    deposit: 0.22,
    contrast: 1.9,
    colorMode: 'populations',
    palette: ['#f1e4c8', '#e3a857', '#9fc7c0', '#e07a5f'],
    brightnessJitter: 0.7,
    spawnBias: 0.15,
  },
  vorticity: {
    enabled: true,
    opacity: 0.7,
    intensity: 0.9,
    blend: 'screen',
    glow: 0.6,
    sensitivity: 0.09,
    contrast: 1.6,
    positive: ['#2a1206', '#b8612a', '#f0b27a'],
    negative: ['#04161c', '#1f7d86', '#8fdcd4'],
  },
  post: {
    background: '#05060b',
    backgroundGlow: '#0c1322',
    exposure: 1.05,
    bloomIntensity: 0.55,
    bloomRadius: 0.6,
    saturation: 1,
    vignette: 0.55,
    grain: 0.025,
  },
  layerOrder: 'dye, particles, vorticity',
};

export type { DeepPartial, ParamSpec };

export function cloneSettings(s: FluidSettings): FluidSettings {
  return cloneGeneric(s);
}

/** Overlay a partial settings tree onto a base, returning a new object. */
export function mergeSettings(base: FluidSettings, patch: DeepPartial<FluidSettings>): FluidSettings {
  return mergeGeneric(base, patch);
}

export function getPath(s: FluidSettings, path: string): unknown {
  return getGeneric(s, path);
}

export function setPath(s: FluidSettings, path: string, value: unknown): void {
  setGeneric(s, path, value);
}

export { leafPaths };

/** Problems with a settings object, or an empty list when it is valid. */
export function validateSettings(s: FluidSettings): string[] {
  return validateAgainst(SCHEMA, s);
}
