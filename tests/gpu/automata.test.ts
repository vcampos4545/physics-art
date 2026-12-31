import { describe, expect, test } from 'vitest';
import { AutomatonGrid, type RuleKernel } from '../../src/automata/grid';
import { type LifelikeSettings, lifelikeRule, parseRule } from '../../src/automata/rules/lifelike';
import { PAINT_DRAW, PAINT_ERASE } from '../../src/automata/shaders';
import { mulberry32 } from '../../src/lib/random';
import { mergeSettings } from '../../src/lib/settings';
import { BOOK as BRAIN } from '../../src/pieces/brain/presets';
import { BOOK as CYCLIC } from '../../src/pieces/cyclic/presets';
import { type CyclicSettings, cyclicRule } from '../../src/pieces/cyclic/rule';
import { BOOK as ELEMENTARY } from '../../src/pieces/elementary/presets';
import { type ElementarySettings, elementaryRow, elementaryRule } from '../../src/pieces/elementary/rule';
import { BOOK as LIFE } from '../../src/pieces/life/presets';
import { makeGL } from './helpers';

type Cells = Array<[number, number]>;

function makeGrid<S>(kernel: RuleKernel<S>, nx: number, ny: number) {
  const { gl, caps } = makeGL();
  if (!caps.floatRender) throw new Error('tests need EXT_color_buffer_float');
  return new AutomatonGrid(gl, caps, nx, ny, kernel);
}

/** Channel c of every cell, as rows of numbers (row 0 first). */
function channel(grid: AutomatonGrid<unknown>, c = 0): number[][] {
  const d = grid.read();
  return Array.from({ length: grid.ny }, (_, y) => Array.from({ length: grid.nx }, (_, x) => d[(y * grid.nx + x) * 4 + c]));
}

function liveCells(grid: AutomatonGrid<unknown>, state = 1): Cells {
  const out: Cells = [];
  channel(grid).forEach((row, y) => row.forEach((v, x) => Math.round(v) === state && out.push([x, y])));
  return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

function uploadCells(grid: AutomatonGrid<unknown>, cells: Cells, state = 1) {
  const data = new Float32Array(grid.nx * grid.ny * 4);
  for (const [x, y] of cells) data[(y * grid.nx + x) * 4] = state;
  grid.upload(data);
}

const shift = (cells: Cells, dx: number, dy: number, nx: number, ny: number): Cells =>
  cells
    .map(([x, y]) => [(((x + dx) % nx) + nx) % nx, (((y + dy) % ny) + ny) % ny] as [number, number])
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);

function lifeSettings(rule = 'Conway B3/S23'): LifelikeSettings {
  return mergeSettings(LIFE.resolve(LIFE.find(null)), { rule: { rule } });
}

/** Independent CPU reference for Life-like and Generations rules on a torus. */
function lifelikeReference(rule: string, states: number[], nx: number, ny: number): number[] {
  const r = parseRule(rule);
  return states.map((st, i) => {
    const x = i % nx, y = Math.floor(i / nx);
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx || dy) n += states[((y + dy + ny) % ny) * nx + ((x + dx + nx) % nx)] === 1 ? 1 : 0;
      }
    }
    if (st === 0) return (r.birth >> n) & 1;
    if (st === 1) return (r.survive >> n) & 1 ? 1 : r.states > 2 ? 2 : 0;
    return st + 1 >= r.states ? 0 : st + 1;
  });
}

