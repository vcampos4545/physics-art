import { describe, expect, test } from 'vitest';
import { luminance } from '../../src/lib/color';
import { createNoise3D, noisePermutation } from '../../src/lib/noise';
import { leafPaths } from '../../src/lib/settings';
import { PALETTES, PALETTE_IDS } from '../../src/pieces/ridges/palettes';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from '../../src/pieces/ridges/presets';
import {
  BODIES,
  DEFAULT_SETTINGS,
  MODES,
  type RidgeSettings,
  SCHEMA,
  mergeSettings,
  validateSettings,
} from '../../src/pieces/ridges/settings';
import {
  type MotionState,
  Z_WRAP,
  advanceMotion,
  buildCamera,
  buildRows,
  buildTerrain,
  createTerrainNoise,
  initialMotion,
  rank,
  sampleTerrain,
  screenY,
  targetWeights,
  visibleRows,
  worldX,
} from '../../src/pieces/ridges/terrain';

const PIXELS = 900;
const xs = Array.from({ length: 81 }, (_, i) => (i - 40) * 0.1);

/** Height profile of a row over a fixed stretch of ground. */
function profile(s: RidgeSettings, st: MotionState, row: { z: number; noiseZ: number; rise: number }, dx = 0.01): number[] {
  const noise = createTerrainNoise(s.seed);
  const f = buildTerrain(s, st);
  return xs.map((x) => sampleTerrain(noise, f, x, row, dx).height);
}
const maxDiff = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

describe('noise', () => {
  test('is the same for the same seed and different for another', () => {
    const [a, b, c] = [createNoise3D(11), createNoise3D(11), createNoise3D(12)];
    let differs = 0;
    for (let i = 0; i < 200; i++) {
      const p = [i * 0.37, i * 0.21 - 9, i * 0.13] as const;
      expect(a(...p)).toBe(b(...p));
      if (Math.abs(a(...p) - c(...p)) > 1e-3) differs++;
    }
    expect(differs).toBeGreaterThan(150);
  });

  test('comes from a true permutation and repeats every 256 cells', () => {
    const p = noisePermutation(5);
    expect(new Set(p.subarray(0, 256)).size).toBe(256);
    expect([...p.subarray(256)]).toEqual([...p.subarray(0, 256)]);
    const n = createNoise3D(5);
    expect(n(3.25, 7.5, 1.75)).toBeCloseTo(n(3.25 + 256, 7.5 - 256, 1.75 + 512), 12);
  });

  test('the terrain is deterministic for a seed', () => {
    for (const preset of PRESETS) {
      const s = resolvePreset(preset);
      const run = () => {
        const st = initialMotion(s);
        for (let i = 0; i < 90; i++) advanceMotion(st, s, 1 / 60);
        return profile(s, st, buildRows(s, st, PIXELS)[5]);
      };
      const a = run();
      expect(a, preset.id).toEqual(run());
      const other = { ...s, seed: s.seed + 1 };
      expect(maxDiff(a, profile(other, initialMotion(other), buildRows(other, initialMotion(other), PIXELS)[5])), preset.id).toBeGreaterThan(0.02);
    }
  });
});

