import { describe, expect, test } from 'vitest';
import { fromNumber, toNumber } from '../../src/pieces/fractal/bigfixed';
import {
  type Cycle, type CycleSystem, chooseCycle, cyclePixel, findCycle, mapAndDerivative, multiplierLog2, newtonRoots, skipPlan, trackCycle,
} from '../../src/pieces/fractal/cycle';

/** Plain double iteration of a Julia point: escape index (|z|^2 > 65536) or -1. */
function juliaEscape(c: [number, number], z: [number, number], maxIter: number): number {
  let [x, y] = z;
  for (let n = 0; n < maxIter; n++) {
    if (x * x + y * y > 65536) return n;
    [x, y] = [x * x - y * y + c[0], 2 * x * y + c[1]];
  }
  return -1;
}

/** A cycle point refined at fixed point (Newton's method with the double derivative, which converges 50 bits a step). */
function exactCyclePoint(sys: CycleSystem, cyc: Cycle, bits: number): [bigint, bigint] {
  const b = BigInt(bits);
  const cx = fromNumber(sys.re, bits), cy = fromNumber(sys.im, bits);
  // 1 / (lambda - 1) as fixed point
  const lx = cyc.lambda[0] - 1, ly = cyc.lambda[1];
  const d = lx * lx + ly * ly;
  const ix = fromNumber(lx / d, bits), iy = fromNumber(-ly / d, bits);
  let x = fromNumber(cyc.points[0], bits), y = fromNumber(cyc.points[1], bits);
  for (let it = 0; it < Math.ceil(bits / 40) + 4; it++) {
    let px = x, py = y;
    for (let i = 0; i < cyc.period; i++) [px, py] = [((px * px - py * py) >> b) + cx, ((px * py) >> (b - 1n)) + cy];
    const gx = px - x, gy = py - y;
    x -= (gx * ix - gy * iy) >> b;
    y -= (gx * iy + gy * ix) >> b;
  }
  return [x, y];
}

describe('Julia sets', () => {
  test('known points: inside or outside, and escape counts', () => {
    // basilica, c = -1: 0 and 1 are on a bounded cycle; 2 -> 3 -> 8 -> 63 -> 3968
    expect(juliaEscape([-1, 0], [0, 0], 1000)).toBe(-1);
    expect(juliaEscape([-1, 0], [1, 0], 1000)).toBe(-1);
    expect(juliaEscape([-1, 0], [2, 0], 1000)).toBe(4);
    // the engine, at no depth at all, agrees
    const sys: CycleSystem = { kind: 'julia', re: -1, im: 0 };
    const cyc = findCycle(sys, [1.6, 0], 1)!; // beta fixed point (1 + sqrt 5) / 2
    expect(cyc.points[0]).toBeCloseTo((1 + Math.sqrt(5)) / 2, 12);
    for (const z of [[2, 0], [0.3, 0.9], [-1.3, 0.4], [1.62, 0.01]] as const) {
      const truth = juliaEscape([-1, 0], [z[0], z[1]], 2000);
      const got = cyclePixel(sys, cyc, z[0] - cyc.points[0], z[1] - cyc.points[1], 0, 0, 2000);
      expect(got.done ? got.iter : -1, `${z}`).toBe(truth);
    }
  });

  test('cycles are found, have exact period and are repelling', () => {
    const sys: CycleSystem = { kind: 'julia', re: -0.123, im: 0.745 };
    for (let seed = 0; seed < 6; seed++) {
      const c = chooseCycle(sys, seed, 0)!;
      expect(c).not.toBeNull();
      expect(multiplierLog2(c)).toBeGreaterThan(0.5);
      let z: [number, number] = [c.points[0], c.points[1]];
      for (let i = 0; i < c.period; i++) z = mapAndDerivative(sys, z)[0];
      expect(Math.hypot(z[0] - c.points[0], z[1] - c.points[1])).toBeLessThan(1e-9);
    }
  });

  test('a cycle is tracked continuously as c drifts', () => {
    let sys: CycleSystem = { kind: 'julia', re: -0.123, im: 0.745 };
    let c = findCycle(sys, [-0.27, 0.48], 1)!; // alpha fixed point of the rabbit
    expect(c).not.toBeNull();
    for (let i = 0; i < 200; i++) {
      sys = { ...sys, re: -0.123 + 0.03 * Math.sin(i / 30), im: 0.745 + 0.02 * Math.cos(i / 40) };
      const next = trackCycle(sys, c);
      expect(next, `step ${i}`).not.toBeNull();
      c = next!;
    }
  });

  // The dive's correctness at depth: the engine (skip + exact perturbation
  // against the double-precision cycle + plain iteration) against direct
  // iteration at fixed point from the exact periodic point.
  test.each([
    [0, 1, 30], [0, 1, 100], [0, 1, 300], [0.3, 0.6, 50], [-0.123, 0.745, 30], [-0.123, 0.745, 100],
  ])('c = %f + %fi at 1e%i: escape counts match direct high-precision iteration', (re, im, depth) => {
    const sys: CycleSystem = { kind: 'julia', re, im };
    const cyc = chooseCycle(sys, 3, 0)!;
    const depthBits = Math.ceil(depth * Math.log2(10));
    const bits = depthBits + 220;
    const b = BigInt(bits);
    const [px, py] = exactCyclePoint(sys, cyc, bits);
    const cx = fromNumber(re, bits), cy = fromNumber(im, bits);
    const plan = skipPlan(cyc, -depthBits);
    expect(plan.cycles).toBeGreaterThan(0);
    let compared = 0;
    for (let i = 0; i < 24; i++) {
      const u: [number, number] = [Math.cos(i * 2.4) * (0.3 + 0.7 * ((i * 0.618) % 1)), Math.sin(i * 2.4) * (0.3 + 0.7 * ((i * 0.618) % 1))];
      // truth: z0 = p* + u * 2^-depthBits, iterated at fixed point
      let x = px + fromNumber(u[0], bits, -depthBits), y = py + fromNumber(u[1], bits, -depthBits);
      const limit = 65536n << (2n * b);
      let n = 0;
      for (; n < 20000; n++) {
        if (x * x + y * y > limit) break;
        [x, y] = [((x * x - y * y) >> b) + cx, ((x * y) >> (b - 1n)) + cy];
      }
      // engine: delta after the skip = lambda^J0 * u * 2^-depthBits
      const ca = Math.cos(plan.angle), sa = Math.sin(plan.angle);
      let plainAt = -1;
      const got = cyclePixel(sys, cyc, u[0] * ca - u[1] * sa, u[0] * sa + u[1] * ca, -depthBits + plan.log2, plan.cycles * cyc.period, 20000,
        (it, _m, _wx, _wy, _e, plain) => { if (plain && plainAt < 0) plainAt = it; });
      if (n >= 20000 || got.iter - plainAt > 30) continue; // see the reference-engine test: chaos after separation
      const r = Math.hypot(toNumber(x, bits), toNumber(y, bits));
      const nu = n + 1 - Math.log2(Math.log(r));
      expect(got.done).toBe(true);
      expect(Math.abs(got.nu - nu), `${n} ${got.iter}`).toBeLessThan(1e-3);
      compared++;
    }
    expect(compared).toBeGreaterThan(8);
  });
});

