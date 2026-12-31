import { describe, expect, test } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SCHEMA,
  cloneSettings,
  getPath,
  leafPaths,
  mergeSettings,
  setPath,
  validateSettings,
} from '../../src/pieces/fluid/settings';

describe('settings schema', () => {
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

  test('every layer exposes on/off, opacity, intensity, blend mode and glow', () => {
    for (const layer of ['dye', 'particles', 'vorticity']) {
      for (const key of ['enabled', 'opacity', 'intensity', 'blend', 'glow']) {
        expect(SCHEMA[`${layer}.${key}`], `${layer}.${key}`).toBeDefined();
      }
    }
  });

  test('validation reports out-of-range, unknown choices and bad colours', () => {
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.sim.confinement = 99;
    s.dye.blend = 'difference' as never;
    s.post.background = 'black';
    s.vorticity.positive = ['#000000', '#111111'] as never;
    const errors = validateSettings(s);
    expect(errors.some((e) => e.startsWith('sim.confinement'))).toBe(true);
    expect(errors.some((e) => e.startsWith('dye.blend'))).toBe(true);
    expect(errors.some((e) => e.startsWith('post.background'))).toBe(true);
    expect(errors.some((e) => e.startsWith('vorticity.positive'))).toBe(true);
  });

  test('validation reports missing and unknown keys', () => {
    const s = cloneSettings(DEFAULT_SETTINGS) as unknown as Record<string, Record<string, unknown>>;
    delete s.sim.drag;
    s.sim.mystery = 1;
    const errors = validateSettings(s as never);
    expect(errors).toContain('sim.drag: missing');
    expect(errors).toContain('sim.mystery: not in schema');
  });
});

describe('merge and paths', () => {
  test('mergeSettings overlays nested values without touching the base', () => {
    const merged = mergeSettings(DEFAULT_SETTINGS, { sim: { drag: 0.5 }, dye: { palette: ['#ffffff'] } });
    expect(merged.sim.drag).toBe(0.5);
    expect(merged.sim.resolution).toBe(DEFAULT_SETTINGS.sim.resolution);
    expect(merged.dye.palette).toEqual(['#ffffff']);
    expect(DEFAULT_SETTINGS.sim.drag).not.toBe(0.5);
    expect(DEFAULT_SETTINGS.dye.palette.length).toBeGreaterThan(1);
  });

  test('merged arrays are copies, not shared with the patch', () => {
    const palette = ['#123456'];
    const merged = mergeSettings(DEFAULT_SETTINGS, { dye: { palette } });
    merged.dye.palette[0] = '#000000';
    expect(palette[0]).toBe('#123456');
  });

  test('getPath and setPath address dotted leaves', () => {
    const s = cloneSettings(DEFAULT_SETTINGS);
    setPath(s, 'particles.trailLength', 7);
    expect(getPath(s, 'particles.trailLength')).toBe(7);
    expect(s.particles.trailLength).toBe(7);
  });
});
