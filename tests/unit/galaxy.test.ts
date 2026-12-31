import { describe, expect, test } from 'vitest';
import { luminance } from '../../src/lib/color';
import { leafPaths } from '../../src/lib/settings';
import { POP, SCENARIOS, type Structure, encounter, generate, interpTable } from '../../src/pieces/galaxy/initial';
import {
  type HaloBody,
  type SystemState,
  accelerationAt,
  haloEnclosed,
  haloFactor,
  leapfrogStep,
  totalEnergy,
  totalMomentum,
} from '../../src/pieces/galaxy/model';
import { PALETTES, PALETTE_IDS } from '../../src/pieces/galaxy/palettes';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from '../../src/pieces/galaxy/presets';
import {
  DEFAULT_SETTINGS,
  SCHEMA,
  STAR_COUNTS,
  cloneSettings,
  rebuildKey,
  validateSettings,
} from '../../src/pieces/galaxy/settings';

const STRUCTURE: Structure = DEFAULT_SETTINGS.galaxy;

/** xyz of every star in an InitialState as a packed array. */
function xyz(rgba: Float32Array, count: number): Float64Array {
  const out = new Float64Array(count * 3);
  for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = rgba[i * 4 + c];
  return out;
}

function systemOf(init: ReturnType<typeof generate>): SystemState {
  return {
    pos: xyz(init.pos, init.count),
    vel: xyz(init.vel, init.count),
    count: init.count,
    sources: init.sources,
    sourceMass: init.sourceMass,
    softening: DEFAULT_SETTINGS.sim.softening,
    halos: init.halos,
  };
}

describe('halo and bulge', () => {
  const h = { haloMass: 4, haloScale: 5, bulgeMass: 0.25, bulgeScale: 0.2 };

  test('the radial force is G M(<r) / r^2 of the Hernquist mass profile', () => {
    for (const r of [0.05, 0.3, 1, 3, 10, 40]) {
      const exact = haloEnclosed(r, h) / (r * r);
      expect(Math.abs(haloFactor(r, h) * r - exact) / exact).toBeLessThan(1e-5);
    }
    expect(haloEnclosed(1e6, h)).toBeCloseTo(4.25, 3);
  });
});

describe('force: sampled sources against brute force', () => {
  // The approximation: the disk's self-gravity comes from M sources, a random
  // subset of the old disk carrying all of its mass. Brute force: every
  // old-disk star (sources and old tracers, drawn from the same distribution)
  // carries an equal share of the disk mass.
  function errors(sources: number) {
    const init = generate({ scenario: 'spiral', seed: 4, stars: 32768, sources, softening: 0.08, structure: STRUCTURE });
    const sys = systemOf(init);
    const disk: number[] = [];
    for (let i = 0; i < init.count; i++) if (init.attr[i * 4] === POP.disk) disk.push(i);
    const full: SystemState = {
      ...sys,
      pos: Float64Array.from(disk.flatMap((i) => [sys.pos[i * 3], sys.pos[i * 3 + 1], sys.pos[i * 3 + 2]])),
      sources: disk.length,
      sourceMass: init.galaxies[0].spec.diskMass / disk.length,
    };
    const noHalo = (s: SystemState): SystemState => ({ ...s, halos: [] });
    let totalErr = 0, totalNorm = 0, diskErr = 0, diskNorm = 0;
    // sample points: every 97th star inside the disk
    for (let i = 0; i < init.count; i += 97) {
      const x = sys.pos[i * 3], y = sys.pos[i * 3 + 1], z = sys.pos[i * 3 + 2];
      if (Math.hypot(x, y) > 5) continue;
      const a = accelerationAt(sys, x, y, z);
      const b = accelerationAt(full, x, y, z);
      totalErr += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
      totalNorm += b[0] ** 2 + b[1] ** 2 + b[2] ** 2;
      const ad = accelerationAt(noHalo(sys), x, y, z);
      const bd = accelerationAt(noHalo(full), x, y, z);
      diskErr += (ad[0] - bd[0]) ** 2 + (ad[1] - bd[1]) ** 2 + (ad[2] - bd[2]) ** 2;
      diskNorm += bd[0] ** 2 + bd[1] ** 2 + bd[2] ** 2;
    }
    return { total: Math.sqrt(totalErr / totalNorm), disk: Math.sqrt(diskErr / diskNorm) };
  }

  test('4096 sources: total acceleration within 5% RMS, disk self-gravity within 20% RMS', () => {
    // measured: 3.7% and 15%; the disk part is the noisy remainder after the halo
    const e = errors(4096);
    console.log('force error vs brute force (4096 sources)', e);
    expect(e.total).toBeLessThan(0.05);
    expect(e.disk).toBeLessThan(0.2);
  });

  test('the error falls like 1 / sqrt(M) as sources are added', () => {
    const coarse = errors(1024).disk;
    const fine = errors(4096).disk;
    console.log('disk force error 1024 -> 4096 sources', coarse, fine, 'ratio', coarse / fine);
    expect(coarse / fine).toBeGreaterThan(1.6);
    expect(coarse / fine).toBeLessThan(2.6);
  });
});

