import { describe, expect, test } from 'vitest';
import { luminance } from '../../src/lib/color';
import { leafPaths } from '../../src/lib/settings';
import { MAX_EMITTERS, buildFrame } from '../../src/pieces/interference/arrays';
import { buildMedium, cellCenter, slitWallX } from '../../src/pieces/interference/medium';
import { PALETTES, PALETTE_IDS } from '../../src/pieces/interference/palettes';
import {
  CFL_LIMIT,
  type Emitter,
  TAU,
  type WaveGrid,
  arrayFactor,
  elementWeights,
  farField,
  fieldAt,
  lobes,
  numericalSpeed,
  spreading,
  steeringAngle,
  steeringLag,
  waveEnergy,
  waveStep,
} from '../../src/pieces/interference/physics';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from '../../src/pieces/interference/presets';
import {
  DEFAULT_SETTINGS,
  type InterferenceSettings,
  MEDIA,
  SCENES,
  SCHEMA,
  mergeSettings,
  validateSettings,
} from '../../src/pieces/interference/settings';

const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
const uniform = (n: number) => Array.from({ length: n }, () => 1);

describe('beam steering', () => {
  test('the far-field peak lands where sin θ = Δφ / (k d)', () => {
    for (const n of [8, 16, 33]) {
      for (const dOverLambda of [0.25, 0.5]) {
        const kd = TAU * dOverLambda;
        for (const dphi of [-1.2, -0.4, 0, 0.7, 1.3]) {
          if (Math.abs(dphi) > kd) continue;
          const expected = Math.asin(dphi / kd);
          const peak = lobes((th) => arrayFactor(th, kd, dphi, uniform(n)))[0];
          expect(Math.abs(peak.theta - expected), `n=${n} d=${dOverLambda} dphi=${dphi}`).toBeLessThan(1e-3);
          expect(steeringAngle(kd, dphi)).toBeCloseTo(expected, 12);
        }
      }
    }
  });

  test('steeringLag is the inverse of steeringAngle; a lag beyond kd has no beam', () => {
    const kd = TAU * 0.5;
    for (const th of [-1.1, -0.3, 0, 0.5, 1.4]) expect(steeringAngle(kd, steeringLag(kd, th))).toBeCloseTo(th, 12);
    expect(steeringAngle(kd, kd * 1.01)).toBeNull();
  });

  test("the piece's own arrays point their beam at the steering angle", () => {
    for (const steerDeg of [-40, -15, 0, 25, 55]) {
      const s = mergeSettings(DEFAULT_SETTINGS, {
        scene: 'single',
        waves: { chord: 'unison' },
        array: { elements: 24, spacing: 0.5, taper: 0, steer: steerDeg, sweep: 0, focus: 0, breathe: 0, orbit: 0 },
      });
      const f = buildFrame({ settings: s, time: 0, aspect: 1.6 });
      const arr = f.arrays[0];
      const k = f.bands[0].k;
      const pattern = (th: number) =>
        farField(f.emitters, [arr.normal[0] * Math.cos(th) + arr.axis[0] * Math.sin(th), arr.normal[1] * Math.cos(th) + arr.axis[1] * Math.sin(th)], k);
      const peak = lobes(pattern)[0];
      expect(Math.abs(deg(peak.theta) - steerDeg), `steer ${steerDeg}`).toBeLessThan(0.05);
      // neighbouring elements differ in phase by k d sin θ
      const lag = arr.emitters[0].phase - arr.emitters[1].phase;
      expect(lag).toBeCloseTo(steeringLag(k * 0.5 * f.wavelength, rad(steerDeg)), 9);
    }
  });

  test('focusing phases bring every element in phase at the focal point', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, {
      scene: 'single',
      waves: { chord: 'unison' },
      array: { elements: 20, spacing: 0.7, taper: 0, steer: 20, sweep: 0, focus: 0.6, breathe: 0, orbit: 0 },
    });
    const f = buildFrame({ settings: s, time: 0, aspect: 1.6 });
    const k = f.bands[0].k;
    const [fx, fy] = f.arrays[0].focus!;
    const phases = f.emitters.map((e) => {
      const p = e.phase - k * Math.hypot(fx - e.x, fy - e.y);
      return Math.atan2(Math.sin(p), Math.cos(p));
    });
    for (const p of phases) expect(Math.abs(p - phases[0])).toBeLessThan(1e-9);
    // and the intensity there is the coherent sum
    const a = fieldAt(f.emitters, fx, fy, k);
    const coherent = f.emitters.reduce((sum, e) => sum + e.amp * spreading(Math.hypot(fx - e.x, fy - e.y), k), 0);
    expect(Math.hypot(a[0], a[1]) / coherent).toBeGreaterThan(0.999999);
  });
});

