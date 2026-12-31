import { describe, expect, test } from 'vitest';
import { type BigPoint, fromNumber, offsetPoint, pointAt, pointFromNumbers, toNumber, toScaled } from '../../src/pieces/fractal/bigfixed';
import { perturbPixel } from '../../src/pieces/fractal/perturb';
import { type ReferenceFractal, directIterate, referenceOrbit, stepFixed } from '../../src/pieces/fractal/reference';

/**
 * A point at the edge of the set: bisect, at fixed point, between a point
 * that stays bounded for maxIter iterations and one that escapes. Returns the
 * bounded end, so its orbit is long.
 */
export function boundaryPoint(
  f: ReferenceFractal, inside: [number, number], outside: [number, number], bits: number, steps: number, maxIter: number,
): BigPoint {
  let a = pointFromNumbers(inside[0], inside[1], bits);
  let b = pointFromNumbers(outside[0], outside[1], bits);
  expect(directIterate(f, a, maxIter).escaped, 'inside point').toBe(false);
  expect(directIterate(f, b, maxIter).escaped, 'outside point').toBe(true);
  for (let i = 0; i < steps; i++) {
    const mid: BigPoint = { x: (a.x + b.x) >> 1n, y: (a.y + b.y) >> 1n, bits };
    if (directIterate(f, mid, maxIter).escaped) b = mid;
    else a = mid;
  }
  return a;
}

// Lines across the boundary where it is expanding (no parabolic slow-down), so
// the edge of "escapes within N" lies within 1e-30 of the true boundary and
// pixels at that scale genuinely separate from the reference.
const CASES: Array<[ReferenceFractal, [number, number], [number, number]]> = [
  ['mandelbrot', [0, 0.5], [0, 1.5]],
  ['burning-ship', [-1.9, 0], [-1.9, -0.3]],
  ['tricorn', [0, 0], [0.4, 0.9]],
  ['multibrot', [0, 0], [-0.3, 0.9]],
];

/** Pixel offsets around c0 at the given scale, as (dx, dy) * 2^exp with |d| <= 1. */
function offsets(count: number, seed: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const r = 0.2 + 0.8 * (((i * 0.618034 + seed * 0.1) % 1) + 1) % 1;
    out.push([r * Math.cos(i * 2.39996 + seed), r * Math.sin(i * 2.39996 + seed)]);
  }
  return out;
}

describe('reference orbit and direct iteration', () => {
  test('known Mandelbrot points: inside or outside, and their escape counts', () => {
    const at = (x: number, y: number, n = 1000) => directIterate('mandelbrot', pointFromNumbers(x, y, 64), n);
    for (const [x, y] of [[0, 0], [-1, 0], [-0.12, 0.75], [0.25, 0], [-2, 0], [-0.75, 0], [-1.3, 0.05]]) {
      expect(at(x, y).escaped, `${x},${y}`).toBe(false);
    }
    // c = 1: 0, 1, 2, 5, 26, 677 (> 256 first at index 5)
    expect(at(1, 0)).toMatchObject({ escaped: true, iter: 5 });
    // c = 2: 0, 2, 6, 38, 1446 (> 256 at index 4)
    expect(at(2, 0)).toMatchObject({ escaped: true, iter: 4 });
    // c = 0.26 lies just right of the cusp: a slow escape through the parabolic gate
    const slow = at(0.26, 0, 10000);
    expect(slow.escaped).toBe(true);
    expect(slow.iter).toBeGreaterThan(25);
    expect(slow.iter).toBeLessThan(80);
    expect(at(-2.01, 0).escaped).toBe(true);
  });

  test('the reference orbit is the same orbit as direct iteration, stored as doubles', () => {
    const c = pointFromNumbers(-0.7454294, 0.1130089, 128);
    const ref = referenceOrbit('mandelbrot', c, 500);
    let x = 0, y = 0;
    for (let n = 0; n < 40; n++) {
      expect(ref.orbit[n * 2]).toBeCloseTo(x, 12);
      expect(ref.orbit[n * 2 + 1]).toBeCloseTo(y, 12);
      [x, y] = [x * x - y * y - 0.7454294, 2 * x * y + 0.1130089];
    }
  });

  test('perturbation agrees with plain double iteration at shallow depth', () => {
    for (const [f] of CASES) {
      const c = pointFromNumbers(-0.5, 0.4, 80);
      const ref = referenceOrbit(f, c, 3000);
      for (const [dx, dy] of offsets(30, 3)) {
        const a = perturbPixel(f, ref, dx * 0.3, dy * 0.3, 0, 3000);
        const b = directIterate(f, offsetPoint(c, dx * 0.3, dy * 0.3, 0), 3000);
        expect(a.escaped, f).toBe(b.escaped);
        if (b.escaped && b.iter < 200) expect(a.iter, f).toBe(b.iter);
      }
    }
  });
});