describe('integrator (CPU reference of the GPU scheme)', () => {
  const halo = (pos: [number, number, number], vel: [number, number, number], m = 3, a = 1): HaloBody => ({
    pos, vel, haloMass: m, haloScale: a, bulgeMass: 0, bulgeScale: 0.1,
  });

  test('a circular orbit in a halo stays circular for 20 turns', () => {
    const h = { haloMass: 4, haloScale: 5, bulgeMass: 0.25, bulgeScale: 0.2 };
    const r = 3;
    const v = Math.sqrt(haloFactor(r, h) * r * r);
    const s: SystemState = {
      pos: new Float64Array([r, 0, 0]),
      vel: new Float64Array([0, v, 0]),
      count: 1, sources: 0, sourceMass: 0, softening: 0.1,
      halos: [{ ...h, pos: [0, 0, 0], vel: [0, 0, 0] }],
    };
    const period = (2 * Math.PI * r) / v;
    const dt = period / 200;
    let lo = r, hi = r;
    for (let k = 0; k < 20 * 200; k++) {
      leapfrogStep(s, dt);
      const rr = Math.hypot(s.pos[0], s.pos[1], s.pos[2]);
      lo = Math.min(lo, rr);
      hi = Math.max(hi, rr);
    }
    expect((hi - lo) / r).toBeLessThan(1e-3);
  });

  test('two halos on an eccentric orbit conserve energy and momentum for 240 time units (about 14 orbits)', () => {
    const a = halo([-3, 0, 0], [0, -0.35, 0]);
    const b = halo([3, 0, 0], [0, 0.35, 0]);
    const s: SystemState = { pos: new Float64Array(0), vel: new Float64Array(0), count: 0, sources: 0, sourceMass: 0, softening: 0.1, halos: [a, b] };
    const e0 = totalEnergy(s);
    let maxErr = 0;
    for (let k = 0; k < 12000; k++) {
      leapfrogStep(s, 0.02);
      maxErr = Math.max(maxErr, Math.abs((totalEnergy(s) - e0) / e0));
    }
    const p = totalMomentum(s);
    expect(maxErr).toBeLessThan(1e-4);
    expect(Math.hypot(...p)).toBeLessThan(1e-12);
  });
});

