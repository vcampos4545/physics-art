// The cycle engine: an exact, endless dive into a dynamical-plane fractal.
//
// A Julia set (or the boundary of the basins of Newton's method) is exactly
// invariant under its map f, so near a repelling periodic point p of period k
// it is self-similar: f^k maps a small disc around p onto a disc |lambda|
// times larger, lambda = (f^k)'(p). The dive heads into p, and every pixel is
// drawn relative to p's cycle:
//
//   z_0 = p_0 + delta, with delta = pixel offset (a mantissa and an exponent)
//
// 1. Skip: while delta is tiny, k steps multiply it by lambda (to within
//    |delta|), so J0 whole cycles are taken at once: delta *= lambda^J0.
//    The CPU folds lambda^J0 into the view transform, so the GPU never sees
//    the depth at all.
// 2. Perturb: delta' = f(p_m + delta) - f(p_m), exactly, against the stored
//    cycle (doubles from Newton's method, which only need float accuracy:
//    they enter as coefficients), until delta is macroscopic.
// 3. Plain: z = p_m + delta, then ordinary iteration until it escapes or
//    converges, like a shallow render.
//
// There is no high precision anywhere, so there is no floor: the depth is a
// number of skipped cycles. And because the view is defined relative to p,
// the parameter (Julia's c, Newton's a) can drift while the dive goes on: p
// moves with it, and the view follows.

import { mulberry32 } from '../../lib/random';

export type CycleKind = 'julia' | 'newton';

export interface CycleSystem {
  kind: CycleKind;
  /** Julia: c. Newton: a, for p(z) = (z - 1)(z^2 + z + a) = z^3 + (a - 1) z - a. */
  re: number;
  im: number;
}

export interface Cycle {
  /** p_0 .. p_(k-1), interleaved x, y. */
  points: Float64Array;
  period: number;
  /** Multiplier (f^k)'(p) as a complex number. */
  lambda: [number, number];
}

type C = [number, number];

const cmul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cdiv = (a: C, b: C): C => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const cabs = (a: C) => Math.hypot(a[0], a[1]);

/** f(z) and f'(z). */
export function mapAndDerivative(sys: CycleSystem, z: C): [C, C] {
  if (sys.kind === 'julia') return [[z[0] * z[0] - z[1] * z[1] + sys.re, 2 * z[0] * z[1] + sys.im], [2 * z[0], 2 * z[1]]];
  // Newton: N(z) = z - p/p', N'(z) = p p'' / p'^2
  const A: C = [sys.re - 1, sys.im];
  const z2 = cmul(z, z);
  const p: C = [z2[0] * z[0] - z2[1] * z[1] + A[0] * z[0] - A[1] * z[1] - sys.re, z2[0] * z[1] + z2[1] * z[0] + A[0] * z[1] + A[1] * z[0] - sys.im];
  const dp: C = [3 * z2[0] + A[0], 3 * z2[1] + A[1]];
  const ratio = cdiv(p, dp);
  const n: C = [z[0] - ratio[0], z[1] - ratio[1]];
  const d = cdiv(cmul(p, [6 * z[0], 6 * z[1]]), cmul(dp, dp));
  return [n, d];
}

/** Roots of Newton's polynomial: 1 and the roots of z^2 + z + a. */
export function newtonRoots(sys: CycleSystem): C[] {
  // (-1 +- sqrt(1 - 4a)) / 2
  const dx = 1 - 4 * sys.re, dy = -4 * sys.im;
  const r = Math.hypot(dx, dy);
  const sx = Math.sqrt((r + dx) / 2), sy = Math.sign(dy || 1) * Math.sqrt(Math.max(0, (r - dx) / 2));
  return [[1, 0], [(-1 + sx) / 2, sy / 2], [(-1 - sx) / 2, -sy / 2]];
}

/** The orbit of z for k steps and the derivative of f^k there. */
function orbitDerivative(sys: CycleSystem, z: C, k: number): { end: C; deriv: C; points: C[] } {
  let w = z;
  let d: C = [1, 0];
  const points: C[] = [];
  for (let i = 0; i < k; i++) {
    points.push(w);
    const [nw, dw] = mapAndDerivative(sys, w);
    d = cmul(d, dw);
    w = nw;
  }
  return { end: w, deriv: d, points };
}

