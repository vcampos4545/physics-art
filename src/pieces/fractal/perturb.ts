// The reference engine on the CPU: perturbation of one pixel against a
// high-precision reference orbit. It mirrors the GPU shader step for step
// (shaders.ts, REFERENCE_FS), and is what the dive uses to probe the view for
// targets and what the tests check against direct high-precision iteration.
//
// A pixel at parameter c = C + dc follows z_n = Z_m + delta, where Z is the
// reference orbit of C. Only delta is iterated:
//   Mandelbrot:  delta' = 2 Z delta + delta^2 + dc
// delta is tiny (about the pixel size, 1e-50 deep in a dive), far below the
// range of a GPU float, so it is stored as a mantissa w with |w| ~ 1 and a
// separate exponent e: delta = w * 2^e. The step is written for w:
//   w' = 2 Z w + w^2 2^e + d 2^(E - e)        (dc = d * 2^E)
// where terms that underflow are negligible by construction.
//
// Rebasing (Zhuoran, 2021): when |z| < |delta| the pixel has left the
// reference behind, so delta := z and the reference restarts from Z_0 = 0.
// The same happens at the end of the reference. One reference then serves the
// whole view, wherever it sits and even if it escapes early.

import { BAILOUT2 } from './formulas';
import type { ReferenceFractal, ReferenceOrbit } from './reference';

export interface PerturbResult {
  escaped: boolean;
  /** Index of the first point past the bailout (maxIter when not escaped). */
  iter: number;
  /** Smooth (continuous) iteration count. */
  nu: number;
  z: [number, number];
  /** log2 of the distance estimate to the set, in parameter-plane units. */
  logDe: number;
  /** Unit vector in the parameter plane along which the potential grows: away from the set. */
  grad: [number, number];
  rebases: number;
}

const CODE: Record<ReferenceFractal, number> = { mandelbrot: 0, 'burning-ship': 1, tricorn: 2, multibrot: 3 };

/** |c + d| - |c|, exact even when d is tiny (Burning Ship perturbation). */
function diffabs(c: number, d: number): number {
  if (c >= 0) return c + d >= 0 ? d : -(2 * c + d);
  return c + d > 0 ? 2 * c + d : -d;
}

/**
 * Iterate the pixel c = C + (dx, dy) * 2^dExp, where C is the reference's
 * parameter, for at most maxIter iterations.
 */