describe('initial conditions', () => {
  test('a cold disk starts in balance: v_phi^2 = R a_R against the brute-force field', () => {
    const init = generate({ scenario: 'spiral', seed: 9, stars: 16384, sources: 4096, softening: 0.08, structure: STRUCTURE }, { cold: true });
    const sys = systemOf(init);
    const ratios: number[] = [];
    for (let i = 0; i < init.count; i += 7) {
      const pop = init.attr[i * 4];
      if (pop === POP.bulge) continue;
      const x = sys.pos[i * 3], y = sys.pos[i * 3 + 1];
      const R = Math.hypot(x, y);
      if (R < 0.4 || R > 5) continue;
      // balance in the plane: compare with the field at z = 0
      const a = accelerationAt(sys, x, y, 0);
      const aR = -(a[0] * x + a[1] * y) / R;
      const vphi = (-sys.vel[i * 3] * y + sys.vel[i * 3 + 1] * x) / R;
      ratios.push((vphi * vphi) / (R * aR));
    }
    const mean = ratios.reduce((s, r) => s + r, 0) / ratios.length;
    const rms = Math.sqrt(ratios.reduce((s, r) => s + (r - 1) ** 2, 0) / ratios.length);
    console.log('rotation balance v^2 / (R a_R): mean', mean, 'rms deviation', rms, 'stars', ratios.length);
    expect(Math.abs(mean - 1)).toBeLessThan(0.02);
    // the per-star scatter is the shot noise of the discrete sources (measured 6.5%)
    expect(rms).toBeLessThan(0.08);
  });

  test('the rotation curve is roughly flat across the disk', () => {
    const init = generate({ scenario: 'spiral', seed: 9, stars: 16384, sources: 4096, softening: 0.08, structure: STRUCTURE });
    const t = init.galaxies[0].table;
    const v = (R: number) => Math.sqrt(interpTable(t, 'vc2', R));
    expect(v(2) / v(4)).toBeGreaterThan(0.85);
    expect(v(2) / v(4)).toBeLessThan(1.2);
    expect(v(0.05)).toBeLessThan(v(1));
  });

  test('sources come first, populations are all present, and every star is finite', () => {
    const init = generate({ scenario: 'merger', seed: 3, stars: 16384, sources: 2048, softening: 0.08, structure: STRUCTURE });
    expect(init.sources).toBe(2048);
    for (let i = 0; i < init.sources; i++) expect(init.attr[i * 4]).toBe(POP.disk);
    const pops = new Set<number>();
    for (let i = 0; i < init.count; i++) {
      pops.add(init.attr[i * 4]);
      for (let c = 0; c < 3; c++) {
        expect(Number.isFinite(init.pos[i * 4 + c])).toBe(true);
        expect(Number.isFinite(init.vel[i * 4 + c])).toBe(true);
      }
    }
    expect([...pops].sort()).toEqual([0, 1, 2, 3]);
    expect(init.sourceMass).toBeCloseTo(2 / 2048, 10);
  });

  test('every scenario builds, with its centre of mass at rest at the origin', () => {
    for (const scenario of SCENARIOS) {
      const init = generate({ scenario, seed: 1, stars: 8192, sources: 1024, softening: 0.08, structure: STRUCTURE });
      const sys = systemOf(init);
      const p = totalMomentum(sys);
      const mass = init.sources * init.sourceMass + init.halos.reduce((s, h) => s + h.haloMass + h.bulgeMass, 0);
      const com = [0, 1, 2].map((c) => {
        let m = 0;
        for (let i = 0; i < init.sources; i++) m += init.sourceMass * sys.pos[i * 3 + c];
        for (const h of init.halos) m += (h.haloMass + h.bulgeMass) * h.pos[c];
        return m / mass;
      });
      // sampled disks carry small random momentum; it is well below the orbital momenta
      expect(Math.hypot(...p) / mass, scenario).toBeLessThan(0.02);
      expect(Math.hypot(...com), scenario).toBeLessThan(0.2);
      expect(init.halos.length, scenario).toBeGreaterThanOrEqual(1);
    }
  });

  test('a parabolic encounter has zero orbital energy and reaches its pericentre', () => {
    const g = () => ({ ...generate({ scenario: 'spiral', seed: 1, stars: 64, sources: 16, softening: 0.1, structure: STRUCTURE }).galaxies[0].spec });
    const a = g(), b = g();
    encounter(a, b, 3, 20);
    const M = (x: typeof a) => x.diskMass + x.haloMass + x.bulgeMass;
    const mu = M(a) + M(b);
    const r = Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1]);
    const v = Math.hypot(b.vel[0] - a.vel[0], b.vel[1] - a.vel[1]);
    expect(r).toBeCloseTo(20, 6);
    expect(0.5 * v * v - mu / r).toBeCloseTo(0, 8);
    // angular momentum of a parabola: sqrt(2 mu rp)
    const L = (b.pos[0] - a.pos[0]) * (b.vel[1] - a.vel[1]) - (b.pos[1] - a.pos[1]) * (b.vel[0] - a.vel[0]);
    expect(L).toBeCloseTo(Math.sqrt(2 * mu * 3), 6);
  });
});

