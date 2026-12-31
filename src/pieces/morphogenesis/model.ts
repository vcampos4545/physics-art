// The CPU side of the reaction-diffusion model: known Gray-Scott regimes, the
// stable time step, the layout of the first seeds, and the slow controller
// that keeps the tissue from dying out or filling the canvas.

import { mulberry32 } from '../../lib/random';
import type { MorphSettings } from './settings';

/**
 * Well-known Gray-Scott regimes (Pearson 1993, Munafo's xmorphia map) at
 * Du = 1, Dv = 0.5 in grid units, which is the scaling the step shader uses.
 */
export const REGIMES = {
  /** Spots that keep dividing, like cells under a microscope. */
  mitosis: { feed: 0.0367, kill: 0.0649 },
  /** Branching coral that fills space. */
  coral: { feed: 0.0545, kill: 0.062 },
  /** Labyrinths of stripes, like fingerprints. */
  maze: { feed: 0.029, kill: 0.057 },
  /** Short worms that wriggle and split. */
  worms: { feed: 0.078, kill: 0.061 },
  /** Stable round spots. */
  spots: { feed: 0.03, kill: 0.062 },
  /** Holes punched in a sheet. */
  holes: { feed: 0.039, kill: 0.058 },
  /** Turbulent waves that never settle. */
  chaos: { feed: 0.026, kill: 0.051 },
  /** The activator dies out wherever it is seeded. */
  dying: { feed: 0.02, kill: 0.072 },
  /** The activator dies out, but more slowly. */
  starving: { feed: 0.006, kill: 0.045 },
} as const;

/**
 * The saddle-node line k = √F / 2 − F: above it, the only uniform state is the
 * empty one, and patterns live in a thin band just over it.
 */
export function saddleNodeKill(feed: number): number {
  return Math.sqrt(feed) / 2 - feed;
}

/** Slope of the saddle-node line, dk/dF, which the variation follows. */
export function saddleNodeSlope(feed: number): number {
  return 1 / (4 * Math.sqrt(feed)) - 1;
}

/**
 * Largest eigenvalue magnitude of the diffusion operator for a given
 * anisotropy: the isotropic nine-point Laplacian reaches 1.6 at the
 * checkerboard; the directional part, 0.6 times a second difference along the
 * flow, reaches 2.4.
 */
export function laplacianBound(anisotropy: number): number {
  return (1 - anisotropy) * 1.6 + anisotropy * 2.4;
}

/**
 * Largest stable time step for explicit Euler: diffusion times the
 * operator bound stays below 1.7 (the limit is 2), and never above 1.
 */
export function stableStep(diffusion: number, anisotropy: number): number {
  return Math.min(1, 1.7 / (diffusion * laplacianBound(anisotropy)));
}

/** Most substeps run in one frame. */
export const MAX_SUBSTEPS = 64;

/**
 * Split `time` into equal substeps no longer than the stable step. Past
 * MAX_SUBSTEPS the frame covers less time instead: the piece slows down
 * rather than taking an unstable step.
 */
export function substeps(time: number, diffusion: number, anisotropy: number): { count: number; dt: number } {
  if (!(time > 0)) return { count: 0, dt: 0 };
  const max = stableStep(diffusion, anisotropy);
  const count = Math.min(MAX_SUBSTEPS, Math.ceil(time / max - 1e-9));
  return { count, dt: Math.min(max, time / count) };
}

/** Most simulation cells; bigger canvases get bigger cells. */
export const MAX_CELLS = 1_400_000;

/** Grid for a canvas of `cssW` × `cssH` CSS pixels at `scale` pixels per cell. */
export function gridSize(cssW: number, cssH: number, scale: number): [number, number] {
  let w = Math.max(16, Math.round(cssW / scale));
  let h = Math.max(16, Math.round(cssH / scale));
  const shrink = Math.sqrt(MAX_CELLS / (w * h));
  if (shrink < 1) {
    w = Math.round(w * shrink);
    h = Math.round(h * shrink);
  }
  return [w, h];
}

/** Disc of activator, in grid cells: centre, radius. */
export interface SeedDisc {
  x: number;
  y: number;
  r: number;
}

export const MAX_SEEDS = 64;