describe('Game of Life', () => {
  const kernel = lifelikeRule<LifelikeSettings>();
  const s = lifeSettings();

  test('a blinker has period 2', () => {
    const grid = makeGrid(kernel, 16, 16);
    const horizontal: Cells = [[6, 8], [7, 8], [8, 8]];
    const vertical: Cells = [[7, 7], [7, 8], [7, 9]];
    uploadCells(grid, horizontal);
    grid.step(s);
    expect(liveCells(grid)).toEqual(vertical);
    grid.step(s);
    expect(liveCells(grid)).toEqual(horizontal);
    grid.dispose();
  });

  test('a block is a still life whose cells age', () => {
    const grid = makeGrid(kernel, 12, 12);
    const block: Cells = [[4, 4], [5, 4], [4, 5], [5, 5]];
    uploadCells(grid, block);
    grid.step(s, 5);
    expect(liveCells(grid)).toEqual(block);
    const age = channel(grid, 1);
    for (const [x, y] of block) expect(age[y][x]).toBe(5);
    // nothing changed after the first generation
    expect(channel(grid, 3).flat().every((v) => v === 0)).toBe(true);
    grid.dispose();
  });

  test('a glider moves one cell diagonally every four generations', () => {
    const grid = makeGrid(kernel, 20, 20);
    const glider: Cells = [[2, 1], [3, 2], [1, 3], [2, 3], [3, 3]];
    uploadCells(grid, glider);
    grid.step(s, 4);
    expect(liveCells(grid)).toEqual(shift(glider, 1, 1, 20, 20));
    grid.step(s, 8);
    expect(liveCells(grid)).toEqual(shift(glider, 3, 3, 20, 20));
    grid.dispose();
  });

  test('the grid is a torus: a glider wraps across both edges and comes back', () => {
    const nx = 12, ny = 10;
    const grid = makeGrid(kernel, nx, ny);
    const glider: Cells = [[9, 7], [10, 8], [8, 9], [9, 9], [10, 9]];
    uploadCells(grid, glider);
    grid.step(s, 8);
    expect(liveCells(grid)).toEqual(shift(glider, 2, 2, nx, ny));
    // after 4 * lcm(12, 10) = 240 generations it is back where it started
    grid.step(s, 240 - 8);
    expect(liveCells(grid)).toEqual(glider);
    grid.dispose();
  });

  test('a blinker split across the corner still oscillates', () => {
    const grid = makeGrid(kernel, 8, 8);
    const across: Cells = [[7, 0], [0, 0], [1, 0]];
    uploadCells(grid, across);
    grid.step(s);
    expect(liveCells(grid)).toEqual(shift([[0, 7], [0, 0], [0, 1]], 0, 0, 8, 8));
    grid.step(s);
    expect(liveCells(grid)).toEqual(shift(across, 0, 0, 8, 8));
    grid.dispose();
  });

  test.each(['Conway B3/S23', 'HighLife B36/S23', 'Day & Night B3678/S34678', 'Seeds B2/S'])(
    '%s matches a CPU reference on a random soup',
    (rule) => {
      const nx = 37, ny = 23;
      const grid = makeGrid(kernel, nx, ny);
      const rand = mulberry32(99);
      let states: number[] = Array.from({ length: nx * ny }, () => (rand() < 0.35 ? 1 : 0));
      uploadCells(grid, states.flatMap((v, i) => (v ? [[i % nx, Math.floor(i / nx)] as [number, number]] : [])));
      for (let g = 0; g < 12; g++) {
        grid.step(lifeSettings(rule));
        states = lifelikeReference(rule, states, nx, ny);
      }
      expect(channel(grid).flat().map(Math.round)).toEqual(states);
      grid.dispose();
    },
  );

  test('a dead cell keeps a trail that fades by the set factor each generation', () => {
    const grid = makeGrid(kernel, 8, 8);
    const t = lifeSettings();
    const data = new Float32Array(8 * 8 * 4);
    data[(3 * 8 + 3) * 4 + 2] = 1; // dead, with a full trail
    grid.upload(data);
    grid.step(t, 3);
    expect(channel(grid, 2)[3][3]).toBeCloseTo(Math.exp(-3 / t.rule.trail), 5);
    grid.dispose();
  });
});

describe('Generations (Brian\'s Brain and kin)', () => {
  const kernel = lifelikeRule<LifelikeSettings>();

  test("in Brian's Brain a firing cell rests one generation, then is ready again", () => {
    const grid = makeGrid(kernel, 10, 10);
    const s = BRAIN.resolve(BRAIN.find('synapse'));
    uploadCells(grid, [[4, 4]]);
    grid.step(s);
    expect(liveCells(grid, 2)).toEqual([[4, 4]]);
    expect(liveCells(grid, 1)).toEqual([]);
    grid.step(s);
    expect(channel(grid).flat().every((v) => v === 0)).toBe(true);
    grid.dispose();
  });

  test.each(["Brian's Brain B2/S/C3", 'Star Wars B2/S345/C4', 'Sticks B2/S3456/C6'])(
    '%s matches a CPU reference on a random soup',
    (rule) => {
      const nx = 31, ny = 29;
      const grid = makeGrid(kernel, nx, ny);
      const rand = mulberry32(5);
      const n = parseRule(rule).states;
      let states = Array.from({ length: nx * ny }, () => (rand() < 0.4 ? Math.floor(rand() * n) : 0));
      const data = new Float32Array(nx * ny * 4);
      states.forEach((v, i) => (data[i * 4] = v));
      grid.upload(data);
      const s = mergeSettings(BRAIN.resolve(BRAIN.find(null)), { rule: { rule } });
      for (let g = 0; g < 10; g++) {
        grid.step(s);
        states = lifelikeReference(rule, states, nx, ny);
      }
      expect(channel(grid).flat().map(Math.round)).toEqual(states);
      grid.dispose();
    },
  );
});