describe('perturbation against direct high-precision iteration at deep zoom', () => {
  // The deep phase is where precision matters: while a pixel follows the
  // reference, its delta is about the pixel size. Check every delta of that
  // phase against the exact difference of two fixed-point orbits.
  test.each(CASES.flatMap(([f, i, o]) => [30, 60, 120].map((depth) => [f, depth, i, o] as const)))(
    '%s at 1e%i: deltas match the exact difference of high-precision orbits',
    (f, depth, inside, outside) => {
      const depthBits = Math.ceil(depth * Math.log2(10));
      const bits = depthBits + 160;
      const c0 = boundaryPoint(f, inside, outside, bits, depthBits + 30, 3000);
      const ref = referenceOrbit(f, c0, 3000);
      const b = BigInt(bits);
      let checked = 0;
      let worst = 0;
      for (const [ux, uy] of offsets(6, depth)) {
        // pixel c = c0 + u * 2^-depthBits
        const p = offsetPoint(c0, ux, uy, -depthBits);
        let px = 0n, py = 0n, rx = 0n, ry = 0n;
        const deltas: Array<[number, number, number]> = [];
        perturbPixel(f, ref, ux, uy, -depthBits, 3000, (n, m, wx, wy, e) => {
          if (n !== m || e > -24 || n > 2500) return; // deep phase only
          deltas[n] = [wx, wy, e];
        });
        for (let n = 0; n < deltas.length; n++) {
          if (n > 0) {
            [px, py] = stepFixed(f, px, py, p.x, p.y, b);
            [rx, ry] = stepFixed(f, rx, ry, c0.x, c0.y, b);
          }
          const d = deltas[n];
          if (!d) continue;
          const tx = toScaled(px - rx, bits), ty = toScaled(py - ry, bits);
          // compare in units of 2^e
          const ex = tx.mant * 2 ** (tx.exp - d[2]), ey = ty.mant * 2 ** (ty.exp - d[2]);
          const err = Math.hypot(d[0] - ex, d[1] - ey) / Math.hypot(ex, ey);
          worst = Math.max(worst, err);
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(20);
      expect(worst).toBeLessThan(1e-9);
    },
  );

  test.each(CASES)('%s at 1e30: escape counts match direct high-precision iteration', (f, inside, outside) => {
    // Once a pixel's orbit has separated from the reference to macroscopic
    // size, the rest of it is ordinary double-precision iteration, which near
    // a chaotic boundary forgets its last digits at about one bit per
    // iteration (as plain iteration at a shallow zoom would). So compare every
    // pixel that escapes within 30 iterations of separating; those are exact.
    // The reference sits at the edge of "escapes within 20000 iterations",
    // which on these lines is far closer to the true boundary than 1e-30.
    const depthBits = 100;
    const c0 = boundaryPoint(f, inside, outside, 300, 130, 20000);
    const ref = referenceOrbit(f, c0, 30000);
    let compared = 0, separatedCount = 0;
    for (const [ux, uy] of offsets(60, 11)) {
      let separated = -1;
      const g = perturbPixel(f, ref, ux, uy, -depthBits, 30000, (n, _m, wx, wy, e) => {
        if (separated < 0 && e + Math.log2(Math.hypot(wx, wy)) > -12) separated = n;
      });
      if (!g.escaped || (separated >= 0 && g.iter - separated > 30)) continue;
      if (separated >= 0) separatedCount++;
      const t = directIterate(f, offsetPoint(c0, ux, uy, -depthBits), 30000);
      expect(t.escaped).toBe(true);
      const nu = t.iter + 1 - Math.log(Math.log(Math.hypot(...t.z))) / Math.log(f === 'multibrot' ? 3 : 2);
      expect(Math.abs(g.nu - nu), `${f} ${t.iter} ${g.iter}`).toBeLessThan(1e-4);
      compared++;
    }
    expect(compared).toBeGreaterThan(15);
    expect(separatedCount).toBeGreaterThan(15);
  });
});

describe('fixed point helpers', () => {
  test('round trips and offsets', () => {
    const v = fromNumber(-1.2345678901234567, 300);
    expect(toNumber(v, 300)).toBe(-1.2345678901234567);
    const p = pointFromNumbers(0.5, -0.25, 200);
    const q = offsetPoint(p, 3, -1, -150);
    const s = toScaled(q.x - p.x, 200);
    expect(s.mant * 2 ** (s.exp + 150)).toBeCloseTo(3, 12);
    expect(toNumber(pointAt(q, 400).y, 400)).toBeCloseTo(-0.25, 12);
  });
});