/** The first seeds of a run, deterministic for the seed and the grid. */
export function seedLayout(s: MorphSettings, w: number, h: number, salt = 0): SeedDisc[] {
  const rand = mulberry32(s.seed * 7919 + 17 + salt * 104729);
  const mode = s.seeding.mode;
  const out: SeedDisc[] = [];
  if (mode === 'seeds' || mode === 'scatter') {
    const scatter = mode === 'scatter';
    const count = Math.min(MAX_SEEDS, scatter ? Math.max(8, s.seeding.count * 3) : s.seeding.count);
    const minGap = scatter ? 0 : 0.6 * Math.sqrt((w * h) / (count * Math.PI));
    for (let i = 0; i < count; i++) {
      let best: SeedDisc | null = null;
      // pick the farthest of a few candidates, so the seeds spread out
      for (let tries = 0; tries < (scatter ? 1 : 12); tries++) {
        const c = { x: (0.08 + 0.84 * rand()) * w, y: (0.08 + 0.84 * rand()) * h, r: scatter ? 2 + 1.5 * rand() : 3.5 + 3 * rand() };
        const gap = Math.min(Infinity, ...out.map((o) => Math.hypot(o.x - c.x, o.y - c.y)));
        if (!best || gap > minGap) best = c;
        if (gap > minGap) break;
      }
      out.push(best!);
    }
  }
  return out;
}

/** Whole-canvas measurements of the state, from the reduction pass. */
export interface FieldStats {
  /** Mean activator concentration. */
  meanV: number;
  /** Variance of the activator: zero for a uniform field, dead or saturated. */
  varV: number;
  /** Share of the canvas covered by tissue (v above 0.12). */
  tissue: number;
  /** Mean rate of change of v, per time unit. */
  activity: number;
}

export interface Homeostasis {
  /** Added to the kill rate everywhere. */
  killOffset: number;
  /** Extra drift of the regions while the pattern has gone still. */
  drift: number;
  /** Simulation time since the last rescue seeding. */
  sinceRescue: number;
  /** Tissue share at the previous measurement. */
  lastTissue: number;
}

export const HOMEOSTASIS = {
  /** Tissue share the controller steers back into. */
  low: 0.08,
  high: 0.82,
  /** Largest kill offset, either way. */
  maxOffset: 0.0045,
  /** Kill offset change per time unit at full error. */
  rate: 4e-7,
  /** Time units for the offset to relax back to zero once in the band. */
  relax: 40000,
  /** Below this mean rate of change the pattern counts as frozen. */
  still: 2e-6,
  /** Most extra drift, as a multiple of the set drift. */
  maxDrift: 4,
  /** Tissue share below which new seeds are planted. */
  rescueBelow: 0.004,
  /** Simulation time between rescues. */
  rescueEvery: 6000,
} as const;

export function initialHomeostasis(): Homeostasis {
  return { killOffset: 0, drift: 0, sinceRescue: 0, lastTissue: 0 };
}

/**
 * Move the controller on by `dt` time units given the latest measurement.
 * Returns true when a few new seeds should be planted.
 */
export function regulate(h: Homeostasis, stats: FieldStats, dt: number): boolean {
  const H = HOMEOSTASIS;
  // tissue that is still spreading on its own (the first seeds) is left alone
  const growing = stats.tissue > h.lastTissue * 1.02 + 1e-4;
  h.lastTissue = stats.tissue;
  if (stats.tissue < H.low) {
    if (!growing) h.killOffset -= H.rate * dt * (H.low - stats.tissue) / H.low;
  }
  else if (stats.tissue > H.high) h.killOffset += H.rate * dt * (stats.tissue - H.high) / (1 - H.high);
  else h.killOffset *= Math.exp(-dt / H.relax);
  h.killOffset = Math.max(-H.maxOffset, Math.min(H.maxOffset, h.killOffset));
  // a frozen pattern is pushed along by faster drift, eased in and out
  const want = stats.activity < H.still && stats.tissue > H.rescueBelow ? H.maxDrift : 0;
  h.drift += (want - h.drift) * (1 - Math.exp(-dt / 8000));
  h.sinceRescue += dt;
  if (stats.tissue < H.rescueBelow && !growing && h.sinceRescue > H.rescueEvery) {
    h.sinceRescue = 0;
    return true;
  }
  return false;
}

/** Time units of noise drift per simulation time unit, at drift 1. */
export const DRIFT_RATE = 2e-5;
/** Turning of the flow per simulation time unit, at turn 1. */
export const TURN_RATE = 1.5e-5;
/** Span of the feed variation at variation 1. */
export const FEED_SPAN = 0.022;
/** Span of the kill variation off the saddle-node slope, at variation 1. */
export const KILL_SPAN = 0.006;

/** Extra kill rate inside a clearing, enough to kill any tissue. */
export const CLEARING_KILL = 0.012;

/** Feed and kill at a point of the variation (n1, n2 in [-1, 1]); mirrors the params shader. */
export function rates(s: MorphSettings, n1: number, n2: number, killOffset = 0): { feed: number; kill: number } {
  const { feed, kill } = s.reaction;
  const v = s.growth.variation;
  const f = Math.min(0.1, Math.max(0.004, feed + v * FEED_SPAN * n1));
  const k = kill + saddleNodeSlope(feed) * (f - feed) + v * KILL_SPAN * n2 + killOffset;
  return { feed: f, kill: k };
}