export function perturbPixel(
  f: ReferenceFractal,
  ref: ReferenceOrbit,
  dx: number,
  dy: number,
  dExp: number,
  maxIter: number,
  trace?: (n: number, m: number, wx: number, wy: number, e: number) => void,
): PerturbResult {
  const code = CODE[f];
  const orbit = ref.orbit;
  const last = ref.length - 1;
  // dc = d * 2^E with |d| ~ 1
  let E = dExp;
  let ddx = dx, ddy = dy;
  {
    const mx = Math.max(Math.abs(ddx), Math.abs(ddy));
    if (mx > 0) {
      const k = Math.floor(Math.log2(mx));
      ddx *= 2 ** -k;
      ddy *= 2 ** -k;
      E += k;
    }
  }
  // delta_1 = dc, and z_1 = Z_1 + delta_1
  let wx = ddx, wy = ddy, e = E;
  let m = 1;
  // Jacobian dz/dc = J * 2^fe, J = I at n = 1.
  let j00 = 1, j01 = 0, j10 = 0, j11 = 1, fe = 0;
  let se = 2 ** e, sd = 2 ** (E - e), sj = 1;
  let zx = 0, zy = 0;
  let n = 1;
  let rebases = 0;
  let escaped = false;
  // periodicity check (Brent), once the pixel has its own orbit (as the shader does)
  let savedX = 1e10, savedY = 1e10, savedJ = 0, saveAt = 16;
  for (; n < maxIter; n++) {
    if (trace) trace(n, m, wx, wy, e);
    let Zx = orbit[m * 2], Zy = orbit[m * 2 + 1];
    zx = Zx + wx * se;
    zy = Zy + wy * se;
    const r2 = zx * zx + zy * zy;
    if (r2 > BAILOUT2) {
      escaped = true;
      break;
    }
    if (e > -12) {
      // back at the saved point, with the derivative no longer growing
      const px = zx - savedX, py = zy - savedY;
      if (px * px + py * py < 1e-24) {
        const jl = 0.5 * Math.log2(j00 * j00 + j01 * j01 + j10 * j10 + j11 * j11) + fe;
        if (Math.abs(jl - savedJ) < 0.02) break;
      }
      if (n >= saveAt) {
        savedX = zx;
        savedY = zy;
        savedJ = 0.5 * Math.log2(j00 * j00 + j01 * j01 + j10 * j10 + j11 * j11) + fe;
        saveAt *= 2;
      }
    }
    if (r2 < (wx * wx + wy * wy) * se * se || m >= last) {
      // rebase: delta := z against the reference's start Z_0 = 0
      wx = zx;
      wy = zy;
      e = 0;
      m = 0;
      Zx = 0;
      Zy = 0;
      rebases++;
      const mx = Math.max(Math.abs(wx), Math.abs(wy));
      if (mx > 0) {
        const k = Math.floor(Math.log2(mx));
        wx *= 2 ** -k;
        wy *= 2 ** -k;
        e = k;
      }
      se = 2 ** e;
      sd = 2 ** (E - e);
    }
    // Jacobian of the full map at z: J' = Df(z) J + I * 2^-fe
    let a00: number, a01: number, a10: number, a11: number;
    switch (code) {
      case 0: // z^2: [[2x, -2y], [2y, 2x]]
        a00 = 2 * zx; a01 = -2 * zy; a10 = 2 * zy; a11 = 2 * zx;
        break;
      case 1: { // burning ship: y' = 2|x||y|
        const sx = zx < 0 ? -1 : 1, sy = zy < 0 ? -1 : 1;
        a00 = 2 * zx; a01 = -2 * zy; a10 = 2 * sx * Math.abs(zy); a11 = 2 * Math.abs(zx) * sy;
        break;
      }
      case 2: // tricorn: conj(z)^2
        a00 = 2 * zx; a01 = -2 * zy; a10 = -2 * zy; a11 = -2 * zx;
        break;
      default: { // z^3: 3 z^2
        const re = 3 * (zx * zx - zy * zy), im = 6 * zx * zy;
        a00 = re; a01 = -im; a10 = im; a11 = re;
      }
    }
    const n00 = a00 * j00 + a01 * j10 + sj, n01 = a00 * j01 + a01 * j11;
    const n10 = a10 * j00 + a11 * j10, n11 = a10 * j01 + a11 * j11 + sj;
    j00 = n00; j01 = n01; j10 = n10; j11 = n11;
    // perturbation step on the mantissa
    let nx: number, ny: number;
    switch (code) {
      case 0:
        nx = 2 * (Zx * wx - Zy * wy) + (wx * wx - wy * wy) * se + ddx * sd;
        ny = 2 * (Zx * wy + Zy * wx) + 2 * wx * wy * se + ddy * sd;
        break;
      case 1: {
        nx = 2 * (Zx * wx - Zy * wy) + (wx * wx - wy * wy) * se + ddx * sd;
        // y' = 2|xy| + cy: delta y' = 2 diffabs(XY, xy - XY) + dcy, in units of 2^e
        const C = Zx * Zy;
        const ds = Zx * wy + Zy * wx + wx * wy * se;
        const D = ds * se;
        let r: number;
        if (se > 1e-300 && Math.sign(C + D) !== Math.sign(C) && C !== 0) r = diffabs(C, D) / se;
        else r = C >= 0 ? (C + D >= 0 ? ds : -ds) : (C + D > 0 ? ds : -ds);
        ny = 2 * r + ddy * sd;
        break;
      }
      case 2:
        nx = 2 * (Zx * wx - Zy * wy) + (wx * wx - wy * wy) * se + ddx * sd;
        ny = -2 * (Zx * wy + Zy * wx + wx * wy * se) + ddy * sd;
        break;
      default: {
        // 3 Z^2 w + 3 Z w^2 2^e + w^3 2^2e + d 2^(E-e)
        const z2x = Zx * Zx - Zy * Zy, z2y = 2 * Zx * Zy;
        const w2x = wx * wx - wy * wy, w2y = 2 * wx * wy;
        const w3x = w2x * wx - w2y * wy, w3y = w2x * wy + w2y * wx;
        nx = 3 * (z2x * wx - z2y * wy) + 3 * (Zx * w2x - Zy * w2y) * se + w3x * se * se + ddx * sd;
        ny = 3 * (z2x * wy + z2y * wx) + 3 * (Zx * w2y + Zy * w2x) * se + w3y * se * se + ddy * sd;
      }
    }
    wx = nx;
    wy = ny;
    m++;
    // keep the mantissas near 1
    const mw = Math.max(Math.abs(wx), Math.abs(wy));
    if (mw > 1024 || (mw < 1 / 1024 && mw > 0)) {
      const k = Math.floor(Math.log2(mw));
      wx *= 2 ** -k;
      wy *= 2 ** -k;
      e += k;
      se = 2 ** e;
      sd = 2 ** (E - e);
    }
    const mj = Math.max(Math.abs(j00), Math.abs(j01), Math.abs(j10), Math.abs(j11));
    if (mj > 1024) {
      const k = Math.floor(Math.log2(mj));
      const s = 2 ** -k;
      j00 *= s; j01 *= s; j10 *= s; j11 *= s;
      fe += k;
      sj = 2 ** -fe;
    }
  }
  const power = code === 3 ? 3 : 2;
  const r = Math.hypot(zx, zy);
  const nu = escaped ? n + 1 - Math.log(Math.log(r)) / Math.log(power) : n;
  const jn = Math.sqrt((j00 * j00 + j01 * j01 + j10 * j10 + j11 * j11) / 2);
  const logDe = escaped && jn > 0 ? Math.log2(r * Math.log(r)) - Math.log2(jn) - fe : -Infinity;
  // grad log|z| = J^T z / |z|^2
  let gx = j00 * zx + j10 * zy, gy = j01 * zx + j11 * zy;
  const gl = Math.hypot(gx, gy) || 1;
  gx /= gl;
  gy /= gl;
  return { escaped, iter: n, nu, z: [zx, zy], logDe, grad: [gx, gy], rebases };
}
