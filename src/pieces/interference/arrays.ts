// The phased arrays of a scene at a moment in time: where each array sits,
// where its elements are, how each element is weighted and phased to steer,
// focus or twist the beam, and which frequency band it sings in. Every slow
// drift (sweep, focus, element count, spacing, wavelength, orbit) is a pure
// function of time and seed, so a frame can be rebuilt from scratch.

import { createNoise3D } from '../../lib/noise';
import { mulberry32 } from '../../lib/random';
import { type Emitter, TAU, type Vec2, elementWeights, focusPhases, steerPhases } from './physics';
import { CHORDS, type InterferenceSettings } from './settings';

/** Most emitters the shaders take (arrays plus placed point sources). */
export const MAX_EMITTERS = 256;
/** Most point sources the pointer can place. */
export const MAX_EXTRAS = 8;
export const MAX_BANDS = 3;

export interface ArrayState {
  center: Vec2;
  /** Unit vector along the elements. */
  axis: Vec2;
  /** Unit vector of broadside, where an unsteered beam goes. */
  normal: Vec2;
  /** Current steering angle from broadside, radians. */
  steer: number;
  /** Point the array focuses on, or null for a far-field beam. */
  focus: Vec2 | null;
  band: number;
  /** Element count right now (fractional while it animates). */
  count: number;
  /** Element spacing right now, in wavelengths. */
  spacing: number;
  emitters: Emitter[];
}

export interface Band {
  /** Frequency ratio to the first band. */
  ratio: number;
  /** Wavenumber, radians per screen height. */
  k: number;
  start: number;
  count: number;
}

export interface Frame {
  arrays: ArrayState[];
  bands: Band[];
  /** Every emitter, band by band. */
  emitters: Emitter[];
  /** Wavelength of the first band right now. */
  wavelength: number;
}

export interface FrameInput {
  settings: InterferenceSettings;
  /** Simulated seconds. */
  time: number;
  /** Canvas width / height. */
  aspect: number;
  /** A point the pointer holds: every array focuses there. */
  pointer?: Vec2 | null;
  /** Point sources placed by hand (first band, in phase). */
  extras?: readonly Vec2[];
  /** Keep the wavelength fixed (the wave solver's medium sets it). */
  fixedWavelength?: boolean;
}

const rot = (v: Vec2, a: number): Vec2 => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];

/** Arrays a scene places: centre and broadside direction, before the orbit. */
function placements(scene: InterferenceSettings['scene'], aspect: number): { center: Vec2; normal: Vec2; geometry: 'line' | 'ring' | 'scatter' }[] {
  const w = aspect / 2;
  switch (scene) {
    case 'single':
      return [{ center: [-w + 0.12, 0], normal: [1, 0], geometry: 'line' }];
    case 'horizon':
      return [{ center: [0, -0.44], normal: [0, 1], geometry: 'line' }];
    case 'facing':
      return [
        { center: [-w + 0.12, 0], normal: [1, 0], geometry: 'line' },
        { center: [w - 0.12, 0], normal: [-1, 0], geometry: 'line' },
      ];
    case 'triangle': {
      const r = 0.38;
      return [0, 1, 2].map((i) => {
        const a = Math.PI / 2 + (i * TAU) / 3;
        const c: Vec2 = [r * Math.cos(a) * Math.min(1.25, aspect), r * Math.sin(a)];
        const len = Math.hypot(c[0], c[1]);
        return { center: c, normal: [-c[0] / len, -c[1] / len] as Vec2, geometry: 'line' as const };
      });
    }
    case 'ring':
      return [{ center: [0, 0], normal: [0, 1], geometry: 'ring' }];
    case 'scatter':
      return [{ center: [0, 0], normal: [0, 1], geometry: 'scatter' }];
  }
}

