import { describe, expect, test } from 'vitest';
import { luminance } from '../../src/lib/color';
import { leafPaths } from '../../src/lib/settings';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from '../../src/pieces/flocking/presets';
import {
  DEFAULT_SETTINGS,
  type FlockSettings,
  SCHEMA,
  SPECIES_IDS,
  activeSpecies,
  cloneSettings,
  mergeSettings,
  validateSettings,
} from '../../src/pieces/flocking/settings';

const resolved = PRESETS.map((p) => [p, resolvePreset(p)] as const);

describe('flocking settings', () => {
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

  test('every species exposes the classic rules as tunables', () => {
    for (const id of SPECIES_IDS) {
      for (const key of ['separation', 'separationRadius', 'alignment', 'alignmentRadius', 'cohesion', 'cohesionRadius', 'viewAngle', 'maxSpeed', 'maxForce', 'kinship', 'color', 'accent']) {
        expect(SCHEMA[`${id}.${key}`], `${id}.${key}`).toBeDefined();
      }
    }
  });

  test('each experiment can be switched on and off', () => {
    for (const key of ['predators', 'obstacles', 'wind', 'flow', 'attractors']) {
      expect(SCHEMA[`${key}.enabled`]?.kind, key).toBe('bool');
    }
    expect(SCHEMA['flock.species']).toMatchObject({ kind: 'number', min: 1, max: 3 });
  });

  test('validation reports out-of-range values, unknown choices, bad colours and unknown keys', () => {
    const s = cloneSettings(DEFAULT_SETTINGS) as FlockSettings & { flock: Record<string, unknown> };
    s.speciesA.viewAngle = 400;
    s.flock.edges = 'bounce' as never;
    s.predators.color = 'orange';
    s.flock.mystery = 1;
    const errors = validateSettings(s);
    expect(errors.some((e) => e.startsWith('speciesA.viewAngle'))).toBe(true);
    expect(errors.some((e) => e.startsWith('flock.edges'))).toBe(true);
    expect(errors.some((e) => e.startsWith('predators.color'))).toBe(true);
    expect(errors).toContain('flock.mystery: not in schema');
  });

  test('merging a patch leaves the defaults untouched', () => {
    const merged = mergeSettings(DEFAULT_SETTINGS, { speciesB: { kinship: -1 }, trails: { length: 9 } });
    expect(merged.speciesB.kinship).toBe(-1);
    expect(merged.speciesB.maxSpeed).toBe(DEFAULT_SETTINGS.speciesB.maxSpeed);
    expect(DEFAULT_SETTINGS.trails.length).not.toBe(9);
  });

  test('activeSpecies follows the species count', () => {
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.flock.species = 3;
    expect(activeSpecies(s)).toEqual([s.speciesA, s.speciesB, s.speciesC]);
    s.flock.species = 1;
    expect(activeSpecies(s)).toEqual([s.speciesA]);
  });
});

describe('flocking presets', () => {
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

  test('the default is dark and keeps moving: a floor on speed, a current, and predators to stir it', () => {
    const s = DEFAULT_SETTINGS;
    expect(luminance(s.post.background)).toBeLessThan(0.01);
    expect(s.flock.minSpeed).toBeGreaterThan(0.2);
    expect(s.flow.enabled || s.wind.enabled || s.attractors.enabled).toBe(true);
    expect(s.predators.enabled).toBe(true);
    expect(s.flock.species).toBeGreaterThanOrEqual(2);
  });

  test('every preset keeps a dark ground', () => {
    for (const [p, s] of resolved) expect(luminance(s.post.background), p.id).toBeLessThan(0.01);
  });

  test('every preset gives its active species distinct colours', () => {
    for (const [p, s] of resolved) {
      const colors = activeSpecies(s).map((r) => r.color);
      expect(new Set(colors).size, p.id).toBe(colors.length);
    }
  });

  test('between them the presets show every experiment', () => {
    const all = resolved.map(([, s]) => s);
    expect(all.some((s) => s.predators.enabled)).toBe(true);
    expect(all.some((s) => s.obstacles.enabled && s.obstacles.layout !== 'none')).toBe(true);
    expect(all.some((s) => s.flock.species === 3)).toBe(true);
    expect(all.some((s) => activeSpecies(s).every((r) => r.kinship < 0) && s.flock.species > 1)).toBe(true); // species that shun each other
    expect(all.some((s) => s.wind.enabled)).toBe(true);
    expect(all.some((s) => s.flow.enabled)).toBe(true);
    expect(all.some((s) => s.attractors.enabled)).toBe(true);
    expect(all.some((s) => s.flock.edges === 'wrap')).toBe(true);
    expect(all.some((s) => s.flock.edges === 'steer')).toBe(true);
    expect(all.some((s) => s.agents.size === 0)).toBe(true); // trails alone carry the image
  });
});
