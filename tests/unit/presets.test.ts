import { describe, expect, test } from 'vitest';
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

  test('the default preset is the default settings', () => {
    expect(resolvePreset(findPreset(DEFAULT_PRESET_ID))).toEqual(DEFAULT_SETTINGS);
    expect(findPreset('no-such-preset').id).toBe(DEFAULT_PRESET_ID);
    expect(findPreset(null).id).toBe(DEFAULT_PRESET_ID);
  });

  test('the default look is dark, layered and uses all three systems', () => {
    const s = DEFAULT_SETTINGS;
    expect(luminance(s.post.background)).toBeLessThan(0.01);
    expect(luminance(s.post.backgroundGlow)).toBeLessThan(0.02);
    expect(s.dye.enabled && s.particles.enabled && s.vorticity.enabled).toBe(true);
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
