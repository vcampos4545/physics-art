import { describe, expect, test } from 'vitest';
import { luminance } from '../../src/lib/color';
import { leafPaths } from '../../src/lib/settings';
import {
  FEED_SPAN,
  HOMEOSTASIS,
  MAX_CELLS,
  MAX_SEEDS,
  MAX_SUBSTEPS,
  REGIMES,
  gridSize,
  initialHomeostasis,
  laplacianBound,
  rates,
  regulate,
  saddleNodeKill,
  seedLayout,
  stableStep,
  substeps,
} from '../../src/pieces/morphogenesis/model';
import { PALETTES, PALETTE_IDS } from '../../src/pieces/morphogenesis/palettes';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from '../../src/pieces/morphogenesis/presets';
import {
  COLOR_BY,
  DEFAULT_SETTINGS,
  FINISHES,
  FLOWS,
  LIMITS,
  type MorphSettings,
  SCHEMA,
  SEEDINGS,
  mergeSettings,
  validateSettings,
} from '../../src/pieces/morphogenesis/settings';

const stats = (tissue: number, activity = 1e-5) => ({ meanV: 0.1, varV: 0.01, tissue, activity });

describe('the model', () => {
  test('the known pattern-forming regimes sit just over the saddle-node line, the decaying ones far above it', () => {
    for (const name of ['mitosis', 'coral', 'maze', 'worms', 'spots', 'holes'] as const) {
      const r = REGIMES[name];
      const d = r.kill - saddleNodeKill(r.feed);
      expect(d, name).toBeGreaterThan(-0.002);
      expect(d, name).toBeLessThan(0.009);
    }
    expect(REGIMES.dying.kill - saddleNodeKill(REGIMES.dying.feed)).toBeGreaterThan(0.015);
  });

  test('the stable step keeps diffusion inside the explicit limit and never exceeds 1', () => {
    for (const d of [LIMITS.diffusion[0], 0.7, 1, LIMITS.diffusion[1]]) {
      for (const a of [0, 0.3, 0.6, LIMITS.anisotropy[1]]) {
        const dt = stableStep(d, a);
        expect(dt).toBeLessThanOrEqual(1);
        expect(dt * d * laplacianBound(a)).toBeLessThanOrEqual(1.7 + 1e-9);
      }
    }
    // the Laplacian bound is 1.6 isotropic and grows with anisotropy
    expect(laplacianBound(0)).toBeCloseTo(1.6, 12);
    expect(laplacianBound(1)).toBeCloseTo(2.4, 12);
  });

  test('a frame splits into equal stable substeps that add up to its time, or slows down past the cap', () => {
    for (const time of [0.5, 1, 7.3, 14, 40, 80]) {
      for (const a of [0, 0.85]) {
        const { count, dt } = substeps(time, 1.2, a);
        expect(count).toBeLessThanOrEqual(MAX_SUBSTEPS);
        expect(dt).toBeLessThanOrEqual(stableStep(1.2, a) + 1e-12);
        if (count < MAX_SUBSTEPS) expect(count * dt).toBeCloseTo(time, 9);
        else expect(count * dt).toBeLessThanOrEqual(time + 1e-9);
      }
    }
    expect(substeps(80, 1.2, 0.85).count).toBe(MAX_SUBSTEPS);
    expect(substeps(0, 1, 0)).toEqual({ count: 0, dt: 0 });
  });

  test('the grid follows the pattern scale and caps the number of cells', () => {
    expect(gridSize(1440, 900, 3.2)).toEqual([450, 281]);
    const [w, h] = gridSize(7680, 4320, 1);
    expect(w * h).toBeLessThanOrEqual(MAX_CELLS * 1.01);
    expect(w / h).toBeCloseTo(7680 / 4320, 2);
  });

  test('without variation the rates are the set ones; with it feed sweeps along the saddle-node slope', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { growth: { variation: 0 } });
    expect(rates(s, 0.7, -0.4)).toEqual({ feed: s.reaction.feed, kill: s.reaction.kill });
    const v = mergeSettings(DEFAULT_SETTINGS, { growth: { variation: 1 } });
    const hi = rates(v, 1, 0), lo = rates(v, -1, 0);
    expect(hi.feed - lo.feed).toBeCloseTo(2 * FEED_SPAN, 9);
    // the distance to the saddle-node line changes much less than kill itself
    const off = (r: { feed: number; kill: number }) => r.kill - saddleNodeKill(r.feed);
    expect(Math.abs(off(hi) - off(lo))).toBeLessThan(0.25 * Math.abs(hi.kill - lo.kill));
  });

  test('seeds are deterministic for a seed, inside the grid and spread apart', () => {
    for (const mode of ['seeds', 'scatter'] as const) {
      const s = mergeSettings(DEFAULT_SETTINGS, { seeding: { mode, count: 12 } });
      const a = seedLayout(s, 400, 250), b = seedLayout(s, 400, 250);
      expect(a).toEqual(b);
      expect(a.length).toBeGreaterThan(0);
      expect(a.length).toBeLessThanOrEqual(MAX_SEEDS);
      for (const d of a) {
        expect(d.x).toBeGreaterThan(0);
        expect(d.x).toBeLessThan(400);
        expect(d.y).toBeGreaterThan(0);
        expect(d.y).toBeLessThan(250);
      }
      expect(seedLayout({ ...s, seed: s.seed + 1 }, 400, 250)).not.toEqual(a);
    }
    const spread = seedLayout(mergeSettings(DEFAULT_SETTINGS, { seeding: { mode: 'seeds', count: 9 } }), 400, 250);
    let closest = Infinity;
    for (const p of spread) for (const q of spread) if (p !== q) closest = Math.min(closest, Math.hypot(p.x - q.x, p.y - q.y));
    expect(closest).toBeGreaterThan(30);
    expect(seedLayout(mergeSettings(DEFAULT_SETTINGS, { seeding: { mode: 'ring' } }), 400, 250)).toEqual([]);
  });
});

