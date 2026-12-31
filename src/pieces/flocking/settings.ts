// Every tunable of the flocking piece, the ranges the panel allows, and the
// helpers that resolve a preset into a complete, valid settings object.
//
// Units: the world is one unit tall and (canvas aspect) units wide, so a
// radius of 0.05 is 5% of the canvas height. Speeds are world units per
// second and forces world units per second squared.

import {
  type DeepPartial,
  type Schema,
  bool,
  choice,
  cloneSettings as cloneTree,
  color,
  mergeSettings as mergeTree,
  num,
  validateAgainst,
} from '../../lib/settings';

export const EDGE_MODES = ['steer', 'wrap'] as const;
export const OBSTACLE_LAYOUTS = ['scatter', 'ring', 'columns', 'reef', 'none'] as const;
export const POINTER_MODES = ['scatter', 'attract', 'obstacle'] as const;
export const TRAIL_BLENDS = ['add', 'screen', 'normal'] as const;
export const SPECIES_IDS = ['speciesA', 'speciesB', 'speciesC'] as const;
export const MAX_SPECIES = SPECIES_IDS.length;
export const MAX_PREDATORS = 8;
export const MAX_OBSTACLES = 48;
export const COUNTS = [500, 1000, 2000, 3000, 4000, 6000, 8000, 12000, 16000] as const;

export type SpeciesId = (typeof SPECIES_IDS)[number];

/** The rules one species flies by, and how it treats the others. */
export interface SpeciesRules {
  /** Relative share of the population. */
  share: number;
  /** Trail colour at cruising speed. */
  color: string;
  /** Colour the trail leans to at full speed (see trails.speedTint). */
  accent: string;
  separation: number;
  separationRadius: number;
  alignment: number;
  alignmentRadius: number;
  cohesion: number;
  cohesionRadius: number;
  /** Field of view for alignment and cohesion, degrees (360 sees all round). */
  viewAngle: number;
  maxSpeed: number;
  /** Limit on each steering force (Reynolds' max force). */
  maxForce: number;
  /**
   * How this species treats the others: 1 flocks with them as if they were
   * its own, 0 only keeps its distance, -1 flees them.
   */
  kinship: number;
}

