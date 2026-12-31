import { afterAll, describe, expect, test } from 'vitest';
import { REGIMES, laplacianBound, stableStep } from '../../src/pieces/morphogenesis/model';
import { DEFAULT_PRESET_ID, findPreset, resolvePreset } from '../../src/pieces/morphogenesis/presets';
import { DEFAULT_SETTINGS, LIMITS, type MorphSettings, SCHEMA, mergeSettings } from '../../src/pieces/morphogenesis/settings';
import { MorphSim } from '../../src/pieces/morphogenesis/sim';
import { makeGL } from './helpers';

const sims: MorphSim[] = [];
function sim(w: number, h: number): MorphSim {
  const { gl, caps } = makeGL();
  if (!caps.floatRender) throw new Error('tests need EXT_color_buffer_float');
  const s = new MorphSim(gl, caps, w, h);
  sims.push(s);
  return s;
}
afterAll(() => sims.forEach((s) => s.dispose()));

/** Fixed rates everywhere: no variation, clearings, scale variation or controller. */
function uniform(feed: number, kill: number, patch: Partial<MorphSettings['flow']> = {}): MorphSettings {
  return mergeSettings(DEFAULT_SETTINGS, {
    reaction: { feed, kill },
    growth: { variation: 0, clearings: 0, scaleVariation: 0, homeostasis: false },
    flow: { anisotropy: 0, ...patch },
  });
}

/** One disc of activator in the middle of an empty grid. */
function seedSpot(m: MorphSim, s: MorphSettings, r = 6): void {
  m.reset({ ...s, seeding: { ...s.seeding, mode: 'seeds', count: 1 } });
  m.plant(s, 0, [{ x: m.width / 2, y: m.height / 2, r }]);
}

/** Mean grid-scale roughness of u: how far each cell sits from the mean of its four neighbours. */
function roughness(st: Float32Array, w: number, h: number): number {
  let sum = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const u = (dx: number, dy: number) => st[((y + dy) * w + x + dx) * 4];
      sum += Math.abs(u(0, 0) - 0.25 * (u(1, 0) + u(-1, 0) + u(0, 1) + u(0, -1)));
    }
  }
  return sum / ((w - 2) * (h - 2));
}

function tissue(state: Float32Array): number {
  let n = 0;
  for (let i = 1; i < state.length; i += 4) if (state[i] > 0.12) n++;
  return n / (state.length / 4);
}

describe('the Gray-Scott step', () => {
  test('the uniform state with no activator stays exactly unchanged, whatever the fields', () => {
    const m = sim(96, 64);
    const s = resolvePreset(findPreset(DEFAULT_PRESET_ID));
    s.flow.anisotropy = 0.8;
    m.reset(s);
    const rest = new Float32Array(96 * 64 * 4);
    for (let i = 0; i < rest.length; i += 4) rest[i] = 1;
    m.state.read.upload(rest);
    for (let i = 0; i < 20; i++) m.advance(s, 20);
    expect(m.time).toBeGreaterThan(399);
    expect(Array.from(m.readState())).toEqual(Array.from(rest));
  });

  test.each([
    ['mitosis', REGIMES.mitosis],
    ['coral', REGIMES.coral],
    ['maze', REGIMES.maze],
    ['spots', REGIMES.spots],
  ] as const)('a seeded spot grows with pattern-forming rates (%s)', (_name, r) => {
    const m = sim(128, 128);
    const s = uniform(r.feed, r.kill);
    seedSpot(m, s);
    const before = tissue(m.readState());
    m.run(s, 4000, 20);
    const after = tissue(m.readState());
    expect(before).toBeGreaterThan(0.005);
    expect(after).toBeGreaterThan(3 * before);
  });

  test.each([
    ['dying', REGIMES.dying],
    ['starving', REGIMES.starving],
  ] as const)('a seeded spot dies with decaying rates (%s)', (_name, r) => {
    const m = sim(128, 128);
    const s = uniform(r.feed, r.kill);
    seedSpot(m, s);
    m.run(s, 6000, 20);
    const state = m.readState();
    let maxV = 0;
    for (let i = 1; i < state.length; i += 4) maxV = Math.max(maxV, state[i]);
    expect(maxV).toBeLessThan(1e-3);
  });

  test('anisotropic diffusion combs the stripes along the flow', () => {
    // diffusion acts mostly along the flow, so the pattern varies slowly along it and fast across it
    const m = sim(128, 128);
    const s = uniform(REGIMES.maze.feed, REGIMES.maze.kill, { anisotropy: 0.85, field: 'parallel', turn: 0 });
    m.reset({ ...s, seeding: { ...s.seeding, mode: 'field' } });
    m.run(s, 8000, 20);
    const st = m.readState();
    const par = m.params.readRGBA();
    let cos = 0, sin = 0;
    for (let i = 3; i < par.length; i += 4) {
      cos += Math.cos(2 * par[i]);
      sin += Math.sin(2 * par[i]);
    }
    const angle = 0.5 * Math.atan2(sin, cos);
    const [fx, fy] = [Math.cos(angle), Math.sin(angle)];
    // mean squared derivative of v along the flow and across it
    let along = 0, across = 0;
    for (let y = 1; y < 127; y++) {
      for (let x = 1; x < 127; x++) {
        const v = (dx: number, dy: number) => st[((y + dy) * 128 + x + dx) * 4 + 1];
        const gx = (v(1, 0) - v(-1, 0)) / 2, gy = (v(0, 1) - v(0, -1)) / 2;
        along += (gx * fx + gy * fy) ** 2;
        across += (-gx * fy + gy * fx) ** 2;
      }
    }
    expect(across).toBeGreaterThan(3 * along);
  });
});