describe("Newton's method", () => {
  test('roots and convergence', () => {
    const sys: CycleSystem = { kind: 'newton', re: 1, im: 0 }; // z^3 - 1
    const roots = newtonRoots(sys);
    for (const r of roots) expect(Math.hypot(r[0] ** 3 - 3 * r[0] * r[1] ** 2 - 1, 3 * r[0] ** 2 * r[1] - r[1] ** 3)).toBeLessThan(1e-12);
    const cyc = chooseCycle(sys, 1, 2)!;
    expect(cyc).not.toBeNull();
    expect(cyc.period).toBe(2);
    // points converge to the root nearest them when they start close
    const got = cyclePixel(sys, cyc, 0.9 - cyc.points[0], 0.05 - cyc.points[1], 0, 0, 200);
    expect(got.done).toBe(true);
    expect(got.root).toBe(0);
  });

  test('perturbed Newton steps equal the difference of full steps', () => {
    const sys: CycleSystem = { kind: 'newton', re: 0.8, im: 0.15 };
    const cyc = chooseCycle(sys, 2, 3)!;
    expect(cyc).not.toBeNull();
    const z: [number, number] = [cyc.points[0], cyc.points[1]];
    const d: [number, number] = [1e-3, -2e-3];
    const delta = cyclePixel(sys, cyc, d[0], d[1], 0, 0, 1); // one step
    const full = mapAndDerivative(sys, [z[0] + d[0], z[1] + d[1]])[0];
    const base = mapAndDerivative(sys, z)[0];
    expect(delta.iter).toBe(1);
    // the engine went perturbed for that step: compare through a 2-step run's trace
    let seen: number[] = [];
    cyclePixel(sys, cyc, d[0], d[1], 0, 0, 2, (n, m, wx, wy, e) => { if (n === 1) seen = [wx * 2 ** e, wy * 2 ** e, m]; });
    expect(seen[0]).toBeCloseTo(full[0] - base[0], 12);
    expect(seen[1]).toBeCloseTo(full[1] - base[1], 12);
  });
});
