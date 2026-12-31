import { type RGB, hexToLinear, mixRgb } from '../../lib/color';
import { mulberry32 } from '../../lib/random';
import { MAX_MODES, MAX_STIRRERS } from './shaders/solver';
import type { FluidSettings } from './settings';
import type { DyeSource, ForceInputs, PlumeInputs } from './solver';

// Internal scales that turn the panel's friendly 0..few numbers into
// accelerations in domain units / s^2 (the canvas is one unit tall).
const GYRE_ACCEL = 0.05;
const LARGE_GYRES = 5;
const MEDIUM_GYRES = 11;
const STIRRER_ACCEL = 0.25;
const POINTER_ACCEL = 0.05;
/** Acceleration per unit of plume buoyancy, weight and jet. */
const BUOYANCY_ACCEL = 0.1;
const JET_ACCEL = 0.25;
/** The plume's smoke leaves a wider footprint than its heat, so cool smoke wraps the hot core. */
const SMOKE_SPREAD = 1.4;
/** Loss rate per second at the top of the vent band. */
const VENT_RATE = 3;

/** A drifting Gaussian gyre: a patch of rotational forcing. */
interface Gyre {
  cx: number;
  cy: number;
  ax: number;
  ay: number;
  fx: number;
  fy: number;
  px: number;
  py: number;
  size: number;      // radius multiplier around the octave's scale
  sign: number;      // preferred sense of rotation
  breathe: number;   // frequency of the slow strengthening / weakening
  phase: number;
  octave: 'large' | 'medium';
}

interface StirrerPath {
  cx: number;
  cy: number;
  ax: number;
  ay: number;
  fx: number;
  fy: number;
  px: number;
  py: number;
  wobble: number;
  palette: number;
  spin: number;      // sign of the swirl
}

export interface PointerState {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/**
 * Deterministic, slowly varying forcing. Given the settings' seed it lays
 * out the curl-noise modes and the stirrers' Lissajous paths; each frame it
 * fills the uniform arrays the solver consumes.
 */
export class Forcing {
  private gyres: Gyre[] = [];
  private paths: StirrerPath[] = [];
  readonly forces: ForceInputs = {
    dt: 0,
    drag: 0,
    confinement: 0,
    viscosity: 0,
    modes: new Float32Array(MAX_MODES * 4),
    modeCount: 0,
    stirrers: new Float32Array(MAX_STIRRERS * 4),
    stirrerParams: new Float32Array(MAX_STIRRERS * 4),
    stirrerCount: 0,
  };
  readonly dyeSources: DyeSource[] = [];
  readonly spawnPoints = new Float32Array(MAX_STIRRERS * 4);
  spawnCount = 0;
  /** The plume's inputs this frame, or null when the plume is off. */
  plume: PlumeInputs | null = null;
  private plumePhase = [0, 0, 0];

  constructor(seed: number) {
    this.reseed(seed);
  }

  reseed(seed: number): void {
    const rnd = mulberry32(seed * 7919 + 17);
    this.gyres = [];
    for (let i = 0; i < LARGE_GYRES + MEDIUM_GYRES; i++) {
      const octave = i < LARGE_GYRES ? 'large' : 'medium';
      this.gyres.push({
        cx: 0.1 + rnd() * 0.8,
        cy: 0.1 + rnd() * 0.8,
        ax: 0.1 + rnd() * 0.25,
        ay: 0.1 + rnd() * 0.25,
        fx: 0.5 + rnd(),
        fy: 0.5 + rnd(),
        px: rnd() * Math.PI * 2,
        py: rnd() * Math.PI * 2,
        size: 0.7 + rnd() * 0.6,
        sign: i % 2 === 0 ? 1 : -1,
        breathe: 0.3 + rnd() * 0.7,
        phase: rnd() * Math.PI * 2,
        octave,
      });
    }
    this.paths = [];
    for (let i = 0; i < MAX_STIRRERS; i++) {
      this.paths.push({
        cx: 0.2 + rnd() * 0.6,
        cy: 0.25 + rnd() * 0.5,
        ax: 0.18 + rnd() * 0.22,
        ay: 0.12 + rnd() * 0.18,
        fx: 0.6 + rnd() * 0.8,
        fy: 0.6 + rnd() * 0.8,
        px: rnd() * Math.PI * 2,
        py: rnd() * Math.PI * 2,
        wobble: 0.15 + rnd() * 0.2,
        palette: i,
        spin: rnd() < 0.5 ? -1 : 1,
      });
    }
    this.plumePhase = [rnd() * Math.PI * 2, rnd() * Math.PI * 2, rnd() * Math.PI * 2];
  }