describe('stability', () => {
  const extremes: Array<[string, Partial<MorphSettings['reaction']>, number]> = [];
  for (const feed of LIMITS.feed) {
    for (const kill of LIMITS.kill) {
      extremes.push([`F ${feed} k ${kill} fast diffusion, anisotropic`, { feed, kill, diffusion: LIMITS.diffusion[1], ratio: LIMITS.ratio[0] }, LIMITS.anisotropy[1]]);
      extremes.push([`F ${feed} k ${kill} slow diffusion, even ratio`, { feed, kill, diffusion: LIMITS.diffusion[0], ratio: LIMITS.ratio[1] }, 0]);
    }
  }
  extremes.push(['maze at the largest diffusion and anisotropy', { ...REGIMES.maze, diffusion: LIMITS.diffusion[1], ratio: LIMITS.ratio[1] }, LIMITS.anisotropy[1]]);

  test.each(extremes)('values stay finite and bounded, with no grid-scale ringing: %s', (_name, reaction, anisotropy) => {
    const m = sim(64, 48);
    const s = mergeSettings(DEFAULT_SETTINGS, {
      reaction,
      growth: { variation: 1, clearings: 1, scaleVariation: 1, speed: (SCHEMA['growth.speed'] as { max: number }).max },
      flow: { anisotropy },
      seeding: { mode: 'field' },
    });
    m.reset(s);
    m.run(s, 20000, 40);
    const st = m.readState();
    for (let i = 0; i < st.length; i += 4) {
      for (let c = 0; c < 4; c++) expect(Number.isFinite(st[i + c])).toBe(true);
      expect(st[i]).toBeGreaterThanOrEqual(0);
      expect(st[i]).toBeLessThanOrEqual(1);
      expect(st[i + 1]).toBeGreaterThanOrEqual(0);
      expect(st[i + 1]).toBeLessThanOrEqual(1);
      expect(st[i + 2]).toBeGreaterThanOrEqual(0);
      expect(st[i + 3]).toBeGreaterThanOrEqual(0);
    }
    // no grid-scale ringing, which is the first sign of an unstable step
    expect(roughness(st, 64, 48)).toBeLessThan(0.02);
    expect(stableStep(s.reaction.diffusion, anisotropy)).toBeLessThanOrEqual(1);
  });

  test('just past the explicit limit the grid rings, which the stable step avoids', () => {
    const s = uniform(REGIMES.maze.feed, REGIMES.maze.kill, { anisotropy: 0.6, field: 'parallel', turn: 0 });
    const ringing = (dt: number) => {
      const m = sim(64, 48);
      m.reset({ ...s, seeding: { ...s.seeding, mode: 'field' } });
      m.updateParams(s);
      for (let i = 0; i < 40; i++) m.step(s, dt, 50);
      return roughness(m.readState(), 64, 48);
    };
    const limit = 2 / (s.reaction.diffusion * laplacianBound(0.6));
    const stable = ringing(stableStep(s.reaction.diffusion, 0.6));
    expect(stable).toBeLessThan(0.02);
    // the bound is tight: 5% past it the grid rings
    expect(ringing(1.05 * limit)).toBeGreaterThan(10 * stable);
  });
});

describe('the default preset', () => {
  test('is deterministic for a seed, controller included', () => {
    const s = resolvePreset(findPreset(DEFAULT_PRESET_ID));
    const run = (seed: number) => {
      const m = sim(160, 100);
      const t = { ...s, seed };
      m.reset(t);
      m.run(t, 6000, s.growth.speed);
      return m.readState();
    };
    const a = run(s.seed), b = run(s.seed), c = run(s.seed + 1);
    expect(a.every((v, i) => v === b[i])).toBe(true);
    let differ = 0;
    for (let i = 1; i < a.length; i += 4) if (Math.abs(a[i] - c[i]) > 0.05) differ++;
    expect(differ / (a.length / 4)).toBeGreaterThan(0.05);
  });

  test('is still changing, and neither dead nor saturated, after ten minutes', { timeout: 240_000 }, () => {
    const s = resolvePreset(findPreset(DEFAULT_PRESET_ID));
    // a 1440 x 900 canvas at the default pattern scale
    const m = sim(Math.round(1440 / s.growth.scale), Math.round(900 / s.growth.scale));
    m.reset(s);
    const minute = 60 * 60 * s.growth.speed;
    const samples: Array<{ state: Float32Array; tissue: number; varV: number }> = [];
    for (let i = 1; i <= 10; i++) {
      m.run(s, minute, s.growth.speed);
      const st = m.measure();
      samples.push({ state: m.readState(), tissue: st.tissue, varV: st.varV });
    }
    for (const [i, x] of samples.entries()) {
      if (i < 1) continue;
      // tissue covers a real share of the canvas, and v is far from uniform
      expect(x.tissue, `minute ${i + 1}`).toBeGreaterThan(0.1);
      expect(x.tissue, `minute ${i + 1}`).toBeLessThan(0.85);
      expect(x.varV, `minute ${i + 1}`).toBeGreaterThan(0.005);
    }
    // every minute, a good share of the canvas has changed
    for (let i = 6; i < samples.length; i++) {
      const [a, b] = [samples[i - 1].state, samples[i].state];
      let changed = 0;
      for (let k = 1; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) > 0.08) changed++;
      expect(changed / (a.length / 4), `minute ${i} to ${i + 1}`).toBeGreaterThan(0.1);
    }
  });
});