describe('homeostasis', () => {
  test('too little tissue lowers the kill rate, too much raises it, inside the band it relaxes to zero', () => {
    const low = initialHomeostasis();
    regulate(low, stats(0.02), 2000);
    regulate(low, stats(0.02), 2000);
    expect(low.killOffset).toBeLessThan(0);
    // first seeds that are still spreading are left alone
    const spreading = initialHomeostasis();
    for (const t of [0.001, 0.003, 0.01, 0.03]) regulate(spreading, stats(t), 400);
    expect(spreading.killOffset).toBe(0);
    const high = initialHomeostasis();
    regulate(high, stats(0.95), 2000);
    expect(high.killOffset).toBeGreaterThan(0);
    const mid = { ...initialHomeostasis(), killOffset: 0.002 };
    regulate(mid, stats(0.4), HOMEOSTASIS.relax);
    expect(mid.killOffset).toBeCloseTo(0.002 / Math.E, 9);
  });

  test('it moves slowly, and never past its limit', () => {
    const h = initialHomeostasis();
    regulate(h, stats(0), 400);
    regulate(h, stats(0), 400);
    // two measurement intervals move kill by well under a thousandth
    expect(Math.abs(h.killOffset)).toBeLessThan(4e-4);
    for (let i = 0; i < 1000; i++) regulate(h, stats(0), 400);
    expect(h.killOffset).toBe(-HOMEOSTASIS.maxOffset);
  });

  test('an empty canvas is reseeded, at most once per interval', () => {
    const h = initialHomeostasis();
    let plants = 0;
    for (let t = 0; t < 3 * HOMEOSTASIS.rescueEvery; t += 400) if (regulate(h, stats(0), 400)) plants++;
    expect(plants).toBeGreaterThanOrEqual(2);
    expect(plants).toBeLessThanOrEqual(3);
    const alive = initialHomeostasis();
    for (let t = 0; t < 3 * HOMEOSTASIS.rescueEvery; t += 400) expect(regulate(alive, stats(0.3), 400)).toBe(false);
  });

  test('a frozen pattern drifts faster until it moves again', () => {
    const h = initialHomeostasis();
    for (let i = 0; i < 100; i++) regulate(h, stats(0.4, 0), 400);
    expect(h.drift).toBeGreaterThan(0.9 * HOMEOSTASIS.maxDrift);
    for (let i = 0; i < 100; i++) regulate(h, stats(0.4, 1e-4), 400);
    expect(h.drift).toBeLessThan(0.1);
  });
});

