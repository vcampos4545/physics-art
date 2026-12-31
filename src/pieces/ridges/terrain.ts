// The ridges on the CPU: how motion accumulates, where each line stands and
// how strongly it shows, and the height of the terrain along it. The height
// shader (shaders.ts) evaluates the same formula with the same permutation
// table; the GPU tests hold the two together.

import { createNoise3D } from '../../lib/noise';
import { mulberry32 } from '../../lib/random';
import { MAX_OCTAVES, type RidgeSettings } from './settings';

export type Noise3 = (x: number, y: number, z: number) => number;

/**
 * Distance along the flight is wrapped at this many noise cells. The noise
 * repeats every 256 cells and its slowest layer (the valley's course) runs at
 * a quarter of the base frequency, so the wrap is invisible, and coordinates
 * stay small enough for 32-bit floats however long the piece runs.
 */
export const Z_WRAP = 1024;
const PERIOD = 256;

/** Rates at full weight and speed 1. */
export const RATES = {
  /** World units per second. */
  fly: 0.55,
  /** Noise cells of time per second. */
  morph: 0.11,
  /** Noise cells sideways per second. */
  wind: 0.22,
  /** Pulses per second. */
  pulse: 0.1,
};

/** World distance from one wave pulse to the next. */
export const PULSE_LENGTH = 6;
/** Seconds the motion weights take to ease to a new setting. */
const EASE = 1.2;

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const wrap = (x: number, period: number) => x - Math.floor(x / period) * period;

export interface Weights {
  fly: number;
  morph: number;
  wind: number;
  pulse: number;
}

/** The weights the settings ask for: the lead motion in full, the others as mixed in. */
export function targetWeights(m: RidgeSettings['motion']): Weights {
  return {
    fly: m.mode === 'fly' ? 1 : m.fly,
    morph: m.mode === 'morph' ? 1 : m.morph,
    wind: m.mode === 'wind' ? 1 : m.wind,
    pulse: m.pulse,
  };
}

/**
 * Everything that has moved so far. Distances are accumulated rather than
 * derived from time, so changing a speed, a spacing or the lead motion bends
 * the path from here on and never makes the picture jump.
 */
export interface MotionState {
  weights: Weights;
  /** Flight distance in noise cells, wrapped at Z_WRAP. */
  noiseZ: number;
  /** How far the nearest line has come towards its exit, 0..1 line spacings. */
  rowPhase: number;
  /** Serial number of the nearest line. */
  rowIndex: number;
  morph: number;
  wind: number;
  /** Phase of the wave pulses at the camera, 0..1. */
  pulse: number;
  clock: number;
}

export function initialMotion(s: RidgeSettings): MotionState {
  return { weights: targetWeights(s.motion), noiseZ: 0, rowPhase: 0, rowIndex: 0, morph: 0, wind: 0, pulse: 0, clock: 0 };
}

/** Move on by dt seconds. */
export function advanceMotion(st: MotionState, s: RidgeSettings, dt: number): void {
  const w = st.weights;
  const target = targetWeights(s.motion);
  const k = 1 - Math.exp(-dt / EASE);
  for (const key of Object.keys(target) as Array<keyof Weights>) w[key] += (target[key] - w[key]) * k;

  const t = dt * s.motion.speed;
  const dz = RATES.fly * w.fly * t;
  st.clock += t;
  st.noiseZ = wrap(st.noiseZ + dz * s.terrain.scale, Z_WRAP);
  st.rowPhase += dz / s.lines.spacing;
  const passed = Math.floor(st.rowPhase);
  st.rowPhase -= passed;
  st.rowIndex += passed;
  st.morph += RATES.morph * w.morph * t;
  st.wind += RATES.wind * w.wind * t;
  st.pulse = wrap(st.pulse + RATES.pulse * t + dz / PULSE_LENGTH, 1);
}

// ---- the lines ------------------------------------------------------------

export interface Row {
  /** Serial number; a line keeps it from the horizon to its exit. */
  index: number;
  /** Distance from the camera. */
  z: number;
  /** Position along the flight, in noise cells. */
  noiseZ: number;
  /** 0 at the horizon rising to 1: scales the height and the opacity. */
  rise: number;
  /** 1, falling to 0 as the line leaves in front. */
  exit: number;
  /** 0..1: thinned out where lines crowd together. */
  density: number;
  /** 0 at the nearest line, 1 at the farthest. */
  depth: number;
}