describe('lobes', () => {
  test('no grating lobe while the spacing is at most λ/2, at any steering angle', () => {
    const n = 16;
    for (const dOverLambda of [0.3, 0.45, 0.5]) {
      const kd = TAU * dOverLambda;
      for (const steer of [0, 20, 40, 60]) {
        const l = lobes((th) => arrayFactor(th, kd, steeringLag(kd, rad(steer)), uniform(n)));
        expect(l[1].db, `d=${dOverLambda}λ steer ${steer}°`).toBeLessThan(-10);
      }
    }
  });

  test('past λ/2 a grating lobe as strong as the main beam appears where sin θ = sin θ₀ − λ/d', () => {
    const n = 16;
    const cases = [
      { d: 0.8, steer: 30 },
      { d: 1.0, steer: 10 },
      { d: 0.6, steer: 60 },
      { d: 1.5, steer: 0 },
    ];
    for (const { d, steer } of cases) {
      const kd = TAU * d;
      const l = lobes((th) => arrayFactor(th, kd, steeringLag(kd, rad(steer)), uniform(n)));
      const s0 = Math.sin(rad(steer));
      const expected = Math.asin(s0 - 1 / d);
      const grating = l.find((x) => Math.abs(x.theta - expected) < 0.01);
      expect(grating, `d=${d}λ steer ${steer}°`).toBeDefined();
      expect(grating!.db).toBeGreaterThan(-1);
    }
    // the threshold: at 60° a grating lobe enters the visible region once d > λ / (1 + sin 60°) ≈ 0.536 λ
    const at60 = (d: number) => lobes((th) => arrayFactor(th, TAU * d, steeringLag(TAU * d, rad(60)), uniform(16)))[1].db;
    expect(at60(0.5)).toBeLessThan(-10);
    expect(at60(0.62)).toBeGreaterThan(-3);
  });

  test('a uniform array has its first side lobes near −13 dB, and a taper lowers them', () => {
    for (const n of [16, 32, 64]) {
      const l = lobes((th) => arrayFactor(th, Math.PI, 0, uniform(n)));
      // the limit for a large uniform array is −13.26 dB
      expect(l[1].db, `n=${n}`).toBeGreaterThan(-13.6);
      expect(l[1].db, `n=${n}`).toBeLessThan(-12.9);
      expect(Math.abs(l[1].theta + l[2].theta)).toBeLessThan(1e-3); // symmetric pair
    }
    expect(lobes((th) => arrayFactor(th, Math.PI, 0, uniform(64)))[1].db).toBeCloseTo(-13.26, 1);
    const hann = lobes((th) => arrayFactor(th, Math.PI, 0, elementWeights(32, 1)))[1].db;
    const half = lobes((th) => arrayFactor(th, Math.PI, 0, elementWeights(32, 0.5)))[1].db;
    expect(hann).toBeLessThan(-28);
    expect(half).toBeLessThan(-16);
    expect(half).toBeGreaterThan(hann);
  });
});

describe('superposition', () => {
  test('two in-phase sources cancel where their paths differ by half a wavelength, and add where they differ by one', () => {
    const lambda = 0.03;
    const k = TAU / lambda;
    const sep = 3 * lambda;
    const pair: Emitter[] = [
      { x: -sep / 2, y: 0, phase: 0, amp: 1 },
      { x: sep / 2, y: 0, phase: 0, amp: 1 },
    ];
    // points on the hyperbola r1 − r2 = Δ, far from the pair
    const onHyperbola = (delta: number, y: number): [number, number] => {
      const a = delta / 2, c = sep / 2, b2 = c * c - a * a;
      return [a * Math.sqrt(1 + (y * y) / b2), y];
    };
    for (const y of [0.4, 0.8, 1.6]) {
      for (const order of [0.5, 1.5, 2.5]) {
        const [x, yy] = onHyperbola(order * lambda, y);
        const r1 = Math.hypot(x + sep / 2, yy), r2 = Math.hypot(x - sep / 2, yy);
        expect(r1 - r2).toBeCloseTo(order * lambda, 12);
        const a = fieldAt(pair, x, yy, k);
        const scale = spreading(r1, k) + spreading(r2, k);
        // what is left is only the slight difference in spreading between the two paths
        const left = Math.abs(spreading(r1, k) - spreading(r2, k)) / scale;
        expect(Math.hypot(a[0], a[1]) / scale, `Δ=${order}λ y=${y}`).toBeCloseTo(left, 9);
        expect(Math.hypot(a[0], a[1]) / scale).toBeLessThan(0.03);
      }
      const [x, yy] = onHyperbola(lambda, y);
      const a = fieldAt(pair, x, yy, k);
      const scale = spreading(Math.hypot(x + sep / 2, yy), k) + spreading(Math.hypot(x - sep / 2, yy), k);
      expect(Math.hypot(a[0], a[1]) / scale).toBeGreaterThan(0.9999);
    }
  });

  test('the field falls off like a cylindrical wave, √(λ / r) far from a source', () => {
    const k = TAU / 0.03;
    for (const r of [0.5, 1, 2]) {
      const ratio = spreading(r, k) / Math.sqrt(0.03 / r);
      expect(ratio).toBeLessThan(1);
      expect(ratio).toBeGreaterThan(1 - 0.03 / r);
    }
    expect(spreading(0, k)).toBe(1);
  });
});

