// The dive: where the view is, how deep, where it is heading. One controller
// per engine. Both keep the zoom constant in log scale and hand the renderer
// a view transform in which the depth is only an exponent, so nothing ever
// runs out of range or precision.

import { type BigPoint, pointFromNumbers, pointFromJson, pointToJson } from './bigfixed';
import {
  type Cycle, type CycleSystem, SKIP_TARGET, chooseCycle, cyclePixel, findCycle, multiplierLog2, newtonRoots, skipPlan, trackCycle,
} from './cycle';
import { FRACTALS, type FractalId } from './formulas';
import { type ReferenceFractal, type ReferenceOrbit, bitsFor, referenceOrbit } from './reference';
import type { FractalSettings } from './settings';
import { type TargetJob, type TargetResult, percentile, viewToOffset } from './target';

/** What the renderer needs for one frame. */
export interface DiveView {
  /** Pixel p (view units, half-height 1) maps to offset (mat p + off) * 2^exp. mat is column-major. */
  mat: [number, number, number, number];
  off: [number, number];
  exp: number;
  /** log2 of one view unit in offset units. */
  unitLog: number;
  iterStart: number;
  maxIter: number;
  /** Subtracted from the smooth iteration count before colouring. */
  nuOffset: number;
  /** Width of one colour band in iterations. */
  bandWidth: number;
}

/** How the view moved since the last frame, for reprojecting the accumulated picture. */
export interface DiveMotion {
  /** log2(scale now / scale before). */
  zoom: number;
  /** Rotation now minus before. */
  turn: number;
  /** Centre now minus before, in units of the previous half-height (parameter or dynamical plane). */
  shift: [number, number];
  /** Rotation before. */
  rotationBefore: number;
}

export interface DiveStatus {
  /** log10 of the zoom (1 = the home view). */
  depth: number;
  maxIter: number;
  /** Precision of the reference in bits (reference engine). */
  bits: number;
  target: string;
}

export interface Dive {
  readonly fractal: FractalId;
  logScale: number;
  rotation: number;
  update(dt: number, s: FractalSettings, aspect: number): DiveMotion;
  view(s: FractalSettings): DiveView;
  click(px: number, py: number, aspect: number): void;
  status(): DiveStatus;
  dispose(): void;
}

const split = (x: number): [number, number] => {
  const i = Math.floor(x);
  return [i, x - i];
};

function smoothTo(cur: number, target: number, dt: number, tau: number): number {
  return cur + (target - cur) * (1 - Math.exp(-dt / tau));
}

function rotationMat(angle: number, scale: number): [number, number, number, number] {
  const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
  return [c, s, -s, c];
}

// ---- reference engine ------------------------------------------------------

/** Sends a target job to the worker (or runs it in place, in the tests). */
export type Submit = (job: TargetJob, done: (r: TargetResult) => void) => void;

export class ReferenceDive implements Dive {
  logScale: number;
  rotation: number;
  /** Centre minus reference, in units of the half-height. */
  ox = 0;
  oy = 0;
  ref: BigPoint;
  orbit: ReferenceOrbit;
  /** Bumped whenever the orbit changes (the renderer re-uploads it). */
  orbitVersion = 0;
  maxIter = 800;
  private targetMaxIter = 800;
  private refLength: number;
  private nuLow = 0;
  private nuHigh = 50;
  private haveStats = false;
  private sinceRequest = Infinity;
  private pending = false;
  private jobId = 0;
  private queuedClick: [number, number] | null = null;
  private recovering = false;
  lastResult: TargetResult | null = null;
  /** Probe statistics of the last job. */
  lastStats: TargetResult['stats'] | null = null;

  constructor(
    readonly fractal: ReferenceFractal,
    private seed: number,
    /** How target jobs are run: the worker in the piece, in place in the tests. */
    public submit: Submit,
  ) {
    const home = FRACTALS[fractal].home;
    this.logScale = Math.log2(home.halfHeight);
    this.rotation = home.rotation;
    this.refLength = 4000;
    this.ref = pointFromNumbers(home.x, home.y, bitsFor(this.logScale));
    this.orbit = referenceOrbit(fractal, this.ref, this.refLength);
  }