  /**
   * The plume source at time t: it sways sideways around its home position
   * and its jet leans with the sway, on incommensurate periods so the plume
   * never settles into a still column.
   */
  plumeSource(s: FluidSettings, t: number, width: number): PlumeInputs {
    const p = s.plume;
    const w = Math.PI * 2 * p.wobbleSpeed * 0.25;
    const [a, b, c] = this.plumePhase;
    const sway = Math.sin(w * t + a) * 0.7 + Math.sin(2.31 * w * t + b) * 0.3;
    const lean = Math.sin(1.73 * w * t + c) * 0.6 + sway * 0.4;
    const flicker = 1 + 0.25 * p.wobble * Math.sin(3.7 * w * t + b);
    const x = Math.min(width - p.radius, Math.max(p.radius, p.x * width + sway * p.wobble * p.radius * 2));
    const tilt = lean * p.wobble * 0.5;
    const jet = p.jet * JET_ACCEL * flicker;
    return {
      buoyancy: p.buoyancy * BUOYANCY_ACCEL,
      weight: p.weight * BUOYANCY_ACCEL,
      x,
      y: p.y,
      radius: p.radius,
      heat: p.heat * flicker,
      smoke: p.smoke,
      jetX: jet * Math.sin(tilt),
      jetY: jet * Math.cos(tilt),
      ventStart: 1 - p.vent,
      ventRate: p.vent > 0 ? VENT_RATE : 0,
      streakPhase: 3.1 * w * t + a,
      streakDepth: 0.9,
      tagPhase: -1.9 * w * t + c,
    };
  }

  /** Position of stirrer i at time t, with x in [0, width] and y in [0, 1]. */
  stirrerPosition(i: number, t: number, width: number, speed: number): [number, number] {
    const p = this.paths[i];
    // angular rate chosen so the typical linear speed is ~speed domain units / s
    const w = speed / Math.max(0.05, (p.ax + p.ay) * 0.5);
    const x = p.cx + p.ax * Math.sin(p.fx * w * t + p.px) + p.wobble * p.ax * Math.sin(2.7 * p.fx * w * t + p.py);
    const y = p.cy + p.ay * Math.sin(p.fy * w * t + p.py) + p.wobble * p.ay * Math.cos(2.3 * p.fy * w * t + p.px);
    const m = 0.06;
    return [Math.min(width - m, Math.max(m, x * width)), Math.min(1 - m, Math.max(m, y))];
  }