describe('wave equation (CPU reference of the GPU step)', () => {
  const grid = (nx: number, ny: number, init: (i: number, j: number) => number): WaveGrid => {
    const u = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) u[j * nx + i] = init(i, j);
    return { nx, ny, u, prev: u.slice(), c2: new Float32Array(nx * ny).fill(1), damp: new Float32Array(nx * ny) };
  };
  const bump = (i: number, j: number) => Math.exp(-((i - 32) ** 2 + (j - 32) ** 2) / 8);

  test('stable just under the CFL limit 1/√2 (energy conserved), unstable just over it', () => {
    const stable = grid(64, 64, bump);
    const e0 = waveEnergy(stable, 0.7);
    for (let s = 0; s < 3000; s++) waveStep(stable, 0.7);
    expect(Math.abs(waveEnergy(stable, 0.7) - e0) / e0).toBeLessThan(1e-3);
    expect(Math.max(...stable.u.map(Math.abs))).toBeLessThan(1);

    const unstable = grid(64, 64, bump);
    for (let s = 0; s < 600; s++) waveStep(unstable, CFL_LIMIT * 1.04);
    // it grows without bound (past float range, to NaN)
    const peak = Math.max(...unstable.u.map(Math.abs));
    expect(peak < 1e3).toBe(false);
  });

  test('numerical phase speed is within 1% of c at 16 cells per wavelength', () => {
    expect(numericalSpeed(16, 0.5)).toBeGreaterThan(0.99);
    expect(numericalSpeed(16, 0.5)).toBeLessThan(1);
    // the scheme is exact along an axis at the CFL limit of 1D (C = 1)
    expect(numericalSpeed(16, 1)).toBeCloseTo(1, 9);
  });
});

describe('arrays over time', () => {
  test('every scene stays within the emitter budget at the largest settings', () => {
    for (const scene of SCENES) {
      const s = mergeSettings(DEFAULT_SETTINGS, { scene, array: { elements: 64, breathe: 1 }, waves: { chord: 'unison' } });
      for (const t of [0, 13, 101]) {
        const f = buildFrame({ settings: s, time: t, aspect: 2, extras: Array.from({ length: 8 }, () => [0, 0] as [number, number]) });
        expect(f.emitters.length).toBeLessThanOrEqual(MAX_EMITTERS);
        for (const e of f.emitters) expect(Number.isFinite(e.x + e.y + e.phase + e.amp)).toBe(true);
      }
    }
  });

  test('the arrays drift smoothly: the field at a point changes little from one frame to the next', () => {
    for (const scene of SCENES) {
      const s = mergeSettings(DEFAULT_SETTINGS, { scene, waves: { chord: 'unison' } });
      let last: [number, number] | null = null;
      let worst = 0;
      for (let t = 0; t < 120; t += 1 / 30) {
        const f = buildFrame({ settings: s, time: t, aspect: 1.6 });
        const total = f.emitters.reduce((sum, e) => sum + e.amp, 0);
        const a = fieldAt(f.emitters, 0.1, 0.05, f.bands[0].k);
        const now: [number, number] = [a[0] / total, a[1] / total];
        if (last) worst = Math.max(worst, Math.hypot(now[0] - last[0], now[1] - last[1]));
        last = now;
      }
      expect(worst, scene).toBeLessThan(0.05);
    }
  });

  test('a fractional element count fades the last element in', () => {
    expect(elementWeights(8, 0)).toEqual(uniform(8));
    const w = elementWeights(8.25, 0);
    expect(w.length).toBe(9);
    expect(w[8]).toBeCloseTo(0.25, 12);
    expect(elementWeights(8.0001, 0)[8]).toBeLessThan(0.001);
  });

  test('in unison every array shares one band; otherwise each array is its own band', () => {
    const unison = buildFrame({ settings: mergeSettings(DEFAULT_SETTINGS, { waves: { chord: 'unison' } }), time: 0, aspect: 1.6 });
    expect(unison.bands.length).toBe(1);
    const triad = buildFrame({ settings: DEFAULT_SETTINGS, time: 0, aspect: 1.6 });
    expect(triad.bands.map((b) => b.ratio)).toEqual([1, 1.25, 1.5]);
    expect(triad.bands.map((b) => b.k / triad.bands[0].k)).toEqual([1, 1.25, 1.5]);
  });
});