  update(dt: number, s: FractalSettings, aspect: number): DiveMotion {
    const before = { logScale: this.logScale, rotation: this.rotation, ox: this.ox, oy: this.oy };
    const d = s.dive;
    // never zoom past the precision of the reference in hand
    const floor = -(this.ref.bits - 40);
    let rate = this.recovering ? -0.6 : d.speed;
    if (this.logScale - rate * dt < floor) rate = 0;
    this.logScale -= rate * dt;
    this.rotation += (d.rotation * Math.PI / 180) * dt;
    // steer: the target (the reference) drifts toward the centre of the screen
    const k = Math.exp(-d.steer * (this.recovering ? 0.2 : 1) * dt);
    const ratio = 2 ** (before.logScale - this.logScale);
    // o is in view units, so the target keeps its place on screen as the view
    // zooms, while steering draws it in toward the centre
    this.ox *= k;
    this.oy *= k;
    const cap = 6;
    const ol = Math.hypot(this.ox, this.oy);
    if (ol > cap) {
      this.ox *= cap / ol;
      this.oy *= cap / ol;
    }
    this.maxIter = smoothTo(this.maxIter, Math.min(this.targetMaxIter * s.detail.iterations, s.detail.maxIterations), dt, 1.2);
    this.sinceRequest += dt;
    if (!this.pending && (this.sinceRequest >= d.retarget || this.queuedClick)) this.request(s, aspect);
    // centre shift: (o_now * s_now - o_before * s_before) / s_before
    return {
      zoom: this.logScale - before.logScale,
      turn: this.rotation - before.rotation,
      shift: [this.ox / ratio - before.ox, this.oy / ratio - before.oy],
      rotationBefore: before.rotation,
    };
  }

  private request(s: FractalSettings, aspect: number): void {
    const click = this.queuedClick;
    this.queuedClick = null;
    this.pending = true;
    this.sinceRequest = 0;
    const id = ++this.jobId;
    const view = { ox: this.ox, oy: this.oy, logScale: this.logScale, rotation: this.rotation, aspect };
    // the target (the current reference) is at -R^-1 o on screen
    const c = Math.cos(view.rotation), sn = Math.sin(view.rotation);
    const prefer: [number, number] = [-(c * this.ox + sn * this.oy), -(-sn * this.ox + c * this.oy)];
    const cap = s.detail.maxIterations;
    const probeIter = Math.round(Math.min(cap, Math.max(1500, 2.5 * this.maxIter)));
    const job: TargetJob = {
      id,
      fractal: this.fractal,
      ref: pointToJson(this.ref),
      refLength: this.refLength,
      view,
      click,
      prefer,
      wander: s.dive.wander,
      seed: this.seed * 1000 + id,
      probeIter,
      slowLimit: 0.3 * cap,
      escape: this.recovering,
      bitsLogScale: this.logScale - Math.max(s.dive.speed, 0.1) * 90 - 8,
      newRefLength: Math.round(Math.min(cap, Math.max(2000, 2 * probeIter))),
      probe: { width: Math.round(30 * Math.min(2, Math.max(1, aspect))), height: 30 },
    };
    this.submit(job, (r) => this.apply(job, r));
  }

  private apply(job: TargetJob, r: TargetResult): void {
    this.pending = false;
    if (r.id !== this.jobId) return;
    this.lastResult = r;
    this.lastStats = r.stats;
    // T = ref + viewToOffset(view, screen) * 2^logScale_job; the centre stays where it is.
    const [tx, ty] = viewToOffset(job.view, r.screen[0], r.screen[1]);
    const f = 2 ** (job.view.logScale - this.logScale);
    this.ox -= tx * f;
    this.oy -= ty * f;
    this.ref = pointFromJson(r.target);
    this.orbit = { orbit: r.orbit, length: r.length, escaped: r.escaped };
    this.refLength = job.newRefLength;
    this.orbitVersion++;
    const st = r.stats;
    // back out (zoom out while choosing again) when the view is nearly all
    // interior, when the target could not be walked onto the boundary, or when
    // escape times are closing in on the iteration budget
    // Escape times normally grow about linearly with depth (a few dozen
    // iterations per octave); near parabolic points they grow exponentially.
    // When the typical escape time in view outruns a linear budget, back out
    // until they are well inside it again.
    const lost = st.interior < 0.999 && r.boundary > -4;
    const budget = Math.min(job.slowLimit, 300 + 30 * Math.max(0, -job.view.logScale));
    const slow = st.p50 > job.slowLimit || (st.interior < 0.999 && st.p50 > budget * (this.recovering ? 0.6 : 1));
    this.recovering = st.interior > 0.97 || lost || slow;
    if (st.interior < 0.999) {
      this.targetMaxIter = Math.max(600, 1.5 * st.p95 + 400);
      if (!this.haveStats) {
        this.nuLow = st.p10;
        this.nuHigh = st.p90;
        this.maxIter = Math.min(this.targetMaxIter, job.probeIter);
        this.haveStats = true;
      }
    }
  }