/** Newton's method on f^k(z) - z from a guess. Null when it does not converge to a cycle of exact period k. */
export function findCycle(sys: CycleSystem, guess: C, k: number, iterations = 60): Cycle | null {
  let z = guess;
  for (let i = 0; i < iterations; i++) {
    const { end, deriv } = orbitDerivative(sys, z, k);
    const g: C = [end[0] - z[0], end[1] - z[1]];
    const dg: C = [deriv[0] - 1, deriv[1]];
    if (!Number.isFinite(g[0]) || cabs(dg) < 1e-300) return null;
    const step = cdiv(g, dg);
    // damp very large steps
    const sl = cabs(step);
    const s = sl > 0.5 ? 0.5 / sl : 1;
    z = [z[0] - step[0] * s, z[1] - step[1] * s];
    if (!Number.isFinite(z[0]) || cabs(z) > 1e3) return null;
    if (sl < 1e-15 * Math.max(1, cabs(z))) break;
  }
  const { end, deriv, points } = orbitDerivative(sys, z, k);
  if (cabs([end[0] - z[0], end[1] - z[1]]) > 1e-10) return null;
  // exact period: no earlier return
  for (let d = 1; d < k; d++) {
    if (k % d === 0 && cabs([points[d][0] - z[0], points[d][1] - z[1]]) < 1e-7) return null;
  }
  const out = new Float64Array(k * 2);
  points.forEach((p, i) => out.set(p, i * 2));
  return { points: out, period: k, lambda: deriv };
}

/** Follow a cycle as the parameter moves: Newton's method from where it was. */
export function trackCycle(sys: CycleSystem, prev: Cycle): Cycle | null {
  const next = findCycle(sys, [prev.points[0], prev.points[1]], prev.period, 12);
  if (!next) return null;
  const jump = Math.hypot(next.points[0] - prev.points[0], next.points[1] - prev.points[1]);
  return jump < 0.05 ? next : null;
}

export function multiplierLog2(cycle: Cycle): number {
  return Math.log2(cabs(cycle.lambda));
}

/** A point of the Julia set (or of Newton's basin boundary) near which to look for cycles. */
function randomStart(sys: CycleSystem, rand: () => number): C {
  if (sys.kind === 'julia') {
    // inverse iteration converges onto the Julia set
    let z: C = [rand() * 2 - 1, rand() * 2 - 1];
    for (let i = 0; i < 40; i++) {
      const w: C = [z[0] - sys.re, z[1] - sys.im];
      const r = cabs(w);
      const sx = Math.sqrt((r + w[0]) / 2), sy = Math.sign(w[1] || 1) * Math.sqrt(Math.max(0, (r - w[0]) / 2));
      z = rand() < 0.5 ? [sx, sy] : [-sx, -sy];
    }
    return z;
  }
  return [(rand() * 2 - 1) * 1.4, (rand() * 2 - 1) * 1.4];
}

/**
 * Pick a repelling cycle to dive into: periods up to maxPeriod, with a
 * multiplier large enough that the view repeats at a calm pace (each
 * |lambda| of zoom shows the same picture again, turned by arg lambda).
 */
export function chooseCycle(sys: CycleSystem, seed: number, period: number): Cycle | null {
  const rand = mulberry32(seed * 7919 + 17);
  const found: Cycle[] = [];
  for (let attempt = 0; attempt < 400 && found.length < 24; attempt++) {
    const k = period > 0 ? period : 1 + Math.floor(rand() * 4);
    const c = findCycle(sys, randomStart(sys, rand), k);
    if (!c) continue;
    const L = multiplierLog2(c);
    if (L < 0.6 || L > 6) continue;
    if (found.some((f) => f.period === c.period && Math.hypot(f.points[0] - c.points[0], f.points[1] - c.points[1]) < 1e-6)) continue;
    // keep the dive near the middle of the picture
    if (Math.hypot(c.points[0], c.points[1]) > 1.6) continue;
    found.push(c);
  }
  if (!found.length) return null;
  // prefer turning (complex) multipliers, which make spirals
  const weight = (c: Cycle) => 0.3 + Math.min(1, Math.abs(Math.atan2(c.lambda[1], c.lambda[0])) / 0.6);
  const total = found.reduce((s, c) => s + weight(c), 0);
  let r = rand() * total;
  for (const c of found) {
    r -= weight(c);
    if (r <= 0) return c;
  }
  return found[found.length - 1];
}

