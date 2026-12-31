// Every tunable of the morphogenesis piece, the ranges the panel allows, and
// the helpers that resolve a preset into a complete, valid settings object.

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
 * Where the first tissue comes from.
 * seeds: a few scattered specks that grow into the dark.
 * ring: one ring in the middle, spreading inwards and out.
 * scatter: many tiny specks, so the canvas fills quickly.
 * field: a faint noise everywhere, so the pattern appears all at once.
 */
export const SEEDINGS = ['seeds', 'ring', 'scatter', 'field'] as const;
export type Seeding = (typeof SEEDINGS)[number];

/** What dragging does. */
export const BRUSHES = ['seed', 'disturb', 'erase'] as const;
export type Brush = (typeof BRUSHES)[number];

/**
 * The flow that anisotropic diffusion follows.
 * curl: the streamlines of a slow noise, swirling like fur or wood grain.
 * whorl: circles around a few drifting centres, like fingerprints.
 * parallel: one direction that slowly turns, for zebra-like bands.
 */
export const FLOWS = ['curl', 'whorl', 'parallel'] as const;
export type Flow = (typeof FLOWS)[number];

/** What the tissue colour follows. */
export const COLOR_BY = ['age', 'change', 'depth', 'tissue'] as const;
export type ColorBy = (typeof COLOR_BY)[number];

/**
 * How the surface takes the light.
 * satin: soft broad sheen. lacquer: a tight, bright highlight.
 * wax: matte, with light passing through the thin parts.
 * glass: translucent, the ground showing through and edges lit from within.
 */
export const FINISHES = ['satin', 'lacquer', 'wax', 'glass'] as const;
export type Finish = (typeof FINISHES)[number];