  private bandsAt = 0;
  view(s: FractalSettings): DiveView {
    const st = this.lastStats;
    if (st && st.interior < 0.999) {
      // ease the colour mapping toward the view's spread of escape times
      const now = performance.now() / 1000;
      const dt = Math.min(0.1, this.bandsAt ? now - this.bandsAt : 0);
      this.bandsAt = now;
      this.nuLow = smoothTo(this.nuLow, st.p10, dt, 4);
      this.nuHigh = smoothTo(this.nuHigh, Math.max(st.p90, st.p10 + 4), dt, 4);
    }
    const [e, frac] = split(this.logScale);
    const m = 2 ** frac;
    const mat = rotationMat(this.rotation, m);
    return {
      mat,
      off: [this.ox * m, this.oy * m],
      exp: e,
      unitLog: this.logScale,
      iterStart: 0,
      maxIter: Math.max(64, Math.round(this.maxIter)),
      nuOffset: this.nuLow,
      bandWidth: Math.max(1, (this.nuHigh - this.nuLow) / s.color.bands),
    };
  }

  click(px: number, py: number): void {
    this.queuedClick = [px, py];
  }

  status(): DiveStatus {
    return {
      depth: (Math.log2(FRACTALS[this.fractal].home.halfHeight) - this.logScale) * Math.log10(2),
      maxIter: Math.round(this.maxIter),
      bits: this.ref.bits,
      target: `${this.orbit.length} pt reference${this.orbit.escaped ? ' (escapes)' : ''}`,
    };
  }

  dispose(): void {}
}

// ---- cycle engine ----------------------------------------------------------

export class CycleDive implements Dive {
  logScale: number;
  rotation: number;
  /** Centre minus the cycle point p_0, in units of the half-height. */
  ox: number;
  oy: number;
  sys: CycleSystem;
  cycle: Cycle;
  private theta = 0;
  private dir = 1;
  private time = 0;
  private samples: number[] = [];
  private nuLow = 0;
  private nuHigh = 30;
  private statsTimer = 0;
  private rand: () => number;
  maxIter = 600;

  constructor(
    readonly fractal: 'julia' | 'newton',
    s: FractalSettings,
    private seed: number,
  ) {
    const home = FRACTALS[fractal].home;
    this.logScale = Math.log2(home.halfHeight);
    this.rotation = home.rotation;
    this.sys = { kind: fractal, re: s.param.re, im: s.param.im };
    let cyc = chooseCycle(this.sys, seed, s.param.period);
    if (!cyc) cyc = chooseCycle(this.sys, seed, 0);
    if (!cyc) throw new Error(`no repelling cycle for ${fractal} at ${s.param.re}, ${s.param.im}`);
    this.cycle = cyc;
    const sc = 2 ** this.logScale;
    this.ox = (home.x - cyc.points[0]) / sc;
    this.oy = (home.y - cyc.points[1]) / sc;
    let a = seed * 9301 + 49297;
    this.rand = () => ((a = (a * 233280 + 1) % 2147483647) / 2147483647);
  }

  update(dt: number, s: FractalSettings, aspect: number): DiveMotion {
    const before = { logScale: this.logScale, rotation: this.rotation, ox: this.ox, oy: this.oy };
    this.time += dt;
    const d = s.dive;
    this.logScale -= d.speed * dt;
    this.rotation += (d.rotation * Math.PI / 180) * dt;
    // the parameter drifts around its base; the cycle (and the view with it) follows
    const p = s.param;
    if (p.drift > 0 && p.driftSpeed > 0) {
      const step = this.dir * 2 * Math.PI * (p.driftSpeed / 60) * dt;
      const next = this.theta + step;
      const sys: CycleSystem = { kind: this.fractal, re: p.re + p.drift * Math.cos(next), im: p.im + p.drift * 0.8 * Math.sin(next) };
      const tracked = trackCycle(sys, this.cycle);
      if (tracked && multiplierLog2(tracked) > 0.25) {
        this.theta = next;
        this.sys = sys;
        this.cycle = tracked;
      } else this.dir = -this.dir; // turn back before the cycle stops repelling
    }
    // wander: a slow Lissajous around the cycle point, in view units
    const w = d.wander * 0.45;
    const wx = w * Math.sin(this.time * 0.071 + this.seed), wy = w * Math.sin(this.time * 0.053 + 1.3 + this.seed * 0.7);
    const c = Math.cos(this.rotation), sn = Math.sin(this.rotation);
    const tx = c * wx - sn * wy, ty = sn * wx + c * wy;
    const k = 1 - Math.exp(-d.steer * dt);
    this.ox += (tx - this.ox) * k;
    this.oy += (ty - this.oy) * k;
    this.maxIter = Math.min(s.detail.maxIterations, 700 * s.detail.iterations);
    this.probe(aspect, s);
    const ratio = 2 ** (before.logScale - this.logScale);
    return {
      zoom: this.logScale - before.logScale,
      turn: this.rotation - before.rotation,
      shift: [this.ox / ratio - before.ox, this.oy / ratio - before.oy],
      rotationBefore: before.rotation,
    };
  }