describe('motion', () => {
  test('the terrain is continuous in time: halving the step halves the change', () => {
    for (const mode of MODES) {
      const s = mergeSettings(DEFAULT_SETTINGS, { motion: { mode, fly: 0, morph: 0, wind: 0, pulse: 0.5 } });
      const change = (dt: number) => {
        const st = initialMotion(s);
        advanceMotion(st, s, 5);
        const at = (m: MotionState) => profile(s, m, { z: 4, noiseZ: m.noiseZ + 4 * s.terrain.scale, rise: 1 });
        const a = at(st);
        advanceMotion(st, s, dt);
        return maxDiff(a, at(st));
      };
      const [big, small] = [change(1 / 60), change(1 / 120)];
      expect(big, mode).toBeGreaterThan(1e-5);
      expect(big, mode).toBeLessThan(0.05 * s.terrain.amplitude);
      expect(small / big, mode).toBeGreaterThan(0.4);
      expect(small / big, mode).toBeLessThan(0.6);
    }
  });

  test('the lead motion runs in full and the others at their sliders', () => {
    const m = { ...DEFAULT_SETTINGS.motion, fly: 0.2, morph: 0.3, wind: 0.4, pulse: 0.5 };
    expect(targetWeights({ ...m, mode: 'fly' })).toEqual({ fly: 1, morph: 0.3, wind: 0.4, pulse: 0.5 });
    expect(targetWeights({ ...m, mode: 'morph' })).toEqual({ fly: 0.2, morph: 1, wind: 0.4, pulse: 0.5 });
    expect(targetWeights({ ...m, mode: 'wind' })).toEqual({ fly: 0.2, morph: 0.3, wind: 1, pulse: 0.5 });
  });

  test('switching the lead motion eases over instead of jumping', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { motion: { mode: 'fly', fly: 0, morph: 0, wind: 0 } });
    const st = initialMotion(s);
    s.motion.mode = 'wind';
    let last = { ...st.weights };
    for (let i = 0; i < 600; i++) {
      advanceMotion(st, s, 1 / 60);
      expect(Math.abs(st.weights.wind - last.wind)).toBeLessThan(0.02);
      expect(Math.abs(st.weights.fly - last.fly)).toBeLessThan(0.02);
      last = { ...st.weights };
    }
    expect(st.weights.wind).toBeGreaterThan(0.99);
    expect(st.weights.fly).toBeLessThan(0.01);
  });

  test('the wrap of the flight distance is seamless', () => {
    const s = DEFAULT_SETTINGS;
    const st = initialMotion(s);
    const a = profile(s, st, { z: 3, noiseZ: 1.25, rise: 1 });
    expect(maxDiff(a, profile(s, st, { z: 3, noiseZ: 1.25 + Z_WRAP, rise: 1 }))).toBeLessThan(1e-9);
  });
});

describe('fly-over', () => {
  const s = mergeSettings(DEFAULT_SETTINGS, { motion: { mode: 'fly', morph: 0, wind: 0, pulse: 0 } });

  test('lines slide forward, keep their number and their ground, and never jump', () => {
    const st = initialMotion(s);
    const dt = 1 / 60;
    let before = buildRows(s, st, PIXELS);
    let spawned = 0, retired = 0;
    const step = 0.55 * dt; // world units per frame
    for (let i = 0; i < 400; i++) {
      advanceMotion(st, s, dt);
      const now = buildRows(s, st, PIXELS);
      const old = new Map(before.map((r) => [r.index, r]));
      for (const r of now) {
        const o = old.get(r.index);
        old.delete(r.index);
        if (!o) {
          spawned++;
          expect(r.rise).toBeLessThan(1e-3); // flat and unseen on the horizon
          continue;
        }
        expect(o.z - r.z).toBeCloseTo(step, 9);
        expect(r.noiseZ).toBeCloseTo(o.noiseZ, 9); // fixed to the ground
        for (const key of ['rise', 'exit', 'density'] as const) expect(Math.abs(r[key] - o[key]), key).toBeLessThan(0.2);
        expect(r.rise).toBeGreaterThanOrEqual(o.rise);
      }
      for (const gone of old.values()) {
        retired++;
        expect(gone.exit).toBeLessThan(0.03); // already faded out
      }
      before = now;
    }
    expect(spawned).toBeGreaterThan(50);
    expect(Math.abs(spawned - retired)).toBeLessThanOrEqual(1);
  });

  test('lines crowding towards the horizon thin out by halves, and return as they approach', () => {
    expect([1, 2, 3, 4, 12, 96].map(rank)).toEqual([0, 1, 0, 2, 2, 5]);
    const rows = buildRows(s, initialMotion(s), PIXELS);
    const shown = (from: number, to: number) => rows.slice(from, to).filter((r) => r.density > 0.5).length / (to - from);
    expect(shown(0, 30)).toBe(1);
    expect(shown(200, 240)).toBeLessThan(0.5);
    expect(shown(200, 240)).toBeGreaterThan(0);
  });

  test('rows run from the nearest line to the horizon', () => {
    const rows = buildRows(s, initialMotion(s), PIXELS);
    expect(rows).toHaveLength(s.lines.count);
    for (let j = 1; j < rows.length; j++) expect(rows[j].z).toBeGreaterThan(rows[j - 1].z);
    expect(rows.at(-1)!.rise).toBeCloseTo(0, 9);
  });
});

