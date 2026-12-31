import { describe, expect, test } from 'vitest';
import { luminance } from '../../src/lib/color';
import { leafPaths } from '../../src/lib/settings';
import { FRACTALS, FRACTAL_IDS } from '../../src/pieces/fractal/formulas';
import { PALETTES, PALETTE_IDS } from '../../src/pieces/fractal/palettes';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from '../../src/pieces/fractal/presets';
import {
  DEFAULT_SETTINGS,
  type FractalSettings,
  SCHEMA,
  cloneSettings,
  mergeSettings,
  validateSettings,
} from '../../src/pieces/fractal/settings';

const resolved = PRESETS.map((p) => [p, resolvePreset(p)] as const);

describe('fractal settings', () => {
  test('the defaults are valid and every leaf has a schema entry', () => {
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual([]);
    expect(new Set(leafPaths(DEFAULT_SETTINGS))).toEqual(new Set(Object.keys(SCHEMA)));
  });

  test('numeric ranges are well formed', () => {
    for (const [path, spec] of Object.entries(SCHEMA)) {
      if (spec.kind !== 'number') continue;
      expect(spec.min, path).toBeLessThan(spec.max);
      expect(spec.step, path).toBeGreaterThan(0);
    }
  });

  test('the controls the dive needs are all there', () => {
    for (const path of ['fractal', 'dive.speed', 'dive.steer', 'color.palette', 'color.cycle', 'detail.iterations', 'detail.maxIterations']) {
      expect(SCHEMA[path], path).toBeDefined();
    }
    expect(SCHEMA.fractal).toMatchObject({ kind: 'choice' });
  });

  test('validation reports out-of-range values, unknown choices and unknown keys', () => {
    const s = cloneSettings(DEFAULT_SETTINGS) as FractalSettings & { dive: Record<string, unknown> };
    s.dive.speed = 99;
    s.fractal = 'sierpinski' as never;
    s.dive.mystery = 1;
    const errors = validateSettings(s);
    expect(errors.some((e) => e.startsWith('dive.speed'))).toBe(true);
    expect(errors.some((e) => e.startsWith('fractal'))).toBe(true);
    expect(errors).toContain('dive.mystery: not in schema');
  });

  test('merging a patch leaves the defaults untouched', () => {
    const merged = mergeSettings(DEFAULT_SETTINGS, { dive: { speed: 1.5 }, color: { palette: 'abyss' } });
    expect(merged.dive.speed).toBe(1.5);
    expect(merged.dive.steer).toBe(DEFAULT_SETTINGS.dive.steer);
    expect(DEFAULT_SETTINGS.dive.speed).not.toBe(1.5);
  });

  test('every fractal has a home view and every palette a dark ground', () => {
    for (const id of FRACTAL_IDS) {
      expect(FRACTALS[id].home.halfHeight, id).toBeGreaterThan(0);
      expect(FRACTALS[id].id).toBe(id);
    }
    for (const id of PALETTE_IDS) {
      expect(luminance(PALETTES[id].ground), id).toBeLessThan(0.01);
      expect(PALETTES[id].stops.length).toBe(5);
    }
  });
});

describe('fractal presets', () => {
  test('there are several, with unique ids and names', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(PRESETS.length);
    for (const p of PRESETS) {
      expect(p.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(p.description.length, p.id).toBeGreaterThan(10);
    }
  });

  test.each(resolved.map(([p, s]) => [p.id, s] as const))('%s resolves to valid settings', (_id, s) => {
    expect(validateSettings(s)).toEqual([]);
  });

  test('the default preset is the default settings, and it dives the Mandelbrot set', () => {
    expect(resolvePreset(findPreset(DEFAULT_PRESET_ID))).toEqual(DEFAULT_SETTINGS);
    expect(findPreset('no-such-preset').id).toBe(DEFAULT_PRESET_ID);
    expect(findPreset(null).id).toBe(DEFAULT_PRESET_ID);
    expect(DEFAULT_SETTINGS.fractal).toBe('mandelbrot');
  });

  test('every preset keeps diving: a slow, steady zoom and a dark ground', () => {
    for (const [p, s] of resolved) {
      expect(s.dive.speed, p.id).toBeGreaterThan(0.05);
      expect(s.dive.speed, p.id).toBeLessThan(1.5);
      expect(luminance(PALETTES[s.color.palette].ground), p.id).toBeLessThan(0.01);
    }
  });

  test('between them the presets show every fractal family the piece offers', () => {
    const shown = new Set(resolved.map(([, s]) => s.fractal));
    for (const id of FRACTAL_IDS) expect(shown.has(id), id).toBe(true);
    const julias = resolved.filter(([, s]) => s.fractal === 'julia');
    expect(julias.some(([, s]) => s.param.drift > 0)).toBe(true);
  });
});
