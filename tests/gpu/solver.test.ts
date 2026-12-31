import { describe, expect, test } from 'vitest';
import { fieldPair, makeSolver, maxAbs, noForces, readChannel, setFaceVelocity } from './helpers';

describe('vorticity  omega = dv/dx - du/dy', () => {
  test('solid-body rotation has omega = 2 * Omega everywhere in the interior', () => {
    const { solver } = makeSolver(48, 32);
    const Omega = 1.7;
    const cx = solver.width / 2, cy = 0.5;
    setFaceVelocity(solver, (_x, y) => -Omega * (y - cy), (x) => Omega * (x - cx));
    solver.computeVorticity();
    const w = readChannel(solver.vorticity);
    for (let j = 2; j < 30; j++) for (let i = 2; i < 46; i++) {
      expect(w[j * 48 + i]).toBeCloseTo(2 * Omega, 4);
    }
  });

  test('simple shear u = s*y has omega = -s, and v = s*x has omega = +s', () => {
    const { solver } = makeSolver(40, 40);
    const s = 0.8;
    setFaceVelocity(solver, (_x, y) => s * y, () => 0);
    solver.computeVorticity();
    let w = readChannel(solver.vorticity);
    for (let j = 2; j < 38; j++) for (let i = 2; i < 38; i++) expect(w[j * 40 + i]).toBeCloseTo(-s, 4);
    setFaceVelocity(solver, () => 0, (x) => s * x);
    solver.computeVorticity();
    w = readChannel(solver.vorticity);
    for (let j = 2; j < 38; j++) for (let i = 2; i < 38; i++) expect(w[j * 40 + i]).toBeCloseTo(s, 4);
  });

  test('a Lamb-Oseen style vortex has positive core vorticity and decays outward', () => {
    const { solver } = makeSolver(64, 64);
    const r0 = 0.08;
    // v_theta = (1 - exp(-r^2/r0^2)) / r  -> omega = 2/r0^2 exp(-r^2/r0^2)
    const vt = (dx: number, dy: number) => {
      const r2 = dx * dx + dy * dy;
      return r2 < 1e-12 ? 0 : (1 - Math.exp(-r2 / (r0 * r0))) / r2;
    };
    setFaceVelocity(solver, (x, y) => -(y - 0.5) * vt(x - 0.5, y - 0.5), (x, y) => (x - 0.5) * vt(x - 0.5, y - 0.5));
    solver.computeVorticity();
    const w = readChannel(solver.vorticity);
    const exact = (2 / (r0 * r0));
    // cell (31,31)/(32,32) straddle the centre (0.5,0.5); use their average
    const core = (w[31 * 64 + 31] + w[32 * 64 + 32] + w[31 * 64 + 32] + w[32 * 64 + 31]) / 4;
    expect(Math.abs(core - exact * Math.exp((-2 * (0.5 / 64) ** 2) / (r0 * r0))) / exact).toBeLessThan(0.05);
    expect(w[32 * 64 + 50]).toBeLessThan(core * 0.05);
  });
});

describe('pressure projection', () => {
  test('removes the divergence of a strongly divergent field', () => {
    const { solver } = makeSolver(64, 48);
    setFaceVelocity(
      solver,
      (x, y) => Math.sin(3 * x) * Math.cos(2 * y) + 0.5 * Math.exp(-((x - 0.6) ** 2 + (y - 0.4) ** 2) * 40),
      (x, y) => Math.cos(4 * x) * Math.sin(5 * y) - 0.3 * x,
    );
    solver.computeDivergence();
    const before = maxAbs(readChannel(solver.divergence));
    solver.project(400, 1.9, 1);
    solver.computeDivergence();
    const after = maxAbs(readChannel(solver.divergence));
    expect(before).toBeGreaterThan(1);
    expect(after / before).toBeLessThan(1e-4);
  });

  test('leaves a discretely divergence-free field unchanged', () => {
    const { solver } = makeSolver(48, 48);
    const { nx, ny, h } = solver;
    // Velocity from differences of a stream function at cell corners is
    // exactly divergence-free on the MAC grid and has zero wall flux.
    const psi = (i: number, j: number) => Math.sin((Math.PI * i) / nx) ** 2 * Math.sin((Math.PI * j) / ny) ** 2 * Math.cos(2 * i * h);
    const data = new Float32Array(nx * ny * 2);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      data[(j * nx + i) * 2] = i === 0 ? 0 : (psi(i, j + 1) - psi(i, j)) / h;
      data[(j * nx + i) * 2 + 1] = j === 0 ? 0 : -(psi(i + 1, j) - psi(i, j)) / h;
    }
    solver.velocity.read.upload(data);
    solver.computeDivergence();
    expect(maxAbs(readChannel(solver.divergence))).toBeLessThan(1e-3);
    solver.project(50, 1.8, 1);
    const after = solver.velocity.read.readRGBA();
    let maxDiff = 0;
    for (let k = 0; k < nx * ny; k++) {
      maxDiff = Math.max(maxDiff, Math.abs(after[k * 4] - data[k * 2]), Math.abs(after[k * 4 + 1] - data[k * 2 + 1]));
    }
    expect(maxDiff).toBeLessThan(1e-4);
  });
});