  /** The skip and the colour offset for the current depth. */
  private plan() {
    const plan = skipPlan(this.cycle, this.logScale);
    const L = multiplierLog2(this.cycle);
    const nuOffset = this.cycle.period * Math.max(0, (SKIP_TARGET - 1 - this.logScale) / L);
    return { plan, nuOffset };
  }

  /** A few random pixels a frame, for the colour mapping's spread of escape times. */
  private probe(aspect: number, s: FractalSettings): void {
    const { plan, nuOffset } = this.plan();
    const v = this.view(s);
    for (let i = 0; i < 16; i++) {
      const px = (this.rand() * 2 - 1) * aspect, py = this.rand() * 2 - 1;
      const dx = v.mat[0] * px + v.mat[2] * py + v.off[0];
      const dy = v.mat[1] * px + v.mat[3] * py + v.off[1];
      const r = cyclePixel(this.sys, this.cycle, dx, dy, v.exp, plan.cycles * this.cycle.period, Math.min(this.maxIter, 1500));
      if (r.done) this.samples.push(r.nu - nuOffset);
    }
    if (this.samples.length > 800) this.samples.splice(0, this.samples.length - 800);
    this.statsTimer += 1;
    if (this.samples.length > 60) {
      const sorted = [...this.samples].sort((a, b) => a - b);
      const lo = percentile(sorted, 0.1), hi = Math.max(lo + 3, percentile(sorted, 0.9));
      if (this.statsTimer < 3) {
        this.nuLow = lo;
        this.nuHigh = hi;
      } else {
        this.nuLow = smoothTo(this.nuLow, lo, 1 / 60, 3);
        this.nuHigh = smoothTo(this.nuHigh, hi, 1 / 60, 3);
      }
    }
  }

  view(s: FractalSettings): DiveView {
    const { plan, nuOffset } = this.plan();
    const [e, frac] = split(this.logScale + plan.log2);
    const m = 2 ** frac;
    // lambda^J0 * R(rotation) * 2^frac
    const ca = Math.cos(plan.angle), sa = Math.sin(plan.angle);
    const r = rotationMat(this.rotation, m);
    const mat: [number, number, number, number] = [
      ca * r[0] - sa * r[1], sa * r[0] + ca * r[1],
      ca * r[2] - sa * r[3], sa * r[2] + ca * r[3],
    ];
    const off: [number, number] = [(ca * this.ox - sa * this.oy) * m, (sa * this.ox + ca * this.oy) * m];
    return {
      mat,
      off,
      exp: e,
      unitLog: this.logScale + plan.log2,
      iterStart: plan.cycles * this.cycle.period,
      maxIter: Math.round(this.maxIter),
      nuOffset: nuOffset + this.nuLow,
      bandWidth: Math.max(0.5, (this.nuHigh - this.nuLow) / s.color.bands),
    };
  }

  roots(): Array<[number, number]> {
    return this.sys.kind === 'newton' ? newtonRoots(this.sys) : [];
  }

  click(px: number, py: number): void {
    // Re-centre on the clicked point. Shallow enough, dive into the nearest
    // cycle there instead; deep down, every point near p is a scaled copy
    // of the picture around it, so a slide is all a click needs.
    const sc = 2 ** this.logScale;
    const c = Math.cos(this.rotation), sn = Math.sin(this.rotation);
    const vx = c * px - sn * py + this.ox, vy = sn * px + c * py + this.oy;
    if (this.logScale > -30) {
      const z: [number, number] = [this.cycle.points[0] + vx * sc, this.cycle.points[1] + vy * sc];
      for (let k = 1; k <= 6; k++) {
        const found = trackNear(this.sys, z, k, 0.08 * sc);
        if (found && multiplierLog2(found) > 0.5) {
          this.ox += (this.cycle.points[0] - found.points[0]) / sc;
          this.oy += (this.cycle.points[1] - found.points[1]) / sc;
          this.cycle = found;
          return;
        }
      }
    }
    this.ox = vx;
    this.oy = vy;
  }

  status(): DiveStatus {
    return {
      depth: (Math.log2(FRACTALS[this.fractal].home.halfHeight) - this.logScale) * Math.log10(2),
      maxIter: Math.round(this.maxIter),
      bits: 53,
      target: `period ${this.cycle.period}, |λ| ${Math.hypot(...this.cycle.lambda).toFixed(2)}`,
    };
  }

  dispose(): void {}
}

/** A cycle of period k within `radius` of z, if Newton's method finds one there. */
function trackNear(sys: CycleSystem, z: [number, number], k: number, radius: number): Cycle | null {
  const c = findCycle(sys, z, k, 40);
  if (!c) return null;
  return Math.hypot(c.points[0] - z[0], c.points[1] - z[1]) <= Math.max(radius, 1e-12) ? c : null;
}