describe('settings and presets', () => {
  const resolved = PRESETS.map((p) => [p, resolvePreset(p)] as const);

  test('the defaults are valid and every leaf has a schema entry', () => {
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual([]);
    expect(new Set(leafPaths(DEFAULT_SETTINGS))).toEqual(new Set(Object.keys(SCHEMA)));
  });

  test('validation catches bad values and more sources than stars', () => {
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.sim.timeScale = 99;
    s.scenario = 'collapse' as never;
    s.sim.stars = 16384;
    s.sim.sources = 8192;
    expect(validateSettings(s).some((e) => e.startsWith('sim.timeScale'))).toBe(true);
    expect(validateSettings(s).some((e) => e.startsWith('scenario'))).toBe(true);
    s.sim.stars = 16384;
    s.sim.sources = 32768 as never;
    expect(validateSettings(s)).toContain('sim.sources: more sources than stars');
  });

  test('only physical settings restart the simulation', () => {
    const a = cloneSettings(DEFAULT_SETTINGS);
    const b = cloneSettings(DEFAULT_SETTINGS);
    b.camera.distance = 60;
    b.post.palette = 'iris';
    b.sim.timeScale = 3;
    expect(rebuildKey(a)).toBe(rebuildKey(b));
    b.galaxy.toomreQ = 2;
    expect(rebuildKey(a)).not.toBe(rebuildKey(b));
  });

  test('there are several presets with unique ids and names, and the first is the default', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(PRESETS.length);
    expect(PRESETS[0].id).toBe(DEFAULT_PRESET_ID);
    expect(resolvePreset(findPreset(DEFAULT_PRESET_ID))).toEqual(DEFAULT_SETTINGS);
    expect(findPreset('nope').id).toBe(DEFAULT_PRESET_ID);
  });

  test.each(resolved.map(([p, s]) => [p.id, s] as const))('%s resolves to valid settings', (_id, s) => {
    expect(validateSettings(s)).toEqual([]);
  });

  test('presets cover single spirals, bars, interactions, mergers and groups', () => {
    const scenarios = new Set(resolved.map(([, s]) => s.scenario));
    for (const sc of ['spiral', 'barred', 'flyby', 'merger', 'ring', 'group']) expect(scenarios.has(sc as never), sc).toBe(true);
    const modes = new Set(resolved.map(([, s]) => s.stars.colorMode));
    expect(modes.size).toBeGreaterThanOrEqual(3);
    expect(resolved.some(([, s]) => s.stars.trails > 0)).toBe(true);
  });

  test('the default is a merger that keeps evolving: it reseeds itself after a while', () => {
    expect(DEFAULT_SETTINGS.scenario).toBe('merger');
    expect(DEFAULT_SETTINGS.sim.cycle).toBeGreaterThan(60);
    expect(DEFAULT_SETTINGS.sim.stars).toBeGreaterThanOrEqual(65536);
  });

  test('every palette keeps a dark ground and warm cores', () => {
    for (const id of PALETTE_IDS) {
      const p = PALETTES[id];
      expect(luminance(p.background), id).toBeLessThan(0.005);
      expect(luminance(p.backgroundGlow), id).toBeLessThan(0.02);
      expect(luminance(p.dust), id).toBeLessThan(0.02);
      expect(luminance(p.core), id).toBeGreaterThan(0.2);
    }
  });

  test('star counts reach the hundreds of thousands', () => {
    expect(Math.max(...STAR_COUNTS)).toBeGreaterThanOrEqual(262144);
  });
});
