// Elementary (one-dimensional, two-state, radius-one) cellular automata, in
// Wolfram's numbering: bit (4l + 2c + r) of the rule number is the next state
// of a cell whose left neighbour, self and right neighbour are l, c, r.
//
// The grid is a ring buffer of rows: generation g lives in row g mod ny, and
// each step writes only the next row, so the picture is the row's history.
// The newest row is drawn at the bottom and history scrolls upwards.
//
// State texel:  r = cell (0 or 1)
//               g = how many rows the cell has been alive in a row (its run)
//               b = the neighbourhood pattern (4l + 2c + r) that set it
//               a = 1 if the cell differs from the row before (newest row only)

import type { Program } from '../../gl/gl';
import { hexToLinear } from '../../lib/color';
import type { AutomatonRule } from '../../automata/engine';
import type { AutomatonSettings } from '../../automata/settings';

export const STARTS = ['single cell', 'random'] as const;
export const COLOR_MODES = ['pattern', 'run'] as const;
export const MAX_PALETTE = 6;

export interface ElementarySettings extends AutomatonSettings {
  rule: {
    /** Wolfram rule number, 0-255. */
    rule: number;
    start: (typeof STARTS)[number];
    /** Share of live cells in a random start. */
    density: number;
    /** Chance per cell per generation of flipping, which keeps simple rules alive. */
    noise: number;
  };
  colors: {
    /** pattern: colour by which neighbourhood fired the cell; run: by how long it has stayed alive. */
    colorBy: (typeof COLOR_MODES)[number];
    palette: string[];
    /** Rows for the run colour to travel along the palette. */
    runScale: number;
    /** Rows over which the history dims. */
    history: number;
    /** Light on the newest rows. */
    head: string;
    headGain: number;
  };
}

/** Pure rule step on a ring of cells, for tests and reference. */
export function elementaryRow(rule: number, row: ArrayLike<number>): number[] {
  const n = row.length;
  return Array.from({ length: n }, (_, i) => {
    const idx = (row[(i - 1 + n) % n] << 2) | (row[i] << 1) | row[(i + 1) % n];
    return (rule >> idx) & 1;
  });
}

const STEP = /* glsl */ `
uniform int uRule;
uniform float uNoise;

vec4 stepCell(ivec2 c) {
  int head = uGen % uGrid.y;
  int nextRow = head + 1 >= uGrid.y ? 0 : head + 1;
  vec4 s = texelFetch(uState, c, 0);
  if (c.y != nextRow) return vec4(s.rgb, 0.0);   // history is kept as it is
  ivec2 p = ivec2(c.x, head);
  vec4 above = cell(p);
  int l = int(cell(p + ivec2(-1, 0)).r + 0.5);
  int m = int(above.r + 0.5);
  int r = int(cell(p + ivec2(1, 0)).r + 0.5);
  int idx = l * 4 + m * 2 + r;
  int v = (uRule >> idx) & 1;
  if (uNoise > 0.0 && rand(c, 3u) < uNoise) v = 1 - v;
  float run = v == 1 ? (m == 1 ? above.g + 1.0 : 0.0) : 0.0;
  return vec4(float(v), run, float(idx), v != m ? 1.0 : 0.0);
}`;

// The brush only acts on the newest row, wherever the pointer is.
const PAINT = /* glsl */ `
#define BRUSH_SPACE
vec2 brushSpace(ivec2 c) {
  return vec2(float(c.x) + 0.5, uCenter.y);
}

vec4 paintCell(vec4 old, ivec2 c, float rnd, int mode) {
  if (c.y != uGen % uGrid.y) return old;
  if (mode == 1) return vec4(0.0, 0.0, old.b, 1.0);
  return rnd < 0.5 ? vec4(1.0, 0.0, old.b, 1.0) : vec4(0.0, 0.0, old.b, 1.0);
}`;

const SHADE = /* glsl */ `
uniform vec3 uPalette[${MAX_PALETTE}];
uniform int uPaletteSize;
uniform int uColorBy;
uniform float uRunScale;
uniform float uHistory;
uniform vec3 uHead;
uniform float uHeadGain;

vec3 ramp(float t) {
  float x = clamp(t, 0.0, 1.0) * float(uPaletteSize - 1);
  int i = min(int(floor(x)), uPaletteSize - 2);
  return mix(uPalette[i], uPalette[i + 1], smoothstep(0.0, 1.0, x - float(i)));
}

vec4 shadeCell(ivec2 c) {
  int age = c.y;                                 // display row 0 is the newest generation
  // Rows not yet written since the seed stay dark, and so does the oldest row,
  // so the picture does not wrap the newest row onto its top edge.
  if (age > uGen || age >= uGrid.y - 1) return vec4(0.0);
  int row = uGen % uGrid.y - age;
  if (row < 0) row += uGrid.y;
  vec4 s = texelFetch(uState, ivec2(c.x, row), 0);
  if (s.r < 0.5) return vec4(0.0);
  vec3 col = uColorBy == 0 ? uPalette[int(s.b + 0.5) % uPaletteSize] : ramp(1.0 - exp(-s.g / uRunScale));
  float fade = exp(-float(age) / uHistory);
  float lead = exp(-float(age) / 2.5) * uHeadGain;
  return vec4(col * (0.3 + 0.7 * fade) + uHead * lead, 0.25 + 0.75 * fade + lead);
}`;

export function elementaryRule(): AutomatonRule<ElementarySettings> {
  const pal = new Float32Array(MAX_PALETTE * 3);
  return {
    step: STEP,
    paint: PAINT,
    shade: SHADE,
    uniforms(p: Program, s: ElementarySettings) {
      pal.fill(0);
      s.colors.palette.slice(0, MAX_PALETTE).forEach((c, i) => pal.set(hexToLinear(c), i * 3));
      p.int('uRule', Math.round(s.rule.rule) & 255)
        .float('uNoise', s.rule.noise)
        .vec3v('uPalette', pal)
        .int('uPaletteSize', Math.min(s.colors.palette.length, MAX_PALETTE))
        .int('uColorBy', COLOR_MODES.indexOf(s.colors.colorBy))
        .float('uRunScale', s.colors.runScale)
        .float('uHistory', s.colors.history)
        .vec3('uHead', hexToLinear(s.colors.head))
        .float('uHeadGain', s.colors.headGain);
    },
    seed(s, nx, ny, random) {
      // Generation 0 is row 0; the rest of the history starts empty.
      const data = new Float32Array(nx * ny * 4);
      const set = (x: number) => data.set([1, 0, 0, 1], x * 4);
      if (s.rule.start === 'single cell') set(Math.floor(nx / 2));
      else for (let x = 0; x < nx; x++) if (random() < s.rule.density) set(x);
      return data;
    },
    stalled(mean, _s, grid) {
      // Only the newest row carries change flags: stalled when it repeats the row before.
      return mean[3] * grid.ny < 0.002;
    },
  };
}