export interface FlockSettings {
  seed: number;
  flock: {
    count: (typeof COUNTS)[number];
    /** How many species share the sky (speciesA..C). */
    species: number;
    edges: (typeof EDGE_MODES)[number];
    /** Width of the band near the edge where 'steer' turns agents back. */
    edgeMargin: number;
    /**
     * About how many neighbours each agent reads per frame; in a crowd it reads
     * an even sample of this size (starlings are thought to track about seven).
     */
    maxNeighbors: number;
    /** Slowest an agent may fly, as a fraction of its max speed. */
    minSpeed: number;
    timeScale: number;
  };
  speciesA: SpeciesRules;
  speciesB: SpeciesRules;
  speciesC: SpeciesRules;
  predators: {
    enabled: boolean;
    count: number;
    speed: number;
    maxForce: number;
    /** How far a predator sees prey. */
    sight: number;
    /** How close a predator must come before prey flees. */
    fearRadius: number;
    /** Weight of the flee force. */
    fear: number;
    color: string;
    /** Trail width relative to the flock's. */
    width: number;
  };
  obstacles: {
    enabled: boolean;
    layout: (typeof OBSTACLE_LAYOUTS)[number];
    count: number;
    size: number;
    /** Strength of the turn away from an obstacle ahead. */
    avoidance: number;
    /** How strongly obstacles are drawn (0 hides them; they still deflect the flock). */
    opacity: number;
    color: string;
  };
  wind: {
    enabled: boolean;
    strength: number;
    /** Direction the wind blows toward, degrees counter-clockwise from +x. */
    angle: number;
    /** How much the wind gusts and veers over time. */
    gusts: number;
  };
  flow: {
    enabled: boolean;
    /** Strength of the curl-noise flow field. */
    strength: number;
    /** Size of its eddies, in canvas heights. */
    scale: number;
    /** How fast the field evolves. */
    evolution: number;
  };
  attractors: {
    enabled: boolean;
    count: number;
    strength: number;
    /** Tangential share of the pull: 0 pulls straight in, 1 swirls around. */
    swirl: number;
    /** How fast the attractors wander. */
    speed: number;
  };
  pointer: {
    /** What a press on the canvas does. */
    mode: (typeof POINTER_MODES)[number];
    strength: number;
    radius: number;
  };
  trails: {
    /** Time constant of the trail fade, seconds. Longer = longer trails. */
    length: number;
    /** Opacity of each deposited segment. */
    opacity: number;
    /** Line half-width in CSS pixels. */
    width: number;
    softness: number;
    intensity: number;
    /** Exponent on trail coverage; higher keeps only the fresher, denser strokes. */
    contrast: number;
    glow: number;
    blend: (typeof TRAIL_BLENDS)[number];
    /** How far a trail leans from a species' colour to its accent as it speeds up. */
    speedTint: number;
    /** Spread of per-agent brightness: depth instead of a uniform mat of lines. */
    brightnessJitter: number;
  };
  agents: {
    /** Radius of the agent marks in CSS pixels (0 hides them). */
    size: number;
    opacity: number;
    glow: number;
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
}

const n = num;

const species = (id: SpeciesId): Schema => ({
  [`${id}.share`]: n(0.05, 1, 0.01, 'population share', true),
  [`${id}.color`]: color('colour'),
  [`${id}.accent`]: color('accent'),
  [`${id}.separation`]: n(0, 5, 0.01, 'separation'),
  [`${id}.separationRadius`]: n(0.002, 0.1, 0.001, 'separation radius'),
  [`${id}.alignment`]: n(0, 5, 0.01, 'alignment'),
  [`${id}.alignmentRadius`]: n(0.005, 0.2, 0.001, 'alignment radius'),
  [`${id}.cohesion`]: n(0, 5, 0.01, 'cohesion'),
  [`${id}.cohesionRadius`]: n(0.005, 0.2, 0.001, 'cohesion radius'),
  [`${id}.viewAngle`]: n(30, 360, 1, 'view angle (deg)'),
  [`${id}.maxSpeed`]: n(0.02, 1.5, 0.005, 'max speed'),
  [`${id}.maxForce`]: n(0.05, 10, 0.01, 'max force'),
  [`${id}.kinship`]: n(-1, 1, 0.01, 'kinship to others'),
});

/**
 * The schema: one entry per leaf of FlockSettings, keyed by dotted path.
 * The panel is built from it and presets are validated against it.
 */
export const SCHEMA: Schema = {
  seed: n(0, 9999, 1, 'seed', true),
  'flock.count': choice(COUNTS, 'agents', true),
  'flock.species': n(1, MAX_SPECIES, 1, 'species', true),
  'flock.edges': choice(EDGE_MODES, 'edges'),
  'flock.edgeMargin': n(0.01, 0.4, 0.005, 'edge margin'),
  'flock.maxNeighbors': n(2, 64, 1, 'neighbours read'),
  'flock.minSpeed': n(0, 1, 0.01, 'min speed (x max)'),
  'flock.timeScale': n(0, 3, 0.01, 'time scale'),

  ...species('speciesA'),
  ...species('speciesB'),
  ...species('speciesC'),

  'predators.enabled': bool('enabled'),
  'predators.count': n(1, MAX_PREDATORS, 1, 'count', true),
  'predators.speed': n(0.02, 2, 0.005, 'speed'),
  'predators.maxForce': n(0.05, 10, 0.01, 'max force'),
  'predators.sight': n(0.02, 1, 0.005, 'sight'),
  'predators.fearRadius': n(0.01, 0.5, 0.005, 'fear radius'),
  'predators.fear': n(0, 10, 0.01, 'fear'),
  'predators.color': color('colour'),
  'predators.width': n(0.2, 6, 0.05, 'trail width (x)'),

  'obstacles.enabled': bool('enabled'),
  'obstacles.layout': choice(OBSTACLE_LAYOUTS, 'layout', true),
  'obstacles.count': n(1, 32, 1, 'count', true),
  'obstacles.size': n(0.01, 0.3, 0.005, 'size', true),
  'obstacles.avoidance': n(0, 10, 0.01, 'avoidance'),
  'obstacles.opacity': n(0, 1, 0.01, 'opacity'),
  'obstacles.color': color('colour'),

  'wind.enabled': bool('enabled'),
  'wind.strength': n(0, 2, 0.005, 'strength'),
  'wind.angle': n(-180, 180, 1, 'direction (deg)'),
  'wind.gusts': n(0, 1, 0.01, 'gusts'),

  'flow.enabled': bool('enabled'),
  'flow.strength': n(0, 3, 0.005, 'strength'),
  'flow.scale': n(0.05, 2, 0.01, 'eddy size'),
  'flow.evolution': n(0, 1, 0.005, 'evolution'),

  'attractors.enabled': bool('enabled'),
  'attractors.count': n(1, 6, 1, 'count'),
  'attractors.strength': n(0, 3, 0.005, 'strength'),
  'attractors.swirl': n(-1, 1, 0.01, 'swirl'),
  'attractors.speed': n(0, 1, 0.005, 'wander speed'),

  'pointer.mode': choice(POINTER_MODES, 'press to'),
  'pointer.strength': n(0, 10, 0.01, 'strength'),
  'pointer.radius': n(0.02, 0.6, 0.005, 'radius'),

  'trails.length': n(0.05, 30, 0.01, 'length (s)'),
  'trails.opacity': n(0, 1, 0.005, 'opacity'),
  'trails.width': n(0.2, 6, 0.05, 'width (px)'),
  'trails.softness': n(0, 1, 0.01, 'softness'),
  'trails.intensity': n(0, 4, 0.01, 'intensity'),
  'trails.contrast': n(0.5, 4, 0.01, 'contrast'),
  'trails.glow': n(0, 2, 0.01, 'glow'),
  'trails.blend': choice(TRAIL_BLENDS, 'blend'),
  'trails.speedTint': n(0, 1, 0.01, 'speed tint'),
  'trails.brightnessJitter': n(0, 1, 0.01, 'brightness jitter'),

  'agents.size': n(0, 6, 0.05, 'size (px, 0 hides)'),
  'agents.opacity': n(0, 1, 0.01, 'opacity'),
  'agents.glow': n(0, 2, 0.01, 'glow'),

  'post.background': color('background'),
  'post.backgroundGlow': color('background glow'),
  'post.exposure': n(0.1, 4, 0.01, 'exposure'),
  'post.bloomIntensity': n(0, 3, 0.01, 'bloom intensity'),
  'post.bloomRadius': n(0, 1, 0.01, 'bloom radius'),
  'post.saturation': n(0, 2, 0.01, 'saturation'),
  'post.vignette': n(0, 1, 0.01, 'vignette'),
  'post.grain': n(0, 0.2, 0.001, 'grain'),
};

const baseSpecies: SpeciesRules = {
  share: 1,
  color: '#f0dcb4',
  accent: '#ffb46b',
  separation: 1.6,
  separationRadius: 0.014,
  alignment: 1.1,
  alignmentRadius: 0.045,
  cohesion: 0.9,
  cohesionRadius: 0.06,
  viewAngle: 270,
  maxSpeed: 0.26,
  maxForce: 0.9,
  kinship: 0.15,
};

/**
 * The default look ("Dusk Murmuration"): two species, pale gold and sea-glass
 * teal, weaving through a slow curl-noise current while two ember predators
 * cut through them.
 */
export const DEFAULT_SETTINGS: FlockSettings = {
  seed: 11,
  flock: {
    count: 6000,
    species: 2,
    edges: 'steer',
    edgeMargin: 0.1,
    maxNeighbors: 14,
    minSpeed: 0.45,
    timeScale: 1,
  },
  speciesA: { ...baseSpecies },
  speciesB: {
    ...baseSpecies,
    share: 0.8,
    color: '#7cc9bd',
    accent: '#c6f0e4',
    alignment: 1.3,
    cohesion: 0.8,
    maxSpeed: 0.24,
    kinship: -0.2,
  },
  speciesC: {
    ...baseSpecies,
    share: 0.6,
    color: '#d98aa6',
    accent: '#f6c7d3',
    kinship: -0.4,
  },
  predators: {
    enabled: true,
    count: 2,
    speed: 0.34,
    maxForce: 0.7,
    sight: 0.35,
    fearRadius: 0.12,
    fear: 3.2,
    color: '#ff7a45',
    width: 2.6,
  },
  obstacles: {
    enabled: false,
    layout: 'scatter',
    count: 7,
    size: 0.06,
    avoidance: 3,
    opacity: 0.6,
    color: '#5c6a80',
  },
  wind: { enabled: false, strength: 0.12, angle: 15, gusts: 0.5 },
  flow: { enabled: true, strength: 0.16, scale: 0.55, evolution: 0.08 },
  attractors: { enabled: false, count: 2, strength: 0.3, swirl: 0.6, speed: 0.08 },
  pointer: { mode: 'scatter', strength: 3, radius: 0.14 },
  trails: {
    length: 2.4,
    opacity: 0.16,
    width: 0.6,
    softness: 0.3,
    intensity: 1,
    contrast: 1.7,
    glow: 0.45,
    blend: 'add',
    speedTint: 0.5,
    brightnessJitter: 0.6,
  },
  agents: { size: 0.9, opacity: 0.55, glow: 0.4 },
  post: {
    background: '#04050a',
    backgroundGlow: '#0c1222',
    exposure: 1.05,
    bloomIntensity: 0.6,
    bloomRadius: 0.6,
    saturation: 1,
    vignette: 0.55,
    grain: 0.022,
  },
};

export type { DeepPartial };

export const cloneSettings: (s: FlockSettings) => FlockSettings = cloneTree;

export const mergeSettings: (base: FlockSettings, patch: DeepPartial<FlockSettings>) => FlockSettings = mergeTree;

/** Problems with a settings object, or an empty list when it is valid. */
export function validateSettings(s: FlockSettings): string[] {
  return validateAgainst(SCHEMA, s);
}

/** The species that are active, in order. */
export function activeSpecies(s: FlockSettings): SpeciesRules[] {
  return SPECIES_IDS.slice(0, Math.round(s.flock.species)).map((id) => s[id]);
}