  update(s: FluidSettings, t: number, dt: number, width: number, pointer: PointerState): void {
    const f = this.forces;
    const fs = s.forcing;
    f.dt = dt;
    f.drag = s.sim.drag;
    f.confinement = s.sim.confinement;
    f.viscosity = s.sim.viscosity;

    // --- gyres: drifting, breathing patches of rotational forcing ---------
    // psi = a exp(-|x-c|^2 / r^2) gives f = curl(psi) = 2a e/r^2 (-dy, dx),
    // which peaks at 0.858 a / r; choosing a = accel r / 0.858 makes the
    // strength independent of the gyre size.
    let mc = 0;
    const e = fs.evolution;
    const emit = (octave: 'large' | 'medium', strength: number, scale: number) => {
      if (strength <= 0) return;
      for (const g of this.gyres) {
        if (g.octave !== octave || mc >= MAX_MODES) continue;
        const r = 0.3 * scale * g.size;
        const x = (g.cx + g.ax * Math.sin(g.fx * e * t + g.px)) * width;
        const y = g.cy + g.ay * Math.sin(g.fy * e * t + g.py);
        // mostly keeps its sense of rotation, now and then fades and reverses
        const breath = 0.35 + 0.65 * Math.cos(g.breathe * e * t + g.phase);
        const amp = (g.sign * breath * GYRE_ACCEL * strength * r) / 0.858;
        f.modes.set([x, y, r, amp], mc * 4);
        mc++;
      }
    };
    emit('large', fs.largeStrength, fs.largeScale);
    emit('medium', fs.mediumStrength, fs.mediumScale);
    f.modeCount = mc;

    // --- stirrers ----------------------------------------------------------
    const count = Math.min(Math.round(fs.stirrers), MAX_STIRRERS - (pointer.active ? 1 : 0));
    const dyePalette = s.dye.palette.map(hexToLinear);
    this.dyeSources.length = 0;
    this.spawnCount = 0;
    const eps = 1 / 120;
    for (let i = 0; i < count; i++) {
      const [x, y] = this.stirrerPosition(i, t, width, fs.stirrerSpeed);
      const [x2, y2] = this.stirrerPosition(i, t + eps, width, fs.stirrerSpeed);
      const vx = (x2 - x) / eps;
      const vy = (y2 - y) / eps;
      f.stirrers.set([x, y, vx, vy], i * 4);
      f.stirrerParams.set(
        [fs.stirrerRadius, fs.stirrerPush * STIRRER_ACCEL, fs.stirrerSwirl * STIRRER_ACCEL * this.paths[i].spin, 0],
        i * 4,
      );
      this.spawnPoints.set([x, y, fs.stirrerRadius * 1.6, 0], i * 4);
      this.spawnCount++;
      if (s.dye.injection > 0 && dyePalette.length > 0) {
        this.dyeSources.push({
          x,
          y,
          radius: s.dye.injectionRadius,
          amount: s.dye.injection * dt,
          color: cyclePalette(dyePalette, this.paths[i].palette, t),
        });
      }
    }
    let sc = count;
    if (pointer.active) {
      const speed = Math.hypot(pointer.vx, pointer.vy);
      f.stirrers.set([pointer.x, pointer.y, pointer.vx, pointer.vy], sc * 4);
      f.stirrerParams.set([fs.pointerRadius, fs.pointerStrength * POINTER_ACCEL * Math.min(speed, 4), 0, 0], sc * 4);
      sc++;
      if (dyePalette.length > 0) {
        this.dyeSources.push({
          x: pointer.x,
          y: pointer.y,
          radius: fs.pointerRadius,
          amount: Math.max(s.dye.injection, 1) * dt * 3 * Math.min(speed * 4, 1),
          color: cyclePalette(dyePalette, Math.floor(t * 0.5), t),
        });
      }
    }
    f.stirrerCount = sc;

    // --- plume -------------------------------------------------------------
    this.plume = s.plume.enabled ? this.plumeSource(s, t, width) : null;
    if (this.plume && s.plume.smoke > 0) {
      this.dyeSources.push({
        x: this.plume.x,
        y: this.plume.y,
        radius: this.plume.radius * SMOKE_SPREAD,
        amount: s.plume.smoke * dt,
        color: hexToLinear(s.plume.smokeColor),
      });
    }
    if (this.plume && this.spawnCount < MAX_STIRRERS) {
      this.spawnPoints.set([this.plume.x, this.plume.y, this.plume.radius * 1.6, 0], this.spawnCount * 4);
      this.spawnCount++;
    }
  }
}

/** A stirrer's dye colour, cross-fading slowly through the palette. */
function cyclePalette(palette: RGB[], offset: number, t: number): RGB {
  const period = 23;
  const pos = (offset + t / period) % palette.length;
  const i = Math.floor(pos);
  const a = palette[i % palette.length];
  const b = palette[(i + 1) % palette.length];
  const k = pos - i;
  return mixRgb(a, b, k * k * (3 - 2 * k));
}
