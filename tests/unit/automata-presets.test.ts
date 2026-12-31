import { describe, expect, test } from 'vitest';
import { parseRule } from '../../src/automata/rules/lifelike';
import { CELL_STYLES, type AutomatonSettings, type PresetBook } from '../../src/automata/settings';
import { luminance } from '../../src/lib/color';
import { leafPaths } from '../../src/lib/settings';
import { BOOK as BRAIN, GENERATIONS_RULES } from '../../src/pieces/brain/presets';
import { BOOK as CYCLIC } from '../../src/pieces/cyclic/presets';
import { BOOK as ELEMENTARY } from '../../src/pieces/elementary/presets';
import { BOOK as LIFE, LIFE_RULES } from '../../src/pieces/life/presets';

const books: Array<[string, PresetBook<AutomatonSettings>]> = [
  ['life', LIFE as unknown as PresetBook<AutomatonSettings>],
  ['brain', BRAIN as unknown as PresetBook<AutomatonSettings>],
  ['cyclic', CYCLIC as unknown as PresetBook<AutomatonSettings>],
  ['elementary', ELEMENTARY as unknown as PresetBook<AutomatonSettings>],
];

describe.each(books)('%s presets', (_piece, book) => {
  const resolved = book.presets.map((p) => [p, book.resolve(p)] as const);

  test('the defaults are valid and every setting has a schema entry', () => {
    expect(book.validate(book.defaults)).toEqual([]);
    expect(new Set(leafPaths(book.defaults))).toEqual(new Set(Object.keys(book.schema)));
  });

  test('there are several, with unique ids and names; the first is the default', () => {
    expect(book.presets.length).toBeGreaterThanOrEqual(3);
    expect(new Set(book.presets.map((p) => p.id)).size).toBe(book.presets.length);
    expect(new Set(book.presets.map((p) => p.name)).size).toBe(book.presets.length);
    for (const p of book.presets) expect(p.id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(book.find(null).id).toBe(book.presets[0].id);
    expect(book.find('no-such-preset').id).toBe(book.defaultId);
    expect(book.resolve(book.find(book.defaultId))).toEqual(book.defaults);
  });

  test.each(resolved.map(([p, s]) => [p.id, s] as const))('%s resolves to valid settings', (_id, s) => {
    expect(book.validate(s)).toEqual([]);
  });

  test('every preset keeps a dark ground and renews itself when it stalls', () => {
    for (const [p, s] of resolved) {
      expect(luminance(s.post.background), p.id).toBeLessThan(0.01);
      expect(luminance(s.post.backgroundGlow), p.id).toBeLessThan(0.02);
      expect(s.sim.autoRenew, p.id).toBe(true);
      expect(s.sim.speed, p.id).toBeGreaterThan(0);
    }
  });

  test('presets show more than one cell style', () => {
    const styles = new Set(resolved.map(([, s]) => s.look.style));
    expect(styles.size).toBeGreaterThanOrEqual(2);
    for (const st of styles) expect(CELL_STYLES).toContain(st);
  });

  test('resolving a preset never shares state with the defaults', () => {
    const s = book.resolve(book.presets[1]);
    s.post.background = '#ffffff';
    expect(book.defaults.post.background).not.toBe('#ffffff');
  });
});

describe('Life-like rule strings', () => {
  test('parse birth and survival counts into bit masks', () => {
    expect(parseRule('B3/S23')).toEqual({ birth: 1 << 3, survive: (1 << 2) | (1 << 3), states: 2 });
    expect(parseRule('HighLife B36/S23').birth).toBe((1 << 3) | (1 << 6));
    expect(parseRule('Seeds B2/S')).toEqual({ birth: 1 << 2, survive: 0, states: 2 });
  });

  test('parse the Generations state count', () => {
    expect(parseRule("Brian's Brain B2/S/C3")).toEqual({ birth: 1 << 2, survive: 0, states: 3 });
    expect(parseRule('Star Wars B2/S345/C4').states).toBe(4);
  });

  test('reject malformed rules', () => {
    expect(() => parseRule('Conway')).toThrow();
    expect(() => parseRule('B9/S23')).toThrow();
    expect(() => parseRule('B2/S/C1')).toThrow();
  });

  test('every rule offered in the panels parses', () => {
    for (const r of LIFE_RULES) expect(parseRule(r).states).toBe(2);
    for (const r of GENERATIONS_RULES) expect(parseRule(r).states).toBeGreaterThan(2);
  });
});