/** Largest power of two dividing a line's number: lines of high rank stay visible farthest. */
export function rank(index: number): number {
  if (index === 0) return 30;
  return 31 - Math.clz32(index & -index);
}

/**
 * The lines from nearest to farthest. `pixels` is the canvas height in CSS
 * pixels, which decides where lines would crowd together.
 */
export function buildRows(s: RidgeSettings, st: MotionState, pixels: number): Row[] {
  const { count, spacing, minGap } = s.lines;
  const { near } = s.view;
  const span = count * spacing;
  const far = near + span;
  const riseBand = span * 0.35;
  const exitBand = Math.min(span * 0.3, Math.max(3 * spacing, near * 0.08));
  const relief = Math.max(s.view.height, 0.4 * s.terrain.amplitude, 0.1);
  const rows: Row[] = [];
  for (let j = 0; j < count; j++) {
    const z = near + (j + 1 - st.rowPhase) * spacing;
    const index = st.rowIndex + j;
    const gap = (s.view.lens * relief * spacing * pixels) / (z * z);
    rows.push({
      index,
      z,
      noiseZ: wrap(st.noiseZ + z * s.terrain.scale, Z_WRAP),
      rise: 1 - smoothstep(far - riseBand, far, z),
      exit: smoothstep(near, near + exitBand, z),
      density: minGap > 0 ? smoothstep(0.5 * minGap, 1.1 * minGap, gap * 2 ** rank(index)) : 1,
      depth: (z - near) / span,
    });
  }
  return rows;
}

/** A line's own random number, 0..1. */
export function rowHash(index: number): number {
  return mulberry32(Math.imul(index + 1, 0x9e3779b1))();
}

// ---- the terrain ------------------------------------------------------------

/** Where each noise layer is read: offsets per octave, already wrapped to the noise period. */
export interface Layers {
  /** x, z and time offset per octave. */
  octaves: Array<[number, number, number]>;
  warpX: [number, number, number];
  warpZ: [number, number, number];
  drift: [number, number, number];
  course: [number, number, number];
}

export function buildLayers(seed: number, st: MotionState): Layers {
  const rand = mulberry32(seed ^ 0x51d9e);
  // Fixed offsets keep the octaves' lattices from lining up.
  const at = (vx: number, vt: number): [number, number, number] => {
    const [ox, oz, ot] = [rand() * PERIOD, rand() * PERIOD, rand() * PERIOD];
    return [wrap(ox - st.wind * vx, PERIOD), oz, wrap(ot + st.morph * vt, PERIOD)];
  };
  // Small features ride a little faster on the wind and change a little faster.
  const octaves = Array.from({ length: MAX_OCTAVES }, (_, o) => at(2 ** o * (1 + 0.12 * o), 1.45 ** o));
  return { octaves, warpX: at(0.35, 0.6), warpZ: at(0.35, 0.6), drift: at(0.25, 1.4), course: at(0, 0) };
}

export interface TerrainFrame {
  settings: RidgeSettings;
  layers: Layers;
  weights: Weights;
  /** Pulse phase at the camera. */
  pulse: number;
}

export function buildTerrain(s: RidgeSettings, st: MotionState): TerrainFrame {
  return { settings: s, layers: buildLayers(s.seed, st), weights: { ...st.weights }, pulse: st.pulse };
}

/** Sideways position of the valley floor, world units. */
export function valleyCourse(noise: Noise3, layers: Layers, noiseZ: number, width: number): number {
  const c = layers.course;
  return 2.2 * width * noise(c[0], noiseZ * 0.25 + c[1], c[2]);
}

export interface Sample {
  /** World units above the plain. */
  height: number;
  /** 0..1 height for colouring. */
  tone: number;
  /** 0..1 strength of the pulse passing here. */
  pulse: number;
  /** 0..1 slowly drifting field for colour, mist and stroke. */
  drift: number;
}

/**
 * The terrain at world position x on a line. `dx` is the world distance
 * between neighbouring points, used to fade out octaves too fine for them.
 */