describe('cyclic automaton', () => {
  const kernel = cyclicRule();
  const settings = (rule: Partial<CyclicSettings['rule']>) => mergeSettings(CYCLIC.resolve(CYCLIC.find(null)), { rule });

  function reference(st: number[], nx: number, ny: number, r: CyclicSettings['rule']): number[] {
    return st.map((k, i) => {
      const x = i % nx, y = Math.floor(i / nx);
      const next = (k + 1) % r.states;
      let count = 0;
      for (let dy = -r.range; dy <= r.range; dy++) {
        for (let dx = -r.range; dx <= r.range; dx++) {
          if (!dx && !dy) continue;
          if (r.neighborhood === 'von Neumann' && Math.abs(dx) + Math.abs(dy) > r.range) continue;
          if (st[((y + dy + ny) % ny) * nx + ((x + dx + nx) % nx)] === next) count++;
        }
      }
      return count >= r.threshold ? next : k;
    });
  }

  test('a cell advances when enough neighbours hold the next state, wrapping from N-1 to 0', () => {
    const grid = makeGrid(kernel, 8, 8);
    const s = settings({ states: 4, threshold: 1, range: 1, neighborhood: 'von Neumann' });
    const data = new Float32Array(8 * 8 * 4);
    const set = (x: number, y: number, k: number) => (data[(y * 8 + x) * 4] = k);
    for (let i = 0; i < 64; i++) data[i * 4] = 2; // a sea of state 2 ...
    set(3, 3, 3); // ... with one cell already at 3
    set(7, 0, 0); // and a 3 -> 0 wrap test at the corner: (7, 0)'s neighbour (0, 0)
    set(0, 0, 3);
    grid.upload(data);
    grid.step(s);
    const st = channel(grid);
    // the four von Neumann neighbours of (3, 3) advanced to 3; a diagonal did not
    for (const [x, y] of [[2, 3], [4, 3], [3, 2], [3, 4]]) expect(st[y][x]).toBe(3);
    expect(st[2][2]).toBe(2);
    // (0, 0) is in state 3; its wrapped neighbour (7, 0) holds 0, the next state, so it advances to 0
    expect(st[0][0]).toBe(0);
    // the advanced cells are flagged and their age reset; others aged by one
    expect(channel(grid, 3)[3][2]).toBe(1);
    expect(channel(grid, 1)[3][2]).toBe(0);
    expect(channel(grid, 1)[6][6]).toBe(1);
    grid.dispose();
  });

  test.each([
    { states: 14, threshold: 1, range: 1, neighborhood: 'von Neumann' as const },
    { states: 8, threshold: 5, range: 3, neighborhood: 'Moore' as const },
    { states: 3, threshold: 3, range: 1, neighborhood: 'Moore' as const },
  ])('R$range/T$threshold/C$states $neighborhood matches a CPU reference', (r) => {
    const nx = 33, ny = 27;
    const grid = makeGrid(kernel, nx, ny);
    const rand = mulberry32(3);
    let st = Array.from({ length: nx * ny }, () => Math.floor(rand() * r.states));
    const data = new Float32Array(nx * ny * 4);
    st.forEach((v, i) => (data[i * 4] = v));
    grid.upload(data);
    for (let g = 0; g < 15; g++) {
      grid.step(settings(r));
      st = reference(st, nx, ny, r);
    }
    expect(channel(grid).flat()).toEqual(st);
    grid.dispose();
  });

  test('from random noise the default rule organises into spirals where every cell keeps advancing', () => {
    const s = CYCLIC.resolve(CYCLIC.find(null));
    const grid = makeGrid(kernel, 160, 100);
    grid.upload(kernel.seed(s, 160, 100, mulberry32(s.seed)));
    grid.step(s, 400);
    const [, , , active] = grid.measure();
    expect(active).toBeGreaterThan(0.9);
    grid.dispose();
  });
});