describe('medium', () => {
  const m = DEFAULT_SETTINGS.medium;

  test('the slit wall is solid except for the slits, which are as wide as asked', () => {
    const nx = 800, ny = 500, lambda = 0.036;
    const g = buildMedium('slits', nx, ny, lambda, { ...m, slits: 2, slitWidth: 1.2, slitGap: 5 });
    const i = Math.round(slitWallX(nx / ny) * ny + nx / 2 - 0.5);
    const column = Array.from({ length: ny }, (_, j) => g.data[(j * nx + i) * 4]);
    const runs: number[] = [];
    let run = 0;
    for (const c of column) {
      if (c > 0) run++;
      else if (run) {
        runs.push(run);
        run = 0;
      }
    }
    // two openings of 1.2 λ each, the edges' sponge rows aside
    const openings = runs.filter((r) => r < ny / 4);
    expect(openings.length).toBe(2);
    for (const r of openings) expect(Math.abs(r / ny - 1.2 * lambda)).toBeLessThan(2 / ny);
  });

  test('the cavity has walls and no sponge; open edges absorb; the lens is slow glass', () => {
    const cav = buildMedium('cavity', 320, 200, 0.04, m);
    expect(cav.data[0]).toBe(0);
    expect(cav.data[(100 * 320 + 160) * 4]).toBe(1);
    expect(Math.max(...Array.from({ length: 320 * 200 }, (_, k) => cav.data[k * 4 + 1]))).toBe(0);
    const open = buildMedium('open', 320, 200, 0.04, m);
    expect(open.data[1]).toBeGreaterThan(0.05);
    expect(open.data[(100 * 320 + 160) * 4 + 1]).toBe(0);
    const lens = buildMedium('lens', 320, 200, 0.04, m);
    expect(lens.data[(100 * 320 + 160) * 4]).toBeCloseTo(1 / 1.55 ** 2, 6);
    const [x, y] = cellCenter(160, 100, 320, 200);
    expect(Math.hypot(x, y)).toBeLessThan(0.01);
  });
});

describe('settings and presets', () => {
  test('the schema covers every leaf of the settings', () => {
    expect(new Set(leafPaths(DEFAULT_SETTINGS))).toEqual(new Set(Object.keys(SCHEMA)));
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual([]);
  });

  test('validation catches values out of range and unknown choices', () => {
    const bad = mergeSettings(DEFAULT_SETTINGS, { array: { spacing: 9 }, scene: 'nowhere' as InterferenceSettings['scene'] });
    const errors = validateSettings(bad);
    expect(errors.some((e) => e.startsWith('array.spacing'))).toBe(true);
    expect(errors.some((e) => e.startsWith('scene'))).toBe(true);
    expect(validateSettings(mergeSettings(DEFAULT_SETTINGS, { array: { elements: 7.5 } }))).toContain('array.elements: not a whole number');
  });

  test('every preset resolves to valid settings with a dark ground; ids are unique and the number keys reach them all', () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(PRESETS.length).toBeLessThanOrEqual(9);
    expect(PRESETS[0].id).toBe(DEFAULT_PRESET_ID);
    expect(findPreset('no-such').id).toBe(DEFAULT_PRESET_ID);
    for (const p of PRESETS) {
      const s = resolvePreset(p);
      expect(validateSettings(s), p.id).toEqual([]);
      expect(luminance(PALETTES[s.post.palette].background), p.id).toBeLessThan(0.01);
      expect(p.description.length).toBeGreaterThan(40);
    }
  });

  test('the presets show both solvers, every medium and every scene', () => {
    const all = PRESETS.map(resolvePreset);
    expect(new Set(all.map((s) => s.solver))).toEqual(new Set(['analytic', 'wave']));
    const media = new Set(all.filter((s) => s.solver === 'wave').map((s) => s.medium.walls));
    for (const m of MEDIA.filter((x) => x !== 'open')) expect(media.has(m), m).toBe(true);
    const scenes = new Set(all.map((s) => s.scene));
    for (const sc of SCENES) expect(scenes.has(sc), sc).toBe(true);
  });

  test('every palette is complete, with a dark ground and bright bands', () => {
    for (const id of PALETTE_IDS) {
      const p = PALETTES[id];
      expect(luminance(p.background), id).toBeLessThan(0.01);
      expect(p.bands.length).toBe(3);
      expect(p.phase.length).toBe(3);
      for (const c of [...p.bands, ...p.phase]) expect(luminance(c), `${id} ${c}`).toBeGreaterThan(0.1);
    }
  });
});