export interface MorphSettings {
  seed: number;
  reaction: {
    /** Gray-Scott feed rate F at the centre of the variation. */
    feed: number;
    /** Gray-Scott kill rate k at the centre of the variation. */
    kill: number;
    /** Diffusion of the substrate u, grid units² per time unit. The activator v diffuses at `ratio` of it. */
    diffusion: number;
    /** Dv / Du. */
    ratio: number;
  };
  growth: {
    /** CSS pixels per simulation cell: the size of the whole pattern on screen. */
    scale: number;
    /** Simulation time units per frame at 60 fps. */
    speed: number;
    /** 0 the same tissue everywhere; 1 feed and kill sweep through several regimes across the canvas. */
    variation: number;
    /** Size of the tissue regions, in simulation cells. */
    patch: number;
    /** How quickly the regions move and turn into each other. */
    drift: number;
    /** Share of the canvas, drifting, where conditions turn too harsh and the tissue dies back. */
    clearings: number;
    /** Pattern scale variation across the canvas: 0 even, 1 down to half size in places. */
    scaleVariation: number;
    /** Hold the amount of tissue in a band, so the piece neither dies out nor fills up. */
    homeostasis: boolean;
  };
  flow: {
    /** 0 isotropic diffusion; 1 diffusion almost only along the flow. */
    anisotropy: number;
    field: Flow;
    /** Size of the flow's swirls, simulation cells. */
    size: number;
    /** How quickly the flow turns. */
    turn: number;
  };
  seeding: {
    mode: Seeding;
    /** Number of seeds (for seeds and scatter). */
    count: number;
    brush: Brush;
    /** Brush radius, CSS pixels. */
    brushSize: number;
  };
  light: {
    /** Direction the light comes from, degrees, 0 is from the right, 90 from the top. */
    azimuth: number;
    /** Height of the light over the surface, degrees. */
    elevation: number;
    /** How tall the relief stands. */
    relief: number;
    /** Strength of the specular highlight. */
    specular: number;
    /** Light from the opposite side, as a fraction of the key. */
    fill: number;
  };
  material: {
    palette: PaletteId;
    finish: Finish;
    colorBy: ColorBy;
    /** Thin luminous contour lines along the tissue's edge. */
    edges: number;
    /** Contour level, as a share of the activator's range. */
    edgeLevel: number;
    /** 0 opaque; 1 the tissue looks deep and lets light through its thin parts. */
    depth: number;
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

/** Bounds the step shader is tested at. */
export const LIMITS = {
  feed: [0.005, 0.1],
  kill: [0.03, 0.075],
  diffusion: [0.3, 1.2],
  ratio: [0.25, 0.75],
  anisotropy: [0, 0.9],
} as const;

/**
 * The schema: one entry per leaf of MorphSettings, keyed by dotted path. The
 * panel is built from it and presets are validated against it.
 */
export const SCHEMA: Schema = {
  seed: n(0, 9999, 1, 'seed', true),

  'reaction.feed': n(LIMITS.feed[0], LIMITS.feed[1], 0.0001, 'feed (F)'),
  'reaction.kill': n(LIMITS.kill[0], LIMITS.kill[1], 0.0001, 'kill (k)'),
  'reaction.diffusion': n(LIMITS.diffusion[0], LIMITS.diffusion[1], 0.01, 'diffusion'),
  'reaction.ratio': n(LIMITS.ratio[0], LIMITS.ratio[1], 0.01, 'Dv / Du'),

  'growth.scale': n(1, 5, 0.05, 'pattern scale (px)', true),
  'growth.speed': n(0, 40, 0.5, 'speed'),
  'growth.variation': n(0, 1, 0.01, 'variation across canvas'),
  'growth.patch': n(40, 600, 1, 'region size'),
  'growth.drift': n(0, 4, 0.01, 'drift in time'),
  'growth.clearings': n(0, 1, 0.01, 'clearings'),
  'growth.scaleVariation': n(0, 1, 0.01, 'scale variation'),
  'growth.homeostasis': bool('keep alive'),

  'flow.anisotropy': n(LIMITS.anisotropy[0], LIMITS.anisotropy[1], 0.01, 'anisotropy'),
  'flow.field': choice(FLOWS, 'flow field'),
  'flow.size': n(40, 800, 1, 'flow size'),
  'flow.turn': n(0, 4, 0.01, 'flow turning'),

  'seeding.mode': choice(SEEDINGS, 'start from'),
  'seeding.count': n(1, 200, 1, 'seeds'),
  'seeding.brush': choice(BRUSHES, 'drag to'),
  'seeding.brushSize': n(4, 120, 1, 'brush size (px)'),

  'light.azimuth': n(0, 360, 1, 'light from (°)'),
  'light.elevation': n(5, 85, 1, 'light height (°)'),
  'light.relief': n(0, 4, 0.01, 'relief'),
  'light.specular': n(0, 2, 0.01, 'specular'),
  'light.fill': n(0, 1, 0.01, 'fill light'),

  'material.palette': choice(PALETTE_IDS, 'palette'),
  'material.finish': choice(FINISHES, 'finish'),
  'material.colorBy': choice(COLOR_BY, 'colour by'),
  'material.edges': n(0, 2, 0.01, 'contour edges'),
  'material.edgeLevel': n(0.1, 0.9, 0.01, 'contour level'),
  'material.depth': n(0, 1, 0.01, 'translucent depth'),

  'post.exposure': n(0.1, 4, 0.01, 'exposure'),
  'post.bloomIntensity': n(0, 3, 0.01, 'glow'),
  'post.bloomRadius': n(0, 1, 0.01, 'glow radius'),
  'post.saturation': n(0, 2, 0.01, 'saturation'),
  'post.vignette': n(0, 1, 0.01, 'vignette'),
  'post.grain': n(0, 0.2, 0.001, 'grain'),
};

/** The default look. Overwritten by the first preset's patch (which is empty). */
export const DEFAULT_SETTINGS: MorphSettings = {
  seed: 7,
  reaction: { feed: 0.036, kill: 0.0632, diffusion: 1, ratio: 0.5 },
  growth: { scale: 3.2, speed: 14, variation: 0.85, patch: 300, drift: 1, clearings: 0.35, scaleVariation: 0.3, homeostasis: true },
  flow: { anisotropy: 0.25, field: 'curl', size: 260, turn: 0.6 },
  seeding: { mode: 'seeds', count: 9, brush: 'seed', brushSize: 22 },
  light: { azimuth: 125, elevation: 26, relief: 2, specular: 0.8, fill: 0.12 },
  material: { palette: 'nacre', finish: 'satin', colorBy: 'age', edges: 0.7, edgeLevel: 0.3, depth: 0.55 },
  post: { exposure: 1.1, bloomIntensity: 0.6, bloomRadius: 0.55, saturation: 1, vignette: 0.45, grain: 0.02 },
};

export type { DeepPartial };

export function cloneSettings(s: MorphSettings): MorphSettings {
  return clone(s);
}

export function mergeSettings(base: MorphSettings, patch: DeepPartial<MorphSettings>): MorphSettings {
  return merge(base, patch);
}

/** Problems with a settings object, or an empty list when it is valid. */
export function validateSettings(s: MorphSettings): string[] {
  const errors = validateAgainst(SCHEMA, s);
  for (const [name, v] of [['seed', s.seed], ['seeding.count', s.seeding?.count]] as const) {
    if (!Number.isInteger(v)) errors.push(`${name}: not a whole number`);
  }
  return errors;
}
