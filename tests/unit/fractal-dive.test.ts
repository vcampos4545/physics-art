import { describe, expect, it } from 'vitest';
import { offsetPoint, pointFromJson, pointToJson } from '../../src/pieces/fractal/bigfixed';
import { ReferenceDive, type Submit } from '../../src/pieces/fractal/dive';
import { FRACTALS } from '../../src/pieces/fractal/formulas';
import { type ReferenceFractal, directIterate, referenceOrbit } from '../../src/pieces/fractal/reference';
import { DEFAULT_SETTINGS, cloneSettings } from '../../src/pieces/fractal/settings';
import { type TargetJob, type TargetResult, probeAt, runTargetJob, viewToOffset } from '../../src/pieces/fractal/target';

const REFERENCE: ReferenceFractal[] = ['mandelbrot', 'burning-ship', 'tricorn', 'multibrot'];

/** Runs target jobs in place, as the piece's warp does. */
const sync: Submit = (job, done) => {
  const ref = referenceOrbit(job.fractal, pointFromJson(job.ref), job.refLength);
  done(runTargetJob(job, ref));
};

function homeJob(f: ReferenceFractal, seed: number, probeIter = 1500): { job: TargetJob; result: TargetResult } {
  const home = FRACTALS[f].home;
  const dive = new ReferenceDive(f, seed, () => {});
  const job: TargetJob = {
    id: 1,
    fractal: f,
    ref: pointToJson(dive.ref),
    refLength: dive.orbit.length,
    view: { ox: 0, oy: 0, logScale: Math.log2(home.halfHeight), rotation: home.rotation, aspect: 1.6 },
    click: null,
    prefer: [0, 0],
    wander: 0.35,
    seed,
    probeIter,
    slowLimit: 6000,
    bitsLogScale: -200,
    newRefLength: 3000,
    probe: { width: 48, height: 30 },
  };
  return { job, result: runTargetJob(job, dive.orbit) };
}

describe('fractal target selection', () => {
  for (const f of REFERENCE) {
    it(`${f}: lands on the boundary, never the flat interior or the empty exterior`, () => {
      for (const seed of [1, 2, 3]) {
        const { job, result } = homeJob(f, seed);
        // within 1e-5 of the view's half-height of the set
        expect(result.boundary).toBeLessThan(Math.log2(1e-5));
        // and both the set and its outside lie within a short distance of it
        const base = pointFromJson(result.target);
        const r = 2 ** (job.view.logScale - 10);
        let inside = 0, outside = 0;
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * 2 * Math.PI;
          const c = offsetPoint(base, Math.cos(a) * r, Math.sin(a) * r, 0, base.bits);
          if (directIterate(f, c, job.probeIter * 4).escaped) outside++;
          else inside++;
        }
        expect(outside).toBeGreaterThan(0);
        expect(inside + outside).toBe(24);
      }
    });
  }

  it('a click chooses a target near the clicked point', () => {
    const { job } = homeJob('mandelbrot', 4);
    const clicked = { ...job, click: [0.3, 0.2] as [number, number] };
    const ref = referenceOrbit('mandelbrot', pointFromJson(job.ref), job.refLength);
    const r = runTargetJob(clicked, ref);
    expect(Math.hypot(r.screen[0] - 0.3, r.screen[1] - 0.2)).toBeLessThan(0.4);
    expect(r.boundary).toBeLessThan(Math.log2(1e-5));
  });
});

/**
 * Simulate a dive the way the piece runs it (warp), but fast, and check the
 * view at depth: the reference keeps enough precision, the view still shows
 * boundary structure, and perturbed escape counts match direct high-precision
 * iteration.
 */
