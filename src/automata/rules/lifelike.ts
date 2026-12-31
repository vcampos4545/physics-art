// Life-like rules and their "Generations" extension, shared by the Life and
// Brain pieces. A rule "B3/S23" gives the live-neighbour counts (Moore
// neighbourhood) at which a dead cell is born and a live cell survives. A
// Generations rule "B2/S/C3" adds dying states: a live cell that does not
// survive passes through states 2 .. C-1 before it is dead again, and only
// state 1 counts as a live neighbour. Plain Life is C = 2.
//
// State texel:  r = state (0 dead, 1 alive, 2.. dying)
//               g = generations alive (kept after death, for the trail colour)
//               b = trail: 1 while alive, then fading by a factor each generation
//               a = 1 if the cell changed this generation

import type { Program } from '../../gl/gl';
import { hexToLinear } from '../../lib/color';
import { type Schema, choice, color, num, palette } from '../../lib/settings';
import type { AutomatonRule } from '../engine';
import type { AutomatonSettings } from '../settings';

export interface LifelikeRule {
  /** Bit n set: a dead cell with n live neighbours is born. */
  birth: number;
  /** Bit n set: a live cell with n live neighbours survives. */
  survive: number;
  /** Number of states, 2 for plain Life. */
  states: number;
}

/** Parse "B3/S23" or "B2/S/C3", optionally after a name ("Conway B3/S23"). */
export function parseRule(text: string): LifelikeRule {
  const m = /B([0-8]*)\/S([0-8]*)(?:\/C(\d+))?\s*$/i.exec(text.trim());
  if (!m) throw new Error(`Not a Life-like rule: ${text}`);
  const mask = (digits: string) => [...digits].reduce((acc, d) => acc | (1 << Number(d)), 0);
  const states = m[3] ? Number(m[3]) : 2;
  if (states < 2 || states > 64) throw new Error(`Rule ${text}: states must be 2-64`);
  return { birth: mask(m[1]), survive: mask(m[2]), states };
}

export interface LifelikeSettings extends AutomatonSettings {
  rule: {
    /** A rule string, with its name. */
    rule: string;
    /** Share of cells alive in a fresh soup (seeding, sowing and drawing). */
    density: number;
    /** Generations for a dead cell's trail to fade to 1/e. */
    trail: number;
  };
  colors: {
    /** Live cells, from newborn to long-lived. */
    alive: string[];
    /** Generations for a live cell's colour to travel along the gradient. */
    ageScale: number;
    /** Dying (refractory) states of Generations rules. */
    dying: string;
    /** The fading trail left where cells lived. */
    trail: string;
    trailGain: number;
  };
}

export function lifelikeSchema(rules: readonly string[]): Schema {
  return {
    'rule.rule': choice(rules, 'rule'),
    'rule.density': num(0.02, 0.9, 0.01, 'soup density'),
    'rule.trail': num(0.5, 200, 0.5, 'trail (generations)'),
    'colors.alive': palette('alive', 3, 3),
    'colors.ageScale': num(1, 500, 1, 'age scale (generations)'),
    'colors.dying': color('dying'),
    'colors.trail': color('trail'),
    'colors.trailGain': num(0, 2, 0.01, 'trail brightness'),
  };
}

const STEP = /* glsl */ `
uniform int uBirth;
uniform int uSurvive;
uniform int uStates;
uniform float uTrailDecay;

int stateOf(vec4 s) { return int(s.r + 0.5); }

vec4 stepCell(ivec2 c) {
  vec4 s = cell(c);
  int st = stateOf(s);
  int n = 0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      n += stateOf(cell(c + ivec2(x, y))) == 1 ? 1 : 0;
    }
  }
  int next;
  if (st == 0) next = ((uBirth >> n) & 1) == 1 ? 1 : 0;
  else if (st == 1) next = ((uSurvive >> n) & 1) == 1 ? 1 : (uStates > 2 ? 2 : 0);
  else next = st + 1 >= uStates ? 0 : st + 1;
  float age = next == 1 ? (st == 1 ? s.g + 1.0 : 0.0) : s.g;
  float trail = next == 1 ? 1.0 : s.b * uTrailDecay;
  return vec4(float(next), age, trail, next != st ? 1.0 : 0.0);
}`;

const PAINT = /* glsl */ `
uniform float uDensity;

vec4 paintCell(vec4 old, ivec2 c, float rnd, int mode) {
  if (mode == 1) return vec4(0.0, old.g, old.b, 1.0);         // erase, leaving the trail
  if (rnd < uDensity) return vec4(1.0, 0.0, 1.0, 1.0);        // a live cell
  return mode == 2 ? vec4(0.0, old.g, old.b, 0.0) : old;      // sowing clears the rest of the patch
}`;

const SHADE = /* glsl */ `
uniform int uStates;
uniform vec3 uAlive[3];
uniform vec3 uDying;
uniform vec3 uTrail;
uniform float uAgeScale;
uniform float uTrailGain;

vec4 shadeCell(ivec2 c) {
  vec4 s = cell(c);
  int st = int(s.r + 0.5);
  vec3 life = ramp3(uAlive[0], uAlive[1], uAlive[2], 1.0 - exp(-s.g / uAgeScale));
  if (st == 1) return vec4(life, 1.0);
  // The trail: a brief afterglow in the cell's own colour, then the trail tint.
  float tr = clamp(s.b, 0.0, 1.0);
  vec3 ghost = (uTrail * tr + life * (0.3 * pow(tr, 6.0))) * uTrailGain;
  if (st >= 2) {
    float k = 1.0 - float(st - 2) / float(max(uStates - 2, 1));
    return vec4(uDying * (0.35 + 0.65 * k) + ghost, 0.5 * k);
  }
  return vec4(ghost, 0.15);
}`;

/** The rule half of the Life and Brain pieces. */
export function lifelikeRule<S extends LifelikeSettings>(): AutomatonRule<S> {
  const alive = new Float32Array(9);
  return {
    step: STEP,
    paint: PAINT,
    shade: SHADE,
    uniforms(p: Program, s: S) {
      const r = parseRule(s.rule.rule);
      s.colors.alive.forEach((c, i) => alive.set(hexToLinear(c), i * 3));
      p.int('uBirth', r.birth)
        .int('uSurvive', r.survive)
        .int('uStates', r.states)
        .float('uTrailDecay', Math.exp(-1 / Math.max(s.rule.trail, 1e-3)))
        .float('uDensity', s.rule.density)
        .vec3v('uAlive', alive)
        .vec3('uDying', hexToLinear(s.colors.dying))
        .vec3('uTrail', hexToLinear(s.colors.trail))
        .float('uAgeScale', s.colors.ageScale)
        .float('uTrailGain', s.colors.trailGain);
    },
    seed(s, nx, ny, random) {
      return soup(nx, ny, s.rule.density, random);
    },
    stalled(mean, _s, _grid, steady) {
      // Dead; nearly frozen (fewer than 0.25% of cells changing per
      // generation); or settled into still lifes, oscillators and the odd
      // glider, so the population has not moved for 5 checks.
      return mean[0] < 1e-4 || mean[3] < 0.0025 || steady >= 5;
    },
  };
}

/** A grid of random live cells at the given density. */
export function soup(nx: number, ny: number, density: number, random: () => number): Float32Array {
  const data = new Float32Array(nx * ny * 4);
  for (let i = 0; i < nx * ny; i++) {
    if (random() < density) data.set([1, 0, 1, 1], i * 4);
  }
  return data;
}
