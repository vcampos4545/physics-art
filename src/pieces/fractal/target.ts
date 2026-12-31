// Choosing where the reference-engine dive goes next. Runs in the worker
// (worker.ts) and, synchronously, in the tests.
//
// A coarse grid of probe points across the view is iterated with the
// perturbation engine. Each exterior point gets a score: how much boundary
// there is around it (distance estimates under a grid spacing), how varied
// its neighbourhood is (escape times, a mix of inside and outside), and how
// close it is to where the dive is already heading, so the path stays
// gentle. The best point is then walked onto the boundary itself: steps of
// one distance estimate against the potential's gradient, bisecting back
// when a step lands inside the set. A new high-precision reference orbit is
// computed there, and the view steers toward it.

import { mulberry32 } from '../../lib/random';
import { type BigPoint, type BigPointJson, offsetPoint, pointFromJson, pointToJson } from './bigfixed';
import { type PerturbResult, perturbPixel } from './perturb';
import { type ReferenceFractal, type ReferenceOrbit, bitsFor, referenceOrbit } from './reference';

/** The view, relative to its reference point. */
export interface ViewState {
  /** Centre minus reference, in units of 2^logScale (parameter plane). */
  ox: number;
  oy: number;
  /** log2 of the view's half-height. */
  logScale: number;
  /** Radians; screen = rotate(rotation) applied to view coordinates. */
  rotation: number;
  /** Width / height. */
  aspect: number;
}

export interface TargetJob {
  id: number;
  fractal: ReferenceFractal;
  /** The reference the view is drawn against. */
  ref: BigPointJson;
  refLength: number;
  view: ViewState;
  /** A pointer click, in view units (half-height 1, y up), or null for an automatic choice. */
  click: [number, number] | null;
  /** Where the current target is on screen (view units). */
  prefer: [number, number];
  /** How far, in view units, the dive may wander from `prefer` in one choice. */
  wander: number;
  seed: number;
  /** Iteration limit for probing. */
  probeIter: number;
  /** Escape times above this count as too slow to dive toward. */
  slowLimit: number;
  /** Backing out of a region that got too slow: look across the whole view for the fastest structure. */
  escape?: boolean;
  /** Size the new reference's precision for a view this deep. */
  bitsLogScale: number;
  /** Length of the new reference orbit. */
  newRefLength: number;
  probe: { width: number; height: number };
}

export interface ProbeStats {
  p10: number;
  p50: number;
  p90: number;
  p95: number;
  p99: number;
  /** Share of probe points that did not escape within probeIter. */
  interior: number;
}

export interface TargetResult {
  id: number;
  target: BigPointJson;
  /** The target in the probed view (view units). */
  screen: [number, number];
  /** log2 of the target's distance to the set in view units (very negative: on the boundary). */
  boundary: number;
  orbit: Float64Array;
  length: number;
  escaped: boolean;
  stats: ProbeStats;
  ms: number;
}

/** Map a view point to the parameter offset from the reference, in units of 2^logScale. */
export function viewToOffset(view: ViewState, px: number, py: number): [number, number] {
  const c = Math.cos(view.rotation), s = Math.sin(view.rotation);
  return [c * px - s * py + view.ox, s * px + c * py + view.oy];
}

/** Inverse rotation of a parameter-plane direction into view coordinates. */
function toViewDir(view: ViewState, gx: number, gy: number): [number, number] {
  const c = Math.cos(view.rotation), s = Math.sin(view.rotation);
  return [c * gx + s * gy, -s * gx + c * gy];
}

export function probeAt(f: ReferenceFractal, ref: ReferenceOrbit, view: ViewState, px: number, py: number, maxIter: number): PerturbResult {
  const [dx, dy] = viewToOffset(view, px, py);
  return perturbPixel(f, ref, dx, dy, view.logScale, maxIter);
}

interface Probe {
  px: number;
  py: number;
  r: PerturbResult;
}

export function percentile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
}

/** Probe a grid over the view. */
export function probeView(f: ReferenceFractal, ref: ReferenceOrbit, view: ViewState, width: number, height: number, maxIter: number) {
  const grid: Probe[] = [];
  const ex = view.aspect * 0.96, ey = 0.96;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const px = ((i + 0.5) / width * 2 - 1) * ex;
      const py = ((j + 0.5) / height * 2 - 1) * ey;
      grid.push({ px, py, r: probeAt(f, ref, view, px, py, maxIter) });
    }
  }
  const nus = grid.filter((g) => g.r.escaped).map((g) => g.r.nu).sort((a, b) => a - b);
  const stats: ProbeStats = {
    p10: percentile(nus, 0.1),
    p50: percentile(nus, 0.5),
    p90: percentile(nus, 0.9),
    p95: percentile(nus, 0.95),
    p99: percentile(nus, 0.99),
    interior: 1 - nus.length / grid.length,
  };
  return { grid, stats, spacing: (2 * ey) / height };
}