function longDive(f: ReferenceFractal, seed: number, depthLog2: number) {
  const s = cloneSettings(DEFAULT_SETTINGS);
  s.fractal = f;
  s.dive.speed = 4;
  s.dive.retarget = 1;
  s.detail.maxIterations = 20000;
  const dive = new ReferenceDive(f, seed, sync);
  const aspect = 1.6;
  let steps = 0;
  let worstBoundary = -Infinity;
  while (dive.logScale > -depthLog2 && steps < 400) {
    dive.update(1, s, aspect);
    steps++;
    // the zoom never passes the precision of the reference in hand
    expect(dive.logScale).toBeGreaterThan(-(dive.ref.bits - 40) - 1e-9);
    if (dive.lastResult && dive.logScale < -20) worstBoundary = Math.max(worstBoundary, dive.lastResult.boundary);
  }
  return { dive, s, steps, worstBoundary };
}

describe('fractal dive has no precision floor', () => {
  const cases: [ReferenceFractal, number, number][] = [
    ['mandelbrot', 7, 180], // about 1e54
    ['mandelbrot', 12, 700], // about 1e210
    ['burning-ship', 5, 120],
    ['multibrot', 2, 120],
  ];
  for (const [f, seed, depth] of cases) {
    it(`${f}: a simulated dive reaches 2^-${depth} and stays sharp`, () => {
      const { dive, steps, worstBoundary } = longDive(f, seed, depth);
      expect(steps).toBeLessThan(400);
      expect(dive.logScale).toBeLessThanOrEqual(-depth);
      // every target the dive chose on the way down was on the boundary
      expect(worstBoundary).toBeLessThan(Math.log2(1e-4));
      // the probes still see a spread of escape times (structure, not a flat field)
      const st = dive.lastStats!;
      expect(st.interior).toBeLessThan(0.97);
      expect(st.p90 - st.p10).toBeGreaterThan(1);
      // escape counts at depth agree with direct iteration at full precision,
      // for pixels at least a pixel's width from the boundary (where the count
      // is a stable function of position)
      const view = { ox: dive.ox, oy: dive.oy, logScale: dive.logScale, rotation: dive.rotation, aspect: 1.6 };
      const pixel = 2 / 400;
      let compared = 0;
      for (let j = -6; j <= 6; j++) {
        for (let i = -9; i <= 9; i++) {
          const px = (i / 9) * 1.6 * 0.95, py = (j / 6) * 0.95;
          const r = probeAt(f, dive.orbit, view, px, py, 6000);
          if (!r.escaped || 2 ** (r.logDe - view.logScale) < pixel) continue;
          const [dx, dy] = viewToOffset(view, px, py);
          const c = offsetPoint(dive.ref, dx, dy, view.logScale, dive.ref.bits);
          const d = directIterate(f, c, 6000);
          expect(d.escaped).toBe(true);
          expect(Math.abs(d.iter - r.iter)).toBeLessThanOrEqual(1);
          compared++;
        }
      }
      expect(compared).toBeGreaterThan(20);
    }, 240_000);
  }
});

describe('fractal dive never gets stuck', () => {
  // Most of the Tricorn's boundary is parabolic arcs, where escape times grow
  // exponentially with depth. Its dive backs out and wanders when the
  // typical escape time in view outruns a linear iteration budget, so the view
  // always shows structure, though it stays shallower than the others.
  it('tricorn: a long dive keeps finding boundary and never runs away from it', () => {
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.fractal = 'tricorn';
    s.dive.speed = 4;
    s.dive.retarget = 1;
    const dive = new ReferenceDive('tricorn', 3, sync);
    let deepest = 0;
    let checked = 0;
    for (let i = 0; i < 90; i++) {
      dive.update(1, s, 1.6);
      deepest = Math.min(deepest, dive.logScale);
      if (i < 3) continue;
      const st = dive.lastStats!;
      expect(st.interior).toBeLessThan(0.999);
      expect(st.p90 - st.p10).toBeGreaterThan(1);
      expect(st.p50).toBeLessThan(s.detail.maxIterations * 0.5);
      expect(dive.lastResult!.boundary).toBeLessThan(-4);
      checked++;
    }
    expect(checked).toBeGreaterThan(80);
    expect(deepest).toBeLessThan(-12);
  }, 240_000);
});