describe('advection of a smooth field', () => {
  // Translate a Gaussian with a constant velocity for a fixed time at a fixed
  // CFL number and measure the RMS error against the exact solution.
  function translationError(n: number, scheme: 'maccormack' | 'semi-lagrangian') {
    const { gl, caps, solver } = makeSolver(n, n);
    const U = 0.43, V = 0.29, T = 0.5, sigma = 0.07;
    setFaceVelocity(solver, () => U, () => V);
    const { field, fwd, back } = fieldPair(gl, caps, n, n);
    const g = (x: number, y: number, t: number) =>
      Math.exp(-(((x - 0.32 - U * t) ** 2 + (y - 0.38 - V * t) ** 2) / (sigma * sigma)));
    const init = new Float32Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) init[(j * n + i) * 4] = g((i + 0.5) / n, (j + 0.5) / n, 0);
    field.read.upload(init);
    const steps = n / 2;
    const dt = T / steps;
    for (let s = 0; s < steps; s++) solver.advectField(field, fwd, back, dt, scheme);
    const out = field.read.readRGBA();
    let err = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) err += (out[(j * n + i) * 4] - g((i + 0.5) / n, (j + 0.5) / n, T)) ** 2;
    return Math.sqrt(err / (n * n));
  }

  test('semi-Lagrangian converges at first order, MacCormack at second order', () => {
    const ns = [32, 64, 128, 256];
    const sl = ns.map((n) => translationError(n, 'semi-lagrangian'));
    const mc = ns.map((n) => translationError(n, 'maccormack'));
    const order = (e: number[]) => Math.log2(e[e.length - 2] / e[e.length - 1]);
    console.log('SL errors', sl, 'order', order(sl));
    console.log('MC errors', mc, 'order', order(mc));
    expect(order(sl)).toBeGreaterThan(0.8);
    expect(order(sl)).toBeLessThan(1.3);
    expect(order(mc)).toBeGreaterThan(1.7);
    for (let k = 0; k < ns.length; k++) expect(mc[k]).toBeLessThan(sl[k]);
  });
});

describe('small-scale structure', () => {
  // v_theta(r) of a Gaussian vortex with core radius r0, centred at (cx, cy)
  function gaussianVortex(cx: number, cy: number, r0: number) {
    const vt = (dx: number, dy: number) => {
      const r2 = dx * dx + dy * dy;
      return r2 < 1e-12 ? 0 : (1 - Math.exp(-r2 / (r0 * r0))) / r2;
    };
    return {
      u: (x: number, y: number) => -(y - cy) * vt(x - cx, y - cy),
      v: (x: number, y: number) => (x - cx) * vt(x - cx, y - cy),
    };
  }

  test('vorticity confinement spins up an existing vortex in its own sense of rotation', () => {
    const { solver } = makeSolver(64, 64);
    const { u, v } = gaussianVortex(0.5, 0.5, 0.1);
    setFaceVelocity(solver, u, v);
    solver.computeVorticity();
    const before = solver.velocity.read.readRGBA();
    solver.applyForces({ ...noForces(0.05), confinement: 0.8 });
    const after = solver.velocity.read.readRGBA();
    // tangential (counter-clockwise) change on u faces in a ring around the core
    let gain = 0, count = 0;
    for (let j = 0; j < 64; j++) for (let i = 1; i < 64; i++) {
      const x = i / 64, y = (j + 0.5) / 64;
      const r = Math.hypot(x - 0.5, y - 0.5);
      if (r < 0.06 || r > 0.16) continue;
      const k = (j * 64 + i) * 4;
      gain += (after[k] - before[k]) * (-(y - 0.5) / r);
      count++;
    }
    expect(gain / count).toBeGreaterThan(0);
  });

  test('grid-scale viscosity damps cell-sized noise but barely touches smooth flow', () => {
    const { solver } = makeSolver(64, 64);
    const smooth = (x: number, y: number) => Math.sin(Math.PI * x) * Math.sin(Math.PI * y);
    const energyRatio = (field: (i: number, j: number) => number) => {
      const data = new Float32Array(64 * 64 * 2);
      for (let j = 0; j < 64; j++) for (let i = 1; i < 64; i++) data[(j * 64 + i) * 2] = field(i, j);
      solver.velocity.read.upload(data);
      let e0 = 0;
      for (let k = 0; k < data.length; k += 2) e0 += data[k] ** 2;
      for (let s = 0; s < 30; s++) solver.applyForces({ ...noForces(1 / 60), viscosity: 1 });
      const out = solver.velocity.read.readRGBA();
      let e1 = 0;
      for (let k = 0; k < 64 * 64; k++) e1 += out[k * 4] ** 2;
      return e1 / e0;
    };
    const checker = energyRatio((i, j) => ((i + j) % 2 === 0 ? 1 : -1) * 0.1);
    const large = energyRatio((i, j) => smooth(i / 64, (j + 0.5) / 64));
    expect(checker).toBeLessThan(0.05);
    expect(large).toBeGreaterThan(0.98);
  });
});
