import { describe, expect, test } from 'vitest';
import { mulberry32 } from '../../src/lib/random';
import { DEFAULT_SETTINGS } from '../../src/pieces/galaxy/settings';
import { type InitialState, UNSET_DENSITY, generate } from '../../src/pieces/galaxy/initial';
import {
  type HaloBody,
  type SystemState,
  accelerationAt,
  haloAccelerations,
  haloFactor,
  totalEnergy,
  totalMomentum,
} from '../../src/pieces/galaxy/model';
import { DEFAULT_STEP, GalaxySim } from '../../src/pieces/galaxy/nbody';
import { makeGL } from './helpers';

/** An InitialState from plain xyz arrays; every star is a source when `sources` = count. */
function state(pos: number[], vel: number[], sources: number, sourceMass: number, halos: HaloBody[] = []): InitialState {
  const count = pos.length / 3;
  const p = new Float32Array(count * 4), v = new Float32Array(count * 4), a = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    p.set([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], 0], i * 4);
    v.set([vel[i * 3], vel[i * 3 + 1], vel[i * 3 + 2], UNSET_DENSITY], i * 4);
    a.set([1, 0.5, 0, 1], i * 4);
  }
  return { pos: p, vel: v, attr: a, count, sources, sourceMass, halos, galaxies: [] };
}

function makeSim(init: InitialState) {
  const { gl, caps } = makeGL();
  if (!caps.floatRender) throw new Error('tests need EXT_color_buffer_float');
  return new GalaxySim(gl, caps, init);
}

/** The GPU state as a CPU SystemState (for energy, momentum and reference forces). */
function readSystem(sim: GalaxySim, init: InitialState, softening: number): SystemState {
  const r = sim.read();
  const pos = new Float64Array(init.count * 3), vel = new Float64Array(init.count * 3);
  for (let i = 0; i < init.count; i++) for (let c = 0; c < 3; c++) {
    pos[i * 3 + c] = r.pos[i * 4 + c];
    vel[i * 3 + c] = r.vel[i * 4 + c];
  }
  return {
    pos, vel, count: init.count, sources: init.sources, sourceMass: init.sourceMass, softening,
    halos: init.halos.map((h, i) => ({ ...h, pos: r.haloPos[i], vel: r.haloVel[i] })),
  };
}

const step = (dt: number, softening: number, friction = 0) => ({ ...DEFAULT_STEP, dt, softening, friction });

/** Plummer sphere of n equal masses, total mass 1, scale a, in virial equilibrium (Aarseth et al. 1974). */
function plummer(n: number, a: number, seed: number) {
  const rand = mulberry32(seed);
  const pos: number[] = [], vel: number[] = [];
  const dir = () => {
    const u = 2 * rand() - 1, ph = 2 * Math.PI * rand(), s = Math.sqrt(1 - u * u);
    return [s * Math.cos(ph), s * Math.sin(ph), u];
  };
  for (let i = 0; i < n; i++) {
    let r = 0;
    do r = a / Math.sqrt(rand() ** (-2 / 3) - 1);
    while (r > 10 * a);
    const d = dir();
    pos.push(r * d[0], r * d[1], r * d[2]);
    let q = 0, g = 0;
    do {
      q = rand();
      g = 0.1 * rand();
    } while (g > q * q * (1 - q * q) ** 3.5);
    const v = q * Math.SQRT2 * (1 + (r * r) / (a * a)) ** -0.25 / Math.sqrt(a);
    const e = dir();
    vel.push(v * e[0], v * e[1], v * e[2]);
  }
  // remove net momentum and centre
  for (let c = 0; c < 3; c++) {
    let mp = 0, mv = 0;
    for (let i = 0; i < n; i++) {
      mp += pos[i * 3 + c] / n;
      mv += vel[i * 3 + c] / n;
    }
    for (let i = 0; i < n; i++) {
      pos[i * 3 + c] -= mp;
      vel[i * 3 + c] -= mv;
    }
  }
  return { pos, vel };
}

describe('GPU forces', () => {
  test('match the CPU brute-force sum for sources, tracers and halos', () => {
    // Real initial conditions: two disks with halos. Zero the velocities so a
    // single step's velocity change is exactly a(x) * dt.
    const init = generate({ scenario: 'merger', seed: 2, stars: 4096, sources: 1024, softening: 0.08, structure: DEFAULT_SETTINGS.galaxy });
    for (let i = 0; i < init.count; i++) init.vel.set([0, 0, 0], i * 4);
    const halos = init.halos.map((h) => ({ ...h, vel: [0, 0, 0] as [number, number, number] }));
    init.halos = halos;
    const sim = makeSim(init);
    const dt = 1e-3;
    const cpu: SystemState = readSystem(sim, init, 0.08);
    sim.step(step(dt, 0.08));
    const r = sim.read();
    let err = 0, norm = 0;
    for (let i = 0; i < init.count; i++) {
      const a = accelerationAt(cpu, cpu.pos[i * 3], cpu.pos[i * 3 + 1], cpu.pos[i * 3 + 2]);
      for (let c = 0; c < 3; c++) {
        err = Math.max(err, Math.abs(r.vel[i * 4 + c] / dt - a[c]));
        norm = Math.max(norm, Math.abs(a[c]));
      }
    }
    const ha = haloAccelerations(cpu);
    halos.forEach((_, k) => {
      for (let c = 0; c < 3; c++) expect(Math.abs(r.haloVel[k][c] / dt - ha[k][c])).toBeLessThan(1e-4 * norm);
    });
    console.log('GPU vs CPU max |a| error', err, 'max |a|', norm);
    expect(err / norm).toBeLessThan(1e-4);
    sim.dispose();
  });
});