describe('settings and presets', () => {
  test('the schema covers every leaf and the defaults are valid', () => {
    expect(leafPaths(DEFAULT_SETTINGS).sort()).toEqual(Object.keys(SCHEMA).sort());
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual([]);
  });

  test('the step shader is tested at the ends of the panel ranges', () => {
    for (const [key, path] of [['feed', 'reaction.feed'], ['kill', 'reaction.kill'], ['diffusion', 'reaction.diffusion'], ['ratio', 'reaction.ratio'], ['anisotropy', 'flow.anisotropy']] as const) {
      const spec = SCHEMA[path] as { min: number; max: number };
      expect([spec.min, spec.max], key).toEqual([...LIMITS[key]]);
    }
  });

  test('bad settings are reported', () => {
    const bad = mergeSettings(DEFAULT_SETTINGS, { reaction: { feed: 0.5 }, material: { finish: 'chrome' as never }, seeding: { count: 2.5 } });
    const errors = validateSettings(bad);
    expect(errors.some((e) => e.startsWith('reaction.feed'))).toBe(true);
    expect(errors.some((e) => e.startsWith('material.finish'))).toBe(true);
    expect(errors.some((e) => e.startsWith('seeding.count'))).toBe(true);
    const extra = { ...DEFAULT_SETTINGS, extra: 1 } as MorphSettings;
    expect(validateSettings(extra)).toContain('extra: not in schema');
  });

  test('every preset is valid, with a unique id, a name and a description', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(PRESETS.length);
    for (const p of PRESETS) {
      expect(p.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(p.description.length, p.id).toBeGreaterThan(30);
      expect(validateSettings(resolvePreset(p)), p.id).toEqual([]);
    }
  });

  test('Nacre is the default, keeps itself alive and varies across the canvas; unknown ids fall back to it', () => {
    expect(DEFAULT_PRESET_ID).toBe('nacre');
    expect(PRESETS[0].id).toBe('nacre');
    expect(findPreset('nope').id).toBe('nacre');
    expect(findPreset(null).id).toBe('nacre');
    const s = resolvePreset(findPreset('nacre'));
    expect(s.growth.homeostasis).toBe(true);
    expect(s.growth.variation).toBeGreaterThan(0.3);
    expect(s.growth.drift).toBeGreaterThan(0);
    expect(s.growth.clearings).toBeGreaterThan(0);
    expect(s.seeding.mode).toBe('seeds');
  });

  test('the presets look different from each other', () => {
    const all = PRESETS.map((p) => resolvePreset(p));
    // each has its own palette and its own rates
    expect(new Set(all.map((s) => s.material.palette)).size).toBe(all.length);
    expect(new Set(all.map((s) => `${s.reaction.feed}/${s.reaction.kill}`)).size).toBe(all.length);
    // and between them they use every finish, flow field, colouring and start
    for (const [list, pick] of [
      [FINISHES, (s: MorphSettings) => s.material.finish],
      [FLOWS, (s: MorphSettings) => s.flow.field],
      [COLOR_BY, (s: MorphSettings) => s.material.colorBy],
      [SEEDINGS, (s: MorphSettings) => s.seeding.mode],
    ] as const) {
      expect(new Set(all.map(pick as (s: MorphSettings) => string))).toEqual(new Set(list));
    }
    // some are strongly anisotropic, some grow back through clearings
    expect(all.some((s) => s.flow.anisotropy > 0.7)).toBe(true);
    expect(all.some((s) => s.growth.clearings > 0.25)).toBe(true);
  });

  test('every palette is complete and dark, and brightens up its ramp', () => {
    for (const id of PALETTE_IDS) {
      const p = PALETTES[id];
      expect(p.name.length).toBeGreaterThan(0);
      expect(luminance(p.ground), id).toBeLessThan(0.006);
      const [a, b, c] = p.ramp.map(luminance);
      expect(a, id).toBeLessThan(b);
      expect(b, id).toBeLessThan(c);
      expect(luminance(p.edge), id).toBeGreaterThan(b);
    }
  });
});