describe('elementary automaton', () => {
  const rule = elementaryRule();
  const settings = (patch: Partial<ElementarySettings['rule']>) => mergeSettings(ELEMENTARY.resolve(ELEMENTARY.find(null)), { rule: patch });

  /** Row of generation g, read from the ring buffer. */
  function row(grid: AutomatonGrid<unknown>, g: number): number[] {
    return channel(grid)[g % grid.ny].map(Math.round);
  }

  test('Rule 30 from a single cell grows the reference triangle', () => {
    const nx = 41, ny = 32;
    const grid = makeGrid(rule, nx, ny);
    const s = settings({ rule: 30, start: 'single cell', noise: 0 });
    grid.upload(rule.seed(s, nx, ny, mulberry32(1)));
    grid.step(s, 6);
    const centre = Math.floor(nx / 2);
    const window = (g: number, w: number) => row(grid, g).slice(centre - w, centre + w + 1).join('');
    // Wolfram, A New Kind of Science, p. 27
    expect(window(0, 4)).toBe('000010000');
    expect(window(1, 4)).toBe('000111000');
    expect(window(2, 4)).toBe('001100100');
    expect(window(3, 4)).toBe('011011110');
    expect(window(4, 4)).toBe('110010001');
    // the centre column is OEIS A051023: 1, 1, 0, 1, 1, 1, 0
    expect([0, 1, 2, 3, 4, 5, 6].map((g) => row(grid, g)[centre])).toEqual([1, 1, 0, 1, 1, 1, 0]);
    grid.dispose();
  });

  test.each([30, 90, 110, 184])('rule %i matches the reference step on a ring, through the ring buffer wrap', (n) => {
    const nx = 29, ny = 8;
    const grid = makeGrid(rule, nx, ny);
    const s = settings({ rule: n, start: 'random', density: 0.5, noise: 0 });
    grid.upload(rule.seed(s, nx, ny, mulberry32(n)));
    let ref = row(grid, 0);
    for (let g = 1; g <= 20; g++) {
      grid.step(s);
      ref = elementaryRow(n, ref);
      expect(row(grid, g), `generation ${g}`).toEqual(ref);
    }
    grid.dispose();
  });

  test('the neighbourhood pattern that set each cell is recorded', () => {
    const nx = 9, ny = 4;
    const grid = makeGrid(rule, nx, ny);
    const s = settings({ rule: 30, start: 'single cell', noise: 0 });
    grid.upload(rule.seed(s, nx, ny, mulberry32(1)));
    grid.step(s);
    const pattern = channel(grid, 2)[1];
    // around the single cell at x=4: 001 at x=3, 010 at x=4, 100 at x=5
    expect([pattern[3], pattern[4], pattern[5]]).toEqual([1, 2, 4]);
    grid.dispose();
  });
});

describe('brush and measurement', () => {
  const kernel = lifelikeRule<LifelikeSettings>();

  test('the brush paints a disc that wraps around the edges, and erases', () => {
    const grid = makeGrid(kernel, 20, 16);
    const s = mergeSettings(lifeSettings(), { rule: { density: 1 } });
    grid.upload(new Float32Array(20 * 16 * 4));
    grid.paint(s, 0.5, 0.5, 2.1, PAINT_DRAW); // centred on cell (0, 0)
    const cells = liveCells(grid);
    const expected: Cells = [];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 20; x++) {
        const dx = Math.min(x, 20 - x), dy = Math.min(y, 16 - y);
        if (dx * dx + dy * dy <= 2.1 * 2.1) expected.push([x, y]);
      }
    }
    expect(cells).toEqual(shift(expected, 0, 0, 20, 16));
    grid.paint(s, 0.5, 0.5, 5, PAINT_ERASE);
    expect(liveCells(grid)).toEqual([]);
    grid.dispose();
  });

  test('measure returns the mean of each channel', () => {
    const nx = 70, ny = 45;
    const grid = makeGrid(kernel, nx, ny);
    const rand = mulberry32(8);
    const data = new Float32Array(nx * ny * 4).map(() => Math.round(rand() * 4));
    grid.upload(data);
    const mean = [0, 0, 0, 0];
    data.forEach((v, i) => (mean[i & 3] += v / (nx * ny)));
    const got = grid.measure();
    for (let c = 0; c < 4; c++) expect(got[c]).toBeCloseTo(mean[c], 4);
    grid.dispose();
  });
});