// ---- the skip: depth folded into the view transform ------------------------

/** Exponent the delta is brought to by the skip, before exact steps take over. */
export const SKIP_TARGET = -24;
/** Delta size (log2) past which a pixel leaves the cycle and iterates plainly. */
export const PLAIN_AT = -8;

export interface SkipPlan {
  /** Whole cycles skipped. */
  cycles: number;
  /** lambda^cycles = (cos, sin)(angle) * 2^log2. */
  angle: number;
  log2: number;
}

/** How many cycles to skip for a view whose deltas are about 2^logScale. */
export function skipPlan(cycle: Cycle, logScale: number): SkipPlan {
  const L = multiplierLog2(cycle);
  const cycles = Math.max(0, Math.floor((SKIP_TARGET - 1 - logScale) / L));
  const arg = Math.atan2(cycle.lambda[1], cycle.lambda[0]);
  const angle = (cycles * arg) % (2 * Math.PI);
  return { cycles, angle, log2: cycles * L };
}

// ---- one pixel on the CPU (mirrors CYCLE_FS in shaders.ts) -----------------

export interface CyclePixelResult {
  /** Julia: escaped. Newton: converged to a root. */
  done: boolean;
  iter: number;
  nu: number;
  /** Newton: which root (0..2). */
  root: number;
  /** log2 distance estimate, in units of the input delta's scale (2^dExp). */
  logDe: number;
  z: C;
}

/**
 * Iterate the pixel whose delta, after the skip, is (dx, dy) * 2^dExp from
 * p_0, starting at iteration `iterStart` (the skipped cycles times k).
 */
export function cyclePixel(
  sys: CycleSystem,
  cycle: Cycle,
  dx: number,
  dy: number,
  dExp: number,
  iterStart: number,
  maxIter: number,
  trace?: (n: number, m: number, wx: number, wy: number, e: number, plain: boolean) => void,
): CyclePixelResult {
  const k = cycle.period;
  const pts = cycle.points;
  const julia = sys.kind === 'julia';
  const roots = julia ? [] : newtonRoots(sys);
  const A: C = [sys.re - 1, sys.im];
  const B0: C = [-sys.re, -sys.im];
  let wx = dx, wy = dy, e = dExp;
  {
    const mx = Math.max(Math.abs(wx), Math.abs(wy));
    if (mx > 0) {
      const s = Math.floor(Math.log2(mx));
      wx *= 2 ** -s;
      wy *= 2 ** -s;
      e += s;
    }
  }
  // derivative dz/d(delta) = D * 2^fe
  let Dx = 1, Dy = 0, fe = 0;
  let m = 0;
  let n = iterStart;
  const end = iterStart + maxIter;
  let zx = 0, zy = 0;
  let plain = false;
  let done = false;
  let root = -1;
  let rootDist = 0;
  for (; n < end; n++) {
    if (trace) trace(n, m, wx, wy, e, plain);
    if (!plain) {
      const se = 2 ** e;
      const Zx = pts[m * 2], Zy = pts[m * 2 + 1];
      if (e + Math.log2(Math.max(Math.abs(wx), Math.abs(wy))) > PLAIN_AT) {
        plain = true;
        zx = Zx + wx * se;
        zy = Zy + wy * se;
      } else {
        const zfx = Zx + wx * se, zfy = Zy + wy * se;
        let nx: number, ny: number;
        let dfx: number, dfy: number;
        if (julia) {
          // delta' = 2 Z delta + delta^2
          nx = 2 * (Zx * wx - Zy * wy) + (wx * wx - wy * wy) * se;
          ny = 2 * (Zx * wy + Zy * wx) + 2 * wx * wy * se;
          dfx = 2 * zfx;
          dfy = 2 * zfy;
        } else {
          // delta' = delta * g, see newtonFactor
          const g = newtonFactor([Zx, Zy], [wx * se, wy * se], A, B0);
          nx = wx * g[0] - wy * g[1];
          ny = wx * g[1] + wy * g[0];
          [, [dfx, dfy]] = mapAndDerivative(sys, [zfx, zfy]);
        }
        wx = nx;
        wy = ny;
        const ndx = Dx * dfx - Dy * dfy, ndy = Dx * dfy + Dy * dfx;
        Dx = ndx;
        Dy = ndy;
        m = m + 1 === k ? 0 : m + 1;
        const mw = Math.max(Math.abs(wx), Math.abs(wy));
        if (mw > 1024 || (mw < 1 / 1024 && mw > 0)) {
          const s = Math.floor(Math.log2(mw));
          wx *= 2 ** -s;
          wy *= 2 ** -s;
          e += s;
        }
        const md = Math.max(Math.abs(Dx), Math.abs(Dy));
        if (md > 1024) {
          const s = Math.floor(Math.log2(md));
          Dx *= 2 ** -s;
          Dy *= 2 ** -s;
          fe += s;
        }
        continue;
      }
    }
    // plain iteration
    if (julia) {
      if (zx * zx + zy * zy > 65536) {
        done = true;
        break;
      }
    } else {
      for (let r = 0; r < 3; r++) {
        const d = Math.hypot(zx - roots[r][0], zy - roots[r][1]);
        if (d < 1e-4) {
          root = r;
          rootDist = d;
          done = true;
        }
      }
      if (done) break;
    }
    const [[nzx, nzy], [dfx, dfy]] = mapAndDerivative(sys, [zx, zy]);
    const ndx = Dx * dfx - Dy * dfy, ndy = Dx * dfy + Dy * dfx;
    Dx = ndx;
    Dy = ndy;
    zx = nzx;
    zy = nzy;
    const md = Math.max(Math.abs(Dx), Math.abs(Dy));
    if (md > 1024) {
      const s = Math.floor(Math.log2(md));
      Dx *= 2 ** -s;
      Dy *= 2 ** -s;
      fe += s;
    }
  }
  const dl = Math.log2(Math.hypot(Dx, Dy) || 1e-300) + fe;
  let nu = n;
  let logDe = -Infinity;
  if (done && julia) {
    const r = Math.hypot(zx, zy);
    nu = n + 1 - Math.log2(Math.log(r));
    logDe = Math.log2(r * Math.log(r)) - dl - dExp;
  } else if (done) {
    nu = n - Math.log2(Math.log(rootDist) / Math.log(1e-4));
    logDe = Math.log2(rootDist * -Math.log(rootDist)) - dl - dExp;
  }
  return { done, iter: n, nu, root, logDe, z: [zx, zy] };
}

