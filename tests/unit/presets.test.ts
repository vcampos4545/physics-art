import { describe, expect, test } from 'vitest';
import before from './fixtures/fluid-presets-before-ember-default.json';
import { luminance } from '../../src/lib/color';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from '../../src/pieces/fluid/presets';
import { DEFAULT_SETTINGS, type FluidSettings, validateSettings } from '../../src/pieces/fluid/settings';

const resolved = PRESETS.map((p) => [p, resolvePreset(p)] as const);

describe('presets', () => {
  test('there are several, with unique ids and names', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(5);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(PRESETS.length);
    for (const p of PRESETS) expect(p.id).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  test.each(resolved.map(([p, s]) => [p.id, s] as const))('%s resolves to valid settings', (_id, s) => {
    expect(validateSettings(s)).toEqual([]);
  });

  test('Ember Veil is the default preset, and unknown ids fall back to it', () => {
    expect(DEFAULT_PRESET_ID).toBe('ember');
    expect(findPreset('no-such-preset').id).toBe('ember');
    expect(findPreset(null).id).toBe('ember');
  });

  test('the particle trails layer is off by default', () => {
    expect(DEFAULT_SETTINGS.particles.enabled).toBe(false);
  });

  test('every older preset resolves exactly as it did before, with the plume off', () => {
    // Snapshot of every resolved preset taken while Nocturne was the default and
    // the base settings had particles on, before the plume existed. Each older
    // preset must match it, plus a plume section left at the off defaults.
    const older = resolved.filter(([p]) => p.id in before);
    expect(older.map(([p]) => p.id).sort()).toEqual(Object.keys(before).sort());
    for (const [p, s] of older) {
      const { plume, ...rest } = s;
      expect(rest, p.id).toEqual(before[p.id as keyof typeof before]);
      expect(plume, p.id).toEqual(DEFAULT_SETTINGS.plume);
      expect(plume.enabled, p.id).toBe(false);
      expect(PRESETS.find((q) => q.id === p.id)!.settings.plume, p.id).toBeUndefined();
    }
  });

  test('the plume is off in the base settings and on only in Plume', () => {
    expect(DEFAULT_SETTINGS.plume.enabled).toBe(false);
    expect(resolved.filter(([, s]) => s.plume.enabled).map(([p]) => p.id)).toEqual(['plume']);
  });

  test('Plume is rising smoke: buoyant heat and smoke fed from the bottom centre, coloured hot inside cool', () => {
    const s = resolvePreset(findPreset('plume'));
    expect(findPreset('plume').name).toBe('Plume');
    expect(validateSettings(s)).toEqual([]);
    expect(s.plume.buoyancy).toBeGreaterThan(s.plume.weight);
    expect(s.plume.heat).toBeGreaterThan(0);
    expect(s.plume.smoke).toBeGreaterThan(0);
    expect(s.plume.cooling).toBeGreaterThan(0);
    expect(s.plume.x).toBeCloseTo(0.5, 5);
    expect(s.plume.y).toBeLessThan(0.15);
    expect(s.plume.wobble).toBeGreaterThan(0);
    expect(s.plume.vent).toBeGreaterThan(0);
    expect(s.plume.tint).toBeGreaterThan(0);
    expect(s.dye.enabled).toBe(true);
    // the stirrers stay out of it: the plume is the only source
    expect(s.forcing.stirrers).toBe(0);
    // cool smoke is deep blue, the hot gradient is warm and bright
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(s.plume.smokeColor.slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(Math.max(r, g));
    expect(luminance(s.plume.hot[2])).toBeGreaterThan(luminance(s.plume.smokeColor));
    expect(luminance(s.post.background)).toBeLessThan(0.01);
  });

  test('the default look is dark and uses dye and vorticity without particles', () => {
    const s = resolvePreset(findPreset(DEFAULT_PRESET_ID));
    expect(luminance(s.post.background)).toBeLessThan(0.01);
    expect(luminance(s.post.backgroundGlow)).toBeLessThan(0.02);
    expect([s.dye.enabled, s.particles.enabled, s.vorticity.enabled]).toEqual([true, false, true]);
  });

  test('every preset keeps a dark ground', () => {
    for (const [p, s] of resolved) expect(luminance(s.post.background), p.id).toBeLessThan(0.01);
  });

  test('presets explore different layer combinations', () => {
    const combo = (s: FluidSettings) => [s.dye.enabled, s.particles.enabled, s.vorticity.enabled].map(Number).join('');
    const combos = new Set(resolved.map(([, s]) => combo(s)));
    expect(combos.size).toBeGreaterThanOrEqual(4);
    // particles only, dye + vorticity, vorticity only, all three
    for (const c of ['010', '101', '001', '111']) expect(combos.has(c), c).toBe(true);
  });

  test('presets cover the particle rendering styles', () => {
    const styles = resolved.map(([, s]) => s.particles).filter((p) => p.enabled);
    expect(styles.some((p) => p.width <= 0.5 && !p.roundCaps)).toBe(true); // thin filaments
    expect(styles.some((p) => p.roundCaps && p.softness > 0.8)).toBe(true); // dense clouds
    expect(styles.some((p) => p.glow >= 0.4)).toBe(true); // glowing trails
    expect(styles.some((p) => p.colorMode === 'populations' && p.palette.length >= 3)).toBe(true); // multi-coloured populations
  });

  test('each layer has distinct positive and negative vorticity colours', () => {
    for (const [p, s] of resolved) {
      expect(s.vorticity.positive[2], p.id).not.toBe(s.vorticity.negative[2]);
    }
  });
});