/**
 * Walk a point onto the boundary: from an exterior point, step against the
 * gradient of the potential by a multiple of the distance estimate; when a
 * step lands inside the set, bisect back toward the last exterior point.
 * The distance estimate is a lower bound that can be far too small (near
 * parabolic points, as on the Tricorn's arcs), so the multiple grows while
 * steps stay outside and shrinks when they overshoot.
 */
export function walkToBoundary(
  f: ReferenceFractal, ref: ReferenceOrbit, view: ViewState, start: [number, number], maxIter: number, tolerance = 1e-5,
): { point: [number, number]; boundary: number; nu: number } {
  let out: [number, number] = start;
  let res = probeAt(f, ref, view, start[0], start[1], maxIter);
  if (!res.escaped) return { point: start, boundary: -Infinity, nu: maxIter };
  let inside: [number, number] | null = null;
  let gain = 0.9;
  for (let it = 0; it < 80; it++) {
    const de = 2 ** (res.logDe - view.logScale);
    if (de < tolerance) break;
    let next: [number, number];
    if (inside) next = [(out[0] + inside[0]) / 2, (out[1] + inside[1]) / 2];
    else {
      const [gx, gy] = toViewDir(view, res.grad[0], res.grad[1]);
      // never step further than a quarter of the view at once
      const step = Math.min(de * gain, 0.25);
      next = [out[0] - gx * step, out[1] - gy * step];
    }
    const r = probeAt(f, ref, view, next[0], next[1], maxIter);
    if (r.escaped) {
      // only accept steps that get closer to the set
      if (inside || r.logDe < res.logDe + 0.5) {
        out = next;
        res = r;
        if (!inside) gain = Math.min(gain * 1.6, 256);
      } else gain = Math.max(0.5, gain * 0.5);
    } else if (inside || gain <= 1) inside = next;
    else gain = Math.max(0.9, gain * 0.25);
    if (inside && Math.hypot(out[0] - inside[0], out[1] - inside[1]) < tolerance) break;
  }
  return { point: out, boundary: res.logDe - view.logScale, nu: res.nu };
}

export interface ChooseOptions {
  prefer: [number, number];
  wander: number;
  seed: number;
  aspect: number;
  click: [number, number] | null;
  probeIter: number;
  medianNu: number;
  lowNu: number;
  slowLimit: number;
  escape?: boolean;
}

export interface Candidate {
  point: [number, number];
  score: number;
  nu: number;
}

/** Pick the most interesting exterior probe point (see the file comment). */
export function chooseTarget(grid: Probe[], width: number, height: number, spacing: number, opts: ChooseOptions): [number, number] | null {
  return chooseTargets(grid, width, height, spacing, opts, 1)[0]?.point ?? null;
}