/**
 * Newton's map perturbed: N(Z + d) - N(Z) = d * g, with
 *   g = 1 - [P'^2 - 2 P Q + (P' Q - 3 P) d + P' d^2] / [P' (P' + 2 Q d + 3 d^2)]
 * where P = p(Z), P' = p'(Z), Q = p''(Z) / 2 = 3 Z, for a monic cubic p.
 * Exact for any d; d may underflow to zero, which gives the linear factor N'(Z).
 */
export function newtonFactor(Z: C, d: C, A: C, B0: C): C {
  const z2 = cmul(Z, Z);
  const P: C = [z2[0] * Z[0] - z2[1] * Z[1] + A[0] * Z[0] - A[1] * Z[1] + B0[0], z2[0] * Z[1] + z2[1] * Z[0] + A[0] * Z[1] + A[1] * Z[0] + B0[1]];
  const Pd: C = [3 * z2[0] + A[0], 3 * z2[1] + A[1]];
  const Q: C = [3 * Z[0], 3 * Z[1]];
  const d2 = cmul(d, d);
  const PdQ = cmul(Pd, Q);
  const num: C = [
    Pd[0] * Pd[0] - Pd[1] * Pd[1] - 2 * (P[0] * Q[0] - P[1] * Q[1]),
    2 * Pd[0] * Pd[1] - 2 * (P[0] * Q[1] + P[1] * Q[0]),
  ];
  const lin = cmul([PdQ[0] - 3 * P[0], PdQ[1] - 3 * P[1]], d);
  const quad = cmul(Pd, d2);
  const top: C = [num[0] + lin[0] + quad[0], num[1] + lin[1] + quad[1]];
  const qd = cmul(Q, d);
  const bottom = cmul(Pd, [Pd[0] + 2 * qd[0] + 3 * d2[0], Pd[1] + 2 * qd[1] + 3 * d2[1]]);
  const r = cdiv(top, bottom);
  return [1 - r[0], -r[1]];
}