/** Build the emitters of every array at a moment in time. */
export function buildFrame(input: FrameInput): Frame {
  const { settings: s, time: t, aspect } = input;
  const a = s.array;
  const noise = noiseFor(s.seed);
  const breathe = a.breathe;
  // slow drifts, each its own noise channel
  const drift = (channel: number, rate: number) => noise(t * rate, channel * 7.31, 0.5);
  const wavelength = input.fixedWavelength ? s.waves.wavelength : s.waves.wavelength * (1 + 0.22 * breathe * drift(1, 0.021));
  const chord = CHORDS[s.waves.chord];
  const unison = s.waves.chord === 'unison';
  const orbit = (a.orbit * Math.PI / 180) * t;

  const arrays: ArrayState[] = placements(s.scene, aspect).map((p, i) => {
    const band = unison ? 0 : Math.min(i, MAX_BANDS - 1);
    const lam = wavelength / chord[band];
    const k = TAU / lam;
    const count = clamp(a.elements * (1 + 0.38 * breathe * drift(10 + i, 0.017)), 2, 64);
    const spacing = clamp(a.spacing * (1 + 0.5 * breathe * drift(20 + i, 0.013)), 0.15, 2.5);
    const center = rot(p.center, orbit);
    const normal = rot(p.normal, orbit);
    const axis: Vec2 = [normal[1], -normal[0]];
    const phase = (i * TAU) / 3;
    const steer = ((a.steer + a.sweep * Math.sin((TAU * t) / a.sweepPeriod + phase)) * Math.PI) / 180 + 0.08 * breathe * drift(30 + i, 0.05);
    const dir: Vec2 = [normal[0] * Math.cos(steer) + axis[0] * Math.sin(steer), normal[1] * Math.cos(steer) + axis[1] * Math.sin(steer)];

    const weights = elementWeights(count, a.taper);
    const d = spacing * lam;
    let positions: Vec2[];
    let angles: number[] = [];
    if (p.geometry === 'ring') {
      const radius = (count * d) / TAU;
      angles = weights.map((_, n) => (TAU * n) / count + orbit);
      positions = angles.map((th) => [center[0] + radius * Math.cos(th), center[1] + radius * Math.sin(th)]);
    } else if (p.geometry === 'scatter') {
      positions = scatter(s.seed, weights.length, count * d * 0.22 + 0.15, aspect, t, breathe, noise);
    } else {
      positions = weights.map((_, n) => {
        const off = (n - (count - 1) / 2) * d;
        return [center[0] + axis[0] * off, center[1] + axis[1] * off];
      });
    }

    let focus: Vec2 | null = null;
    if (input.pointer) focus = input.pointer;
    else if (a.focus > 0) {
      const range = a.focus * (1 + 0.25 * breathe * drift(40 + i, 0.03));
      focus = p.geometry === 'line'
        ? [center[0] + dir[0] * range, center[1] + dir[1] * range]
        : wander(noise, t, i, a.focus, aspect);
    }
    // a ring with a charge and no focus is a pure vortex: its phase only winds
    const vortex = a.vortex > 0 && p.geometry === 'ring';
    const phases = focus
      ? focusPhases(positions, center, focus, k)
      : vortex ? positions.map(() => 0) : steerPhases(positions, center, dir, k);
    if (vortex) angles.forEach((th, n) => (phases[n] += a.vortex * (th - orbit)));
    const steerNow = focus ? angleTo(center, normal, axis, focus) : steer;
    return {
      center,
      axis,
      normal,
      steer: steerNow,
      focus,
      band,
      count,
      spacing,
      emitters: positions.map(([x, y], n) => ({ x, y, phase: phases[n], amp: weights[n] })),
    };
  });

  // gather the emitters band by band
  const bands: Band[] = [];
  const emitters: Emitter[] = [];
  const bandCount = unison ? 1 : Math.min(arrays.length, MAX_BANDS);
  for (let b = 0; b < bandCount; b++) {
    const start = emitters.length;
    for (const arr of arrays) if (arr.band === b) emitters.push(...arr.emitters);
    if (b === 0) for (const [x, y] of (input.extras ?? []).slice(0, MAX_EXTRAS)) emitters.push({ x, y, phase: 0, amp: 1 });
    bands.push({ ratio: chord[b], k: (TAU * chord[b]) / wavelength, start, count: emitters.length - start });
  }
  if (emitters.length > MAX_EMITTERS) throw new Error(`Too many emitters: ${emitters.length}`);
  return { arrays, bands, emitters, wavelength };
}

function angleTo(center: Vec2, normal: Vec2, axis: Vec2, p: Vec2): number {
  const dx = p[0] - center[0], dy = p[1] - center[1];
  return Math.atan2(dx * axis[0] + dy * axis[1], dx * normal[0] + dy * normal[1]);
}

/** A focus point wandering slowly around the centre. */
function wander(noise: Noise, t: number, i: number, reach: number, aspect: number): Vec2 {
  const r = Math.min(0.42, 0.12 + reach * 0.2);
  return [noise(t * 0.03, 50 + i, 0.2) * r * Math.min(aspect, 1.6) * 1.6, noise(t * 0.03, 60 + i, 0.7) * r * 1.6];
}

/** Seeded random element positions in a disc, each drifting gently. */
function scatter(seed: number, m: number, radius: number, aspect: number, t: number, breathe: number, noise: Noise): Vec2[] {
  const rand = mulberry32(seed * 7919 + 13);
  const r = Math.min(radius, 0.46);
  const out: Vec2[] = [];
  for (let n = 0; n < m; n++) {
    const rr = r * Math.sqrt(0.08 + 0.92 * rand());
    const th = TAU * rand();
    const jitter = 0.04 * (0.3 + breathe);
    out.push([
      rr * Math.cos(th) * Math.min(aspect, 1.8) + jitter * noise(t * 0.02, n * 1.7, 3.1),
      rr * Math.sin(th) + jitter * noise(t * 0.02, n * 1.7, 5.3),
    ]);
  }
  return out;
}

type Noise = (x: number, y: number, z: number) => number;
const noiseCache = new Map<number, Noise>();
function noiseFor(seed: number): Noise {
  let n = noiseCache.get(seed);
  if (!n) {
    n = createNoise3D(seed);
    noiseCache.set(seed, n);
  }
  return n;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Pack emitters into the vec4 layout the shaders read: x, y, phase, amplitude. */
export function packEmitters(emitters: readonly Emitter[], out = new Float32Array(MAX_EMITTERS * 4)): Float32Array {
  out.fill(0);
  emitters.slice(0, MAX_EMITTERS).forEach((e, i) => out.set([e.x, e.y, wrapPhase(e.phase), e.amp], i * 4));
  return out;
}

export function wrapPhase(p: number): number {
  return p - TAU * Math.floor(p / TAU);
}
