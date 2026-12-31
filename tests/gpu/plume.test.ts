import { describe, expect, test } from 'vitest';
import type { FluidSolver, PlumeInputs } from '../../src/pieces/fluid/solver';
import { makeSolver, maxAbs, noForces, readChannel } from './helpers';

/** Plume inputs with every term off; tests switch on the one they check. */
function plume(over: Partial<PlumeInputs> = {}): PlumeInputs {
  return {
    buoyancy: 0, weight: 0,
    x: 0.5, y: 0.05, radius: 0.03,
    heat: 0, smoke: 0, jetX: 0, jetY: 0,
    ventStart: 1, ventRate: 0,
    streakPhase: 0, streakDepth: 0, tagPhase: 0,
    ...over,
  };
}

/** Fill the heat field with Gaussian blobs of temperature (R) and smoke (G). */
function setHeat(solver: FluidSolver, blob: { x: number; y: number; r: number; T: number; s: number }) {
  const heat = solver.ensureHeat();
  const { width, height } = heat;
  const data = new Float32Array(width * height * 4);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const x = ((i + 0.5) / width) * solver.width;
    const y = (j + 0.5) / height;
    const g = Math.exp(-((x - blob.x) ** 2 + (y - blob.y) ** 2) / (blob.r * blob.r));
    data.set([blob.T * g, blob.s * g, 0, 0], (j * width + i) * 4);
  }
  heat.read.upload(data);
}

/** Weighted centroid of one channel of the heat field, in domain units. */
function centroid(solver: FluidSolver, c: number): [number, number, number] {
  const heat = solver.heat!;
  const v = readChannel(heat.read, c);
  let sum = 0, sx = 0, sy = 0;
  for (let j = 0; j < heat.height; j++) for (let i = 0; i < heat.width; i++) {
    const w = v[j * heat.width + i];
    sum += w;
    sx += w * ((i + 0.5) / heat.width) * solver.width;
    sy += w * ((j + 0.5) / heat.height);
  }
  return [sx / sum, sy / sum, sum];
}

function run(solver: FluidSolver, p: PlumeInputs, steps: number, dt = 1 / 60) {
  for (let k = 0; k < steps; k++) {
    solver.step(noForces(dt), { scheme: 'maccormack', pressureIterations: 40, plume: p });
    solver.advectHeat(dt, 'maccormack', 1, 1);
  }
}

describe('buoyancy', () => {
  test('a hot blob rises straight up', () => {
    const { solver } = makeSolver(64, 64);
    setHeat(solver, { x: 0.5, y: 0.3, r: 0.08, T: 1, s: 0 });
    const [x0, y0] = centroid(solver, 0);
    run(solver, plume({ buoyancy: 0.5 }), 90);
    const [x1, y1] = centroid(solver, 0);
    expect(y1 - y0).toBeGreaterThan(0.05);
    expect(Math.abs(x1 - x0)).toBeLessThan(0.01);
    // the velocity is upward through the blob
    const v = readChannel(solver.velocity.read, 1);
    let up = 0;
    for (let j = 20; j < 50; j++) up += v[j * 64 + 32];
    expect(up).toBeGreaterThan(0);
  });

  test('heavy smoke sinks', () => {
    const { solver } = makeSolver(64, 64);
    setHeat(solver, { x: 0.5, y: 0.6, r: 0.08, T: 0, s: 1 });
    const [, y0] = centroid(solver, 1);
    run(solver, plume({ weight: 0.5 }), 90);
    const [, y1] = centroid(solver, 1);
    expect(y0 - y1).toBeGreaterThan(0.05);
  });

  test('a neutral field stays put', () => {
    const { solver } = makeSolver(64, 64);
    solver.ensureHeat();
    run(solver, plume({ buoyancy: 2, weight: 1 }), 60);
    expect(maxAbs(readChannel(solver.velocity.read, 0))).toBeLessThan(1e-6);
    expect(maxAbs(readChannel(solver.velocity.read, 1))).toBeLessThan(1e-6);
  });

  test('with buoyancy and weight at zero, heat does not move the fluid', () => {
    const { solver } = makeSolver(64, 64);
    setHeat(solver, { x: 0.5, y: 0.3, r: 0.08, T: 1, s: 1 });
    run(solver, plume(), 30);
    expect(maxAbs(readChannel(solver.velocity.read, 1))).toBeLessThan(1e-6);
  });
});