describe('hidden lines and the camera', () => {
  test('a taller line in front hides the one behind; a lower one does not', () => {
    expect(visibleRows([0.2, 0.1, 0.3, 0.3, 0.25, 0.4])).toEqual([true, false, true, false, false, true]);
    const st = initialMotion(DEFAULT_SETTINGS);
    const cam = buildCamera(DEFAULT_SETTINGS, st, buildTerrain(DEFAULT_SETTINGS, st), createTerrainNoise(1));
    const column = (front: number) => [screenY(cam, front, 2), screenY(cam, 0.5, 4)];
    expect(visibleRows(column(1.5))).toEqual([true, false]);
    expect(visibleRows(column(0))).toEqual([true, true]);
  });

  test('flat ground climbs towards the horizon and tilting down lifts it', () => {
    const at = (tilt: number) => {
      const s = mergeSettings(DEFAULT_SETTINGS, { view: { tilt, sway: 0 } });
      const st = initialMotion(s);
      return buildCamera(s, st, buildTerrain(s, st), createTerrainNoise(1));
    };
    const cam = at(5);
    expect(screenY(cam, 0, 2)).toBeLessThan(screenY(cam, 0, 8));
    expect(screenY(cam, 0, 1e9)).toBeCloseTo(cam.horizon, 6);
    expect(at(10).horizon).toBeGreaterThan(cam.horizon);
    expect(worldX(cam, 0.5, 8)).toBeCloseTo(2 * worldX(cam, 0.5, 4), 9);
  });
});

describe('settings and presets', () => {
  test('the schema covers every leaf and the defaults are valid', () => {
    expect(new Set(Object.keys(SCHEMA))).toEqual(new Set(leafPaths(DEFAULT_SETTINGS)));
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual([]);
  });

  test('bad settings are reported', () => {
    expect(validateSettings(mergeSettings(DEFAULT_SETTINGS, { lines: { count: 9000 } }))).toHaveLength(1);
    expect(validateSettings(mergeSettings(DEFAULT_SETTINGS, { terrain: { octaves: 2.5 } }))).toHaveLength(1);
  });

  test('every preset is valid, with a unique id, a name and a description', () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    for (const p of PRESETS) {
      expect(p.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(p.name.length).toBeGreaterThan(0);
      expect(p.description.length).toBeGreaterThan(20);
      expect(validateSettings(resolvePreset(p)), p.id).toEqual([]);
    }
  });

  test('the default flies over; the presets cover every motion and every sky', () => {
    expect(PRESETS[0].id).toBe(DEFAULT_PRESET_ID);
    expect(findPreset('nope').id).toBe(DEFAULT_PRESET_ID);
    expect(resolvePreset(findPreset(null)).motion.mode).toBe('fly');
    const all = PRESETS.map(resolvePreset);
    expect(new Set(all.map((s) => s.motion.mode))).toEqual(new Set(MODES));
    expect(new Set(all.map((s) => s.sky.body))).toEqual(new Set(BODIES));
    expect(all.some((s) => s.motion.pulse > 0)).toBe(true);
  });

  test('every palette is complete, dark, and brightens up its ramp', () => {
    const hex = /^#[0-9a-f]{6}$/;
    for (const id of PALETTE_IDS) {
      const p = PALETTES[id];
      for (const c of [p.skyTop, p.skyLow, p.glow, p.body, p.ground, p.pulse, ...p.ramp]) expect(c, id).toMatch(hex);
      expect(luminance(p.ground), id).toBeLessThan(0.005);
      expect(luminance(p.skyTop), id).toBeLessThan(0.01);
      expect(luminance(p.ramp[1]), id).toBeGreaterThan(luminance(p.ramp[0]));
    }
    expect(new Set(PRESETS.map((p) => resolvePreset(p).post.palette)).size).toBe(PRESETS.length);
  });
});