describe('GPU integrator', () => {
  test('a Plummer sphere conserves energy and momentum over 20 crossing times', () => {
    const n = 2048;
    const eps = 0.05;
    const { pos, vel } = plummer(n, 1, 7);
    const init = state(pos, vel, n, 1 / n);
    const sim = makeSim(init);
    const e0 = totalEnergy(readSystem(sim, init, eps));
    let maxErr = 0;
    // crossing time ~ (3 pi / 16)^... about 2.5 units for a = 1, M = 1
    for (let k = 0; k < 10; k++) {
      for (let j = 0; j < 500; j++) sim.step(step(0.01, eps));
      const s = readSystem(sim, init, eps);
      maxErr = Math.max(maxErr, Math.abs((totalEnergy(s) - e0) / e0));
    }
    const s = readSystem(sim, init, eps);
    const p = totalMomentum(s);
    console.log('Plummer: max relative energy error', maxErr, 'momentum', p, 'E0', e0);
    expect(maxErr).toBeLessThan(2e-3);
    expect(Math.hypot(...p)).toBeLessThan(1e-4);
    sim.dispose();
  });

  test('two halo bodies on an eccentric orbit conserve energy and momentum for 240 time units (about 14 orbits)', () => {
    const h = (x: number, vy: number): HaloBody => ({ pos: [x, 0, 0], vel: [0, vy, 0], haloMass: 3, haloScale: 1, bulgeMass: 0, bulgeScale: 0.1 });
    const init = state([0, 0, 0], [0, 0, 0], 0, 0, [h(-3, -0.35), h(3, 0.35)]);
    const sim = makeSim(init);
    const e0 = totalEnergy(readSystem(sim, init, 0.1));
    let maxErr = 0;
    for (let k = 0; k < 40; k++) {
      for (let j = 0; j < 300; j++) sim.step(step(0.02, 0.1));
      maxErr = Math.max(maxErr, Math.abs((totalEnergy(readSystem(sim, init, 0.1)) - e0) / e0));
    }
    const p = totalMomentum(readSystem(sim, init, 0.1));
    console.log('two-body: max relative energy error', maxErr, 'momentum', p);
    expect(maxErr).toBeLessThan(1e-4);
    expect(Math.hypot(...p)).toBeLessThan(1e-5);
    sim.dispose();
  });

  test('a circular orbit in a halo stays circular for 20 turns', () => {
    const halo: HaloBody = { pos: [0, 0, 0], vel: [0, 0, 0], haloMass: 4, haloScale: 5, bulgeMass: 0.25, bulgeScale: 0.2 };
    // a pinned halo: make it so heavy the test star cannot move it (the star is massless anyway)
    const r = 3;
    const v = Math.sqrt(haloFactor(r, halo) * r * r);
    const init = state([r, 0, 0, 0, r, 0], [0, v, 0, -v, 0, 0], 0, 0, [halo]);
    const sim = makeSim(init);
    const period = (2 * Math.PI * r) / v;
    let lo = r, hi = r;
    for (let k = 0; k < 100; k++) {
      for (let j = 0; j < 40; j++) sim.step(step(period / 200, 0.1));
      const p = sim.read().pos;
      for (const i of [0, 1]) {
        const rr = Math.hypot(p[i * 4], p[i * 4 + 1], p[i * 4 + 2]);
        lo = Math.min(lo, rr);
        hi = Math.max(hi, rr);
      }
    }
    console.log('circular orbit radius range', lo, hi);
    expect((hi - lo) / r).toBeLessThan(2e-3);
    sim.dispose();
  });

  test('halo friction merges two galaxies but keeps the total momentum', () => {
    const init = generate({ scenario: 'merger', seed: 5, stars: 4096, sources: 2048, softening: 0.08, structure: DEFAULT_SETTINGS.galaxy });
    const sim = makeSim(init);
    const s0 = readSystem(sim, init, 0.08);
    const scale = init.halos.reduce((s, h) => s + (h.haloMass + h.bulgeMass) * Math.hypot(...h.vel), 0);
    const p0 = totalMomentum(s0);
    const e0 = totalEnergy(s0);
    for (let k = 0; k < 6000; k++) sim.step(step(0.02, 0.08, 0.35));
    const s = readSystem(sim, init, 0.08);
    const p = totalMomentum(s);
    const sep = Math.hypot(...[0, 1, 2].map((c) => s.halos[0].pos[c] - s.halos[1].pos[c]));
    console.log('merger: halo separation', sep, 'momentum drift', p.map((x, c) => x - p0[c]), 'energy', e0, '->', totalEnergy(s));
    expect(sep).toBeLessThan(1.5);
    expect(Math.hypot(p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]) / scale).toBeLessThan(1e-3);
    expect(totalEnergy(s)).toBeLessThan(e0);
    sim.dispose();
  });
});