export function sampleTerrain(noise: Noise3, f: TerrainFrame, x: number, row: Pick<Row, 'z' | 'noiseZ' | 'rise'>, dx: number): Sample {
  const { terrain: t } = f.settings;
  const L = f.layers;
  const zn = row.noiseZ;
  const u = x * t.scale;
  const warp = t.warp * (0.3 + 0.7 * f.weights.wind);
  let px = u, pz = zn;
  px += warp * noise(u * 0.5 + L.warpX[0], zn * 0.5 + L.warpX[1], L.warpX[2]);
  pz += 0.6 * warp * noise(u * 0.5 + L.warpZ[0], zn * 0.5 + L.warpZ[1], L.warpZ[2]);
  const o0 = L.octaves[0];
  // Wind leans the big forms over: the surface is pushed sideways by its own height.
  px += 0.5 * f.weights.wind * noise(px + o0[0], pz + o0[1], o0[2]);

  let sum = 0, power = 0, amp = 1, freq = 1;
  for (let o = 0; o < t.octaves; o++) {
    const [ox, oz, ot] = L.octaves[o];
    const v = noise(px * freq + ox, pz * freq + oz, ot);
    const sharp = 0.5 - 1.8 * Math.sqrt(v * v + 0.0006);
    const band = 1 - smoothstep(0.18, 0.45, freq * dx * t.scale);
    // Detail gathers on the high ground and leaves the low ground smooth.
    const detail = o === 0 ? 1 : mix(1, clamp(0.3 + (1.2 * sum) / Math.sqrt(power) + 0.5, 0.15, 1.4), 0.65);
    sum += amp * band * detail * mix(v, sharp, t.ridge);
    power += amp * amp;
    amp *= t.roughness;
    freq *= 2;
  }
  const raw = 0.45 + (1.05 * sum) / Math.sqrt(power);
  let tone = Math.pow(0.5 * (raw + Math.sqrt(raw * raw + 0.01)), t.peaks);

  const c = (x - valleyCourse(noise, L, zn, t.valleyWidth)) / t.valleyWidth;
  const open = (1.15 * c * c) / (0.6 + c * c);
  tone *= t.valley >= 0 ? mix(1, open, t.valley) : mix(1, Math.exp(-c * c), -t.valley);

  const d = L.drift;
  const drift = clamp(0.5 + 0.9 * noise(u * 0.5 + d[0], zn * 0.5 + d[1], d[2]), 0, 1);
  // Pulses bow forward in the middle and waver with the drift.
  const phase = f.pulse + (row.z + 0.04 * x * x / (1 + 0.1 * Math.abs(x))) / PULSE_LENGTH + 0.25 * (drift - 0.5);
  const pulse = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * phase), 14);
  const height = (t.amplitude * tone + 0.28 * t.amplitude * f.weights.pulse * pulse) * row.rise;
  return { height, tone, pulse: pulse * f.weights.pulse, drift };
}

export function createTerrainNoise(seed: number): Noise3 {
  return createNoise3D(seed);
}

// ---- the camera -------------------------------------------------------------

export interface Camera {
  x: number;
  height: number;
  lens: number;
  /** Screen height of the horizon; the screen spans -0.5..0.5. */
  horizon: number;
}

/**
 * The camera follows the valley and breathes a little. Tilt shifts the
 * horizon like a view camera's rising front, so uprights stay upright and a
 * screen column always looks along one vertical plane.
 */
export function buildCamera(s: RidgeSettings, st: MotionState, terrain: TerrainFrame, noise: Noise3, pan = 0): Camera {
  const v = s.view;
  const ahead = wrap(st.noiseZ + (v.near + 1.5) * s.terrain.scale, Z_WRAP);
  const course = valleyCourse(noise, terrain.layers, ahead, s.terrain.valleyWidth) * Math.abs(s.terrain.valley);
  const wander = 0.25 * noise(0.5, 3.7, st.clock * 0.05);
  return {
    x: pan + v.sway * (course + wander),
    height: v.height * (1 + 0.12 * v.sway * noise(7.3, 0.5, st.clock * 0.06)),
    lens: v.lens,
    horizon: v.lens * Math.tan((v.tilt * Math.PI) / 180),
  };
}

/** World x seen at screen position sx (screen heights from the centre) at distance z. */
export function worldX(cam: Camera, sx: number, z: number): number {
  return cam.x + (sx * z) / cam.lens;
}

/** Screen height of a point at world height h and distance z. */
export function screenY(cam: Camera, h: number, z: number): number {
  return cam.horizon + (cam.lens * (h - cam.height)) / z;
}

/**
 * Hidden-line removal down one screen column: given each line's screen height
 * from nearest to farthest, which lines are seen? One is hidden when any
 * nearer line stands at least as high.
 */
export function visibleRows(heights: ArrayLike<number>): boolean[] {
  let top = -Infinity;
  return Array.from(heights, (y) => {
    const seen = y > top;
    top = Math.max(top, y);
    return seen;
  });
}