/** The best few exterior probe points, best first, each a few probes apart. */
export function chooseTargets(grid: Probe[], width: number, height: number, spacing: number, opts: ChooseOptions, count: number): Candidate[] {
  const rand = mulberry32(opts.seed);
  const at = (i: number, j: number) => grid[j * width + i];
  const nearBoundary = (p: Probe) => p.r.escaped && p.r.logDe < Math.log2(spacing * 1.5);
  let found: Candidate[] = [];
  const centre = opts.click ?? (opts.escape ? [0, 0] : opts.prefer);
  const radius = opts.click ? 0.08 : opts.escape ? 1.5 : opts.wander;
  for (let pass = 0; pass < 4 && !found.length; pass++) {
    const r = radius * 2 ** (pass * 1.5);
    for (let j = 2; j < height - 2; j++) {
      for (let i = 2; i < width - 2; i++) {
        const p = at(i, j);
        if (!p.r.escaped) continue;
        const d = Math.hypot(p.px - centre[0], p.py - centre[1]);
        if (d > r * 2.5) continue;
        if (Math.abs(p.px) > opts.aspect * 0.8 || Math.abs(p.py) > 0.8) continue;
        let boundary = 0, inside = 0, n = 0, s1 = 0, s2 = 0;
        for (let b = -2; b <= 2; b++) {
          for (let a = -2; a <= 2; a++) {
            const q = at(i + a, j + b);
            if (!q.r.escaped) inside++;
            else {
              n++;
              s1 += q.r.nu;
              s2 += q.r.nu * q.r.nu;
              if (nearBoundary(q)) boundary++;
            }
          }
        }
        if (!n) continue;
        const mean = s1 / n;
        const sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
        const fi = inside / 25;
        const fb = boundary / n;
        // structure: boundary threaded through open space (a neighbourhood that is
        // all boundary at this scale is sand, not shape), varied escape times,
        // and some, not much, of the set itself
        const variety = Math.min(1, sd / (2 + 0.05 * mean));
        const threaded = 4 * fb * (1 - fb);
        const mix = 4 * fi * (1 - fi);
        let score = (0.15 + threaded + 0.5 * mix) * (0.3 + variety);
        if (fi > 0.6) score *= 0.3;
        // prefer the faster-escaping structure in view: slow escapes are costly,
        // and escape times that climb steeply with depth (near parabolic points,
        // common on the Tricorn) would soon outrun any iteration budget
        const slower = Math.max(0, p.r.nu - opts.lowNu) / (opts.lowNu + (opts.escape ? 30 : 150));
        score /= opts.escape ? 1 + slower * slower * 4 : 1 + slower;
        if (p.r.nu > 3 * opts.medianNu + 60) score *= 0.3;
        if (p.r.nu > opts.slowLimit) score *= 0.05;
        score *= Math.exp(-((d / r) ** 2));
        score *= 0.85 + 0.3 * rand();
        if (score > 0) found.push({ point: [p.px, p.py], score, nu: p.r.nu });
      }
    }
  }
  if (found.length) {
    found.sort((a, b) => b.score - a.score);
    const picked: Candidate[] = [];
    for (const c of found) {
      if (picked.every((q) => Math.hypot(q.point[0] - c.point[0], q.point[1] - c.point[1]) > 3 * spacing)) picked.push(c);
      if (picked.length >= count) break;
    }
    return picked;
  }
  // nothing exterior near: the closest point to the set anywhere
  let best: Probe | null = null;
  for (const p of grid) if (p.r.escaped && (!best || p.r.logDe < best.r.logDe)) best = p;
  return best ? [{ point: [best.px, best.py], score: 0, nu: best.r.nu }] : [];
}

/** The worker's whole job: probe, choose, walk onto the boundary, compute the new reference there. */
export function runTargetJob(job: TargetJob, ref: ReferenceOrbit): TargetResult {
  const t0 = performance.now();
  const { width, height } = job.probe;
  const { grid, stats, spacing } = probeView(job.fractal, ref, job.view, width, height, job.probeIter);
  const opts: ChooseOptions = {
    prefer: job.prefer, wander: job.wander, seed: job.seed, aspect: job.view.aspect, click: job.click,
    probeIter: job.probeIter, medianNu: stats.p50, lowNu: stats.p10, slowLimit: job.slowLimit, escape: job.escape,
  };
  // Walk the best few candidates onto the boundary and keep the best of
  // them, passing over any whose escape time explodes on the way in (near a
  // parabolic point it grows as one over the square root of the distance, and
  // a dive there would soon need more iterations than any budget allows).
  // The dive backs out when that still happens (dive.ts).
  const candidates = chooseTargets(grid, width, height, spacing, opts, job.click ? 1 : 4);
  if (!candidates.length) candidates.push({ point: job.click ?? job.prefer, score: 0, nu: 0 });
  let walked = walkToBoundary(job.fractal, ref, job.view, candidates[0].point, job.probeIter);
  let bestScore = -Infinity;
  for (const c of candidates) {
    const w = c === candidates[0] ? walked : walkToBoundary(job.fractal, ref, job.view, c.point, job.probeIter);
    let score = c.score;
    if (w.boundary > Math.log2(1e-4)) score *= 0.1;
    if (w.nu > 8 * c.nu + 300) score *= 0.05;
    if (score > bestScore) {
      bestScore = score;
      walked = w;
    }
  }
  const base = pointFromJson(job.ref);
  const [dx, dy] = viewToOffset(job.view, walked.point[0], walked.point[1]);
  const target: BigPoint = offsetPoint(base, dx, dy, job.view.logScale, bitsFor(job.bitsLogScale));
  const next = referenceOrbit(job.fractal, target, job.newRefLength);
  return {
    id: job.id,
    target: pointToJson(target),
    screen: walked.point,
    boundary: walked.boundary,
    orbit: next.orbit,
    length: next.length,
    escaped: next.escaped,
    stats,
    ms: performance.now() - t0,
  };
}