describe('plume source', () => {
  // Total heat added = heat * dt * pi r^2, whatever the streaks.
  test.each([
    ['plain', 0],
    ['streaked', 0.9],
  ])('injects heat and smoke at the configured rate (%s)', (_name, streakDepth) => {
    const { solver } = makeSolver(64, 48, 2);
    const p = plume({ x: 0.6, y: 0.4, radius: 0.05, heat: 3, smoke: 1.5, streakDepth, streakPhase: 1.1, tagPhase: 0.4 });
    const area = (solver.width / solver.dyeWidth) * (1 / solver.dyeHeight);
    const dt = 0.1;
    solver.ensureHeat();
    solver.injectHeat(p, dt);
    const [cx, cy, heat] = centroid(solver, 0);
    const smoke = centroid(solver, 1)[2];
    const expected = Math.PI * p.radius ** 2 * dt;
    expect((heat * area) / (p.heat * expected)).toBeCloseTo(1, 2);
    expect((smoke * area) / (p.smoke * expected)).toBeCloseTo(1, 2);
    expect(cx).toBeCloseTo(p.x, 2);
    expect(cy).toBeCloseTo(p.y, 2);
    // a second step adds the same again
    solver.injectHeat(p, dt);
    expect((centroid(solver, 0)[2] * area) / (2 * p.heat * expected)).toBeCloseTo(1, 2);
    // the colour tag is a share of the heat
    const tag = centroid(solver, 2)[2];
    expect(tag).toBeGreaterThan(0);
    expect(tag).toBeLessThanOrEqual(centroid(solver, 0)[2] * 1.001);
  });

  test('the jet pushes fluid up at the source', () => {
    const { solver } = makeSolver(64, 64);
    solver.ensureHeat();
    solver.applyBuoyancy(plume({ x: 0.5, y: 0.2, radius: 0.05, jetY: 2 }), 0.1);
    const v = readChannel(solver.velocity.read, 1);
    // dv = dt * jet * exp(-|d|^2 / r^2), with the face a fraction of a cell off centre
    expect(v[13 * 64 + 32]).toBeGreaterThan(0.19);
    expect(v[13 * 64 + 32]).toBeLessThanOrEqual(0.2);
    expect(Math.abs(v[50 * 64 + 32])).toBeLessThan(1e-4);
  });

  test('the vent fades heat and dye under the top edge only', () => {
    const { solver } = makeSolver(32, 32);
    const heat = solver.ensureHeat();
    const ones = new Float32Array(32 * 32 * 4).fill(1);
    heat.read.upload(ones);
    solver.dye.read.upload(ones);
    solver.vent(plume({ ventStart: 0.7, ventRate: 3 }), 0.5);
    for (const field of [heat, solver.dye]) {
      const v = readChannel(field.read, 0);
      expect(v[5 * 32 + 16]).toBeCloseTo(1, 5);
      expect(v[20 * 32 + 16]).toBeCloseTo(1, 5);
      expect(v[31 * 32 + 16]).toBeLessThan(0.3);
    }
  });

  test('with no vent band nothing fades, and the flow stays finite', () => {
    const { solver } = makeSolver(32, 32);
    const heat = solver.ensureHeat();
    heat.read.upload(new Float32Array(32 * 32 * 4).fill(1));
    const p = plume({ ventStart: 1, ventRate: 0, buoyancy: 0.5 });
    solver.vent(p, 0.5);
    solver.applyBuoyancy(p, 0.1);
    expect(readChannel(heat.read, 0).every((x) => x === 1)).toBe(true);
    expect(readChannel(solver.velocity.read, 1).every(Number.isFinite)).toBe(true);
  });
});
