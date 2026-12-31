// Cyclic cellular automaton (Griffeath). Each cell holds one of N states. A
// cell in state k advances to k+1 (mod N) when at least T cells within range R
// of it are already in state k+1. From random noise this grows rotating
// spirals that never settle.
//
// State texel:  r = state k (0 .. N-1)
//               g = generations since the cell last advanced
//               a = 1 if the cell advanced this generation

import type { Program } from '../../gl/gl';
import { hexToLinear } from '../../lib/color';
import type { AutomatonRule } from '../../automata/engine';
import type { AutomatonSettings } from '../../automata/settings';

export const NEIGHBORHOODS = ['von Neumann', 'Moore'] as const;
export const MAX_RANGE = 4;
export const MAX_PALETTE = 6;

export interface CyclicSettings extends AutomatonSettings {
  rule: {
    states: number;
    threshold: number;
    range: number;
    neighborhood: (typeof NEIGHBORHOODS)[number];
  };
  colors: {
    /** Colours the states cycle through (wrapping back to the first). */
    palette: string[];
    /** Light on the band of state 0, which draws the spiral arms. */
    arm: string;
    armGain: number;
    /** How sharply brightness peaks at the crest of each wave (state 0); 0 = flat. */
    contrast: number;
    /** Brightness in the troughs, between crests. */
    floor: number;
    /** Brightness of cells that have stopped advancing (debris between spirals). */
    rest: number;
    /** Generations a cell may wait before it counts as resting. */
    restAfter: number;
  };
}

const STEP = /* glsl */ `
uniform int uStates;
uniform int uThreshold;
uniform int uRange;
uniform int uVonNeumann;

vec4 stepCell(ivec2 c) {
  vec4 s = cell(c);
  int k = int(s.r + 0.5);
  int next = k + 1 >= uStates ? 0 : k + 1;
  int count = 0;
  for (int y = -${MAX_RANGE}; y <= ${MAX_RANGE}; y++) {
    if (abs(y) > uRange) continue;
    for (int x = -${MAX_RANGE}; x <= ${MAX_RANGE}; x++) {
      if (abs(x) > uRange || (x == 0 && y == 0)) continue;
      if (uVonNeumann == 1 && abs(x) + abs(y) > uRange) continue;
      if (int(cell(c + ivec2(x, y)).r + 0.5) == next) count++;
    }
  }
  bool advance = count >= uThreshold;
  return advance ? vec4(float(next), 0.0, 0.0, 1.0) : vec4(float(k), s.g + 1.0, 0.0, 0.0);
}`;

const PAINT = /* glsl */ `
uniform int uStates;

vec4 paintCell(vec4 old, ivec2 c, float rnd, int mode) {
  if (mode == 1) return vec4(0.0, 0.0, 0.0, 1.0);              // erase to state 0
  return vec4(floor(rnd * float(uStates)), 0.0, 0.0, 1.0);    // fresh noise
}`;

const SHADE = /* glsl */ `
uniform int uStates;
uniform vec3 uPalette[${MAX_PALETTE}];
uniform int uPaletteSize;
uniform vec3 uArm;
uniform float uArmGain;
uniform float uContrast;
uniform float uFloor;
uniform float uRest;
uniform float uRestAfter;

vec3 cyclicRamp(float t) {
  float x = fract(t) * float(uPaletteSize);
  int i = int(floor(x));
  int j = i + 1 >= uPaletteSize ? 0 : i + 1;
  return mix(uPalette[i], uPalette[j], smoothstep(0.0, 1.0, fract(x)));
}

vec4 shadeCell(ivec2 c) {
  vec4 s = cell(c);
  int k = int(s.r + 0.5);
  float phase = s.r / float(uStates);
  // Each state is a phase of a travelling wave: bright at the crest, dark in the trough.
  float crest = pow(0.5 + 0.5 * cos(6.2831853 * phase), uContrast);
  vec3 col = cyclicRamp(phase) * mix(uFloor, 1.0, crest);
  // Cells inside a spiral advance every few generations; debris waits.
  float moving = exp(-max(s.g - uRestAfter, 0.0) / (uRestAfter + 1.0));
  col *= mix(uRest, 1.0, moving);
  float arm = k == 0 ? uArmGain * moving : 0.0;
  // Only the arms glow: the bands cover the whole picture, so blooming them would fog it.
  return vec4(col + uArm * arm, arm);
}`;

export function cyclicRule(): AutomatonRule<CyclicSettings> {
  const pal = new Float32Array(MAX_PALETTE * 3);
  return {
    step: STEP,
    paint: PAINT,
    shade: SHADE,
    uniforms(p: Program, s: CyclicSettings) {
      pal.fill(0);
      s.colors.palette.slice(0, MAX_PALETTE).forEach((c, i) => pal.set(hexToLinear(c), i * 3));
      p.int('uStates', s.rule.states)
        .int('uThreshold', s.rule.threshold)
        .int('uRange', s.rule.range)
        .int('uVonNeumann', s.rule.neighborhood === 'von Neumann' ? 1 : 0)
        .vec3v('uPalette', pal)
        .int('uPaletteSize', Math.min(s.colors.palette.length, MAX_PALETTE))
        .vec3('uArm', hexToLinear(s.colors.arm))
        .float('uArmGain', s.colors.armGain)
        .float('uContrast', s.colors.contrast)
        .float('uFloor', s.colors.floor)
        .float('uRest', s.colors.rest)
        .float('uRestAfter', s.colors.restAfter);
    },
    seed(s, nx, ny, random) {
      const data = new Float32Array(nx * ny * 4);
      for (let i = 0; i < nx * ny; i++) data[i * 4] = Math.floor(random() * s.rule.states);
      return data;
    },
    stalled(mean) {
      // Frozen: almost no cell advanced this generation.
      return mean[3] < 0.002;
    },
  };
}
