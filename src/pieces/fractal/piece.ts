import { type GLCaps, createContext } from '../../gl/gl';
import { CycleDive, type Dive, ReferenceDive, type Submit } from './dive';
import { FRACTALS } from './formulas';
import type { ReferenceFractal } from './reference';
import { Renderer } from './renderer';
import { type FractalSettings, cloneSettings } from './settings';
import { type TargetJob, type TargetResult, runTargetJob } from './target';
import { referenceOrbit } from './reference';
import { pointFromJson } from './bigfixed';

export interface FrameStats {
  fps: number;
  frameMs: number;
  frames: number;
  /** log10 of the zoom below the home view. */
  depth: number;
  maxIter: number;
  bits: number;
  target: string;
  canvas: [number, number];
  inner: [number, number];
  /** Time the worker took for the last target choice (ms). */
  jobMs: number;
  jobs: number;
  /** Current render scale (detail.resolution times the dynamic factor). */
  scale: number;
}

/** Largest drawing buffer we allocate. */
const MAX_PIXELS = 2560 * 1600;

/**
 * The fractal piece: owns the GL context, the renderer, the dive and its
 * worker, and runs the frame loop.
 */
export class FractalPiece {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: FractalSettings;
  paused = false;
  readonly stats: FrameStats = {
    fps: 0, frameMs: 0, frames: 0, depth: 0, maxIter: 0, bits: 0, target: '', canvas: [0, 0], inner: [0, 0], jobMs: 0, jobs: 0, scale: 1,
  };
  onSettingsChanged: (() => void) | null = null;

  dive!: Dive;
  private readonly renderer: Renderer;
  private worker: Worker | null = null;
  private pendingJobs = new Map<number, (r: TargetResult) => void>();
  private builtKey = '';
  private last = 0;
  private smoothDt = 1 / 60;
  private raf = 0;
  private wallTime = 0;
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private resetHistory = true;
  private fade = 0;
  private fadeTarget = 1;
  private pendingRebuild = false;
  private captureRequests: Array<(b: Blob | null) => void> = [];
  private stepOnce = false;
  /** Dynamic resolution: a multiplier on detail.resolution that drops when frames run long. */
  private dynScale = 1;
  private slowTime = 0;
  private fastTime = 0;
  private down: { x: number; y: number; t: number } | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    settings: FractalSettings,
  ) {
    const { gl, caps } = createContext(canvas);
    if (!caps.floatRender) throw new Error('This GPU cannot render to 32-bit float textures.');
    this.gl = gl;
    this.caps = caps;
    this.settings = cloneSettings(settings);
    this.renderer = new Renderer(gl, caps);
    this.resizeCanvas();
    this.rebuild(true);
    this.resizeObserver = new ResizeObserver(() => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.resizeCanvas(), 150);
    });
    this.resizeObserver.observe(canvas);
    this.bindPointer();
  }

  start(): void {
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Replace all settings (e.g. a preset). Starts a new dive only when the fractal or its seed changed. */
  applySettings(next: FractalSettings): void {
    this.settings = cloneSettings(next);
    this.rebuild();
  }

  /** Fade out, start a new dive from the top with a new seed, fade back in. */
  newDive(): void {
    this.settings.seed = (this.settings.seed + 1 + Math.floor(Math.random() * 97)) % 10000;
    this.fadeTarget = 0;
    this.pendingRebuild = true;
    this.onSettingsChanged?.();
  }

  /** Start the dive over (same seed). */
  reset(): void {
    this.rebuild(true);
  }

  step(): void {
    this.stepOnce = true;
  }

  private key(): string {
    const s = this.settings;
    return [s.fractal, s.seed, s.param.re, s.param.im, s.param.period].join('|');
  }

  rebuild(force = false): void {
    const key = this.key();
    if (!force && key === this.builtKey && this.dive) return;
    this.builtKey = key;
    this.dive?.dispose();
    const s = this.settings;
    const info = FRACTALS[s.fractal];
    if (info.engine === 'reference') this.dive = new ReferenceDive(s.fractal as ReferenceFractal, s.seed, this.submitter());
    else this.dive = new CycleDive(s.fractal as 'julia' | 'newton', s, s.seed);
    this.renderer.prepare(s.fractal);
    this.resetHistory = true;
    this.fade = 0;
    this.fadeTarget = 1;
  }

  private submitter(): Submit {
    return (job: TargetJob, done: (r: TargetResult) => void) => {
      if (!this.worker) {
        this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent<TargetResult & { error?: string }>) => {
          const cb = this.pendingJobs.get(e.data.id);
          this.pendingJobs.delete(e.data.id);
          if (e.data.error) {
            console.warn('fractal worker:', e.data.error);
            return;
          }
          this.stats.jobMs = e.data.ms;
          this.stats.jobs++;
          cb?.(e.data);
        };
      }
      this.pendingJobs.clear();
      this.pendingJobs.set(job.id, done);
      this.worker.postMessage(job);
    };
  }

  /**
   * Dive ahead by `seconds` of zoom at the current speed, synchronously
   * (target choices run on this thread). For captures at depth; blocks.
   */
  warp(seconds: number, stepSeconds = 0.5): void {
    const d = this.dive;
    const s = this.settings;
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    if (d instanceof ReferenceDive) {
      const sync: Submit = (job, done) => {
        const ref = referenceOrbit(job.fractal, pointFromJson(job.ref), job.refLength);
        done(runTargetJob(job, ref));
      };
      const keep = d.submit;
      d.submit = sync;
      for (let t = 0; t < seconds; t += stepSeconds) d.update(stepSeconds, s, aspect);
      d.submit = keep;
    } else {
      for (let t = 0; t < seconds; t += 1 / 30) d.update(1 / 30, s, aspect);
    }
    this.resetHistory = true;
  }

  private renderScale(): number {
    return this.settings.detail.resolution * this.dynScale;
  }

  /**
   * Keep the frame rate steady: deep in the set some views need many more
   * iterations than others, so the render resolution drops a step when
   * frames run long and climbs back when there is room. Temporal smoothing
   * hides most of the difference.
   */
  private adaptResolution(raw: number): void {
    if (raw > 1 / 42) this.slowTime += raw;
    else this.slowTime = Math.max(0, this.slowTime - raw * 0.5);
    if (raw < 1 / 55) this.fastTime += raw;
    else this.fastTime = 0;
    if (this.slowTime > 0.5 && this.dynScale > 0.45) {
      this.dynScale = Math.max(0.45, this.dynScale * 0.85);
      this.slowTime = 0;
      this.fastTime = 0;
    } else if (this.fastTime > 4 && this.dynScale < 1) {
      this.dynScale = Math.min(1, this.dynScale * 1.1);
      this.fastTime = 0;
    }
    this.stats.scale = this.renderScale();
  }

  private resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    let w = Math.max(1, Math.round(rect.width * dpr));
    let h = Math.max(1, Math.round(rect.height * dpr));
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    if (w !== this.canvas.width || h !== this.canvas.height) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.renderer.resize(w, h, this.renderScale());
    this.stats.canvas = [w, h];
    this.stats.inner = [this.renderer.innerWidth, this.renderer.innerHeight];
    this.resetHistory = true;
  }

  private frame(now: number): void {
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    this.smoothDt += (Math.min(Math.max(raw, 1 / 240), 1 / 20) - this.smoothDt) * 0.1;
    this.stats.frameMs = this.stats.frameMs ? this.stats.frameMs * 0.95 + raw * 1000 * 0.05 : raw * 1000;
    this.stats.fps = 1000 / this.stats.frameMs;
    this.stats.frames++;
    this.wallTime += this.smoothDt;
    const s = this.settings;
    this.adaptResolution(raw);
    if (this.renderer.innerWidth !== Math.max(16, Math.round(this.canvas.width * this.renderScale()))) this.resizeCanvas();
    // fades between dives
    this.fade += (this.fadeTarget - this.fade) * (1 - Math.exp(-this.smoothDt / 0.35));
    if (this.pendingRebuild && this.fade < 0.02) {
      this.pendingRebuild = false;
      this.rebuild(true);
    }
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const dt = !this.paused || this.stepOnce ? this.smoothDt : 0;
    this.stepOnce = false;
    const motion = this.dive.update(dt, s, aspect);
    const view = this.dive.view(s);
    const d = this.dive;
    this.renderer.render({
      fractal: s.fractal,
      view,
      motion,
      settings: s,
      orbit: d instanceof ReferenceDive ? { data: d.orbit.orbit, length: d.orbit.length, version: d.orbitVersion } : undefined,
      cycle: d instanceof CycleDive
        ? { points: d.cycle.points, period: d.cycle.period, param: [d.sys.re, d.sys.im], roots: d.roots() }
        : undefined,
      time: this.wallTime,
      fade: smoothFade(this.fade),
      resetHistory: this.resetHistory,
    });
    this.resetHistory = false;
    const st = d.status();
    this.stats.depth = st.depth;
    this.stats.maxIter = st.maxIter;
    this.stats.bits = st.bits;
    this.stats.target = st.target;
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  /** GPU time of the data pass alone, from timer queries; null without the extension. */
  async gpuDataMs(frames = 10): Promise<number | null> {
    const gl = this.gl;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    if (!ext) return null;
    const q = gl.createQuery()!;
    const s = this.settings;
    const d = this.dive;
    const view = d.view(s);
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    for (let i = 0; i < frames; i++) {
      this.renderer.renderData({
        fractal: s.fractal, view, motion: { zoom: 0, turn: 0, shift: [0, 0], rotationBefore: 0 }, settings: s,
        orbit: d instanceof ReferenceDive ? { data: d.orbit.orbit, length: d.orbit.length, version: d.orbitVersion } : undefined,
        cycle: d instanceof CycleDive ? { points: d.cycle.points, period: d.cycle.period, param: [d.sys.re, d.sys.im], roots: d.roots() } : undefined,
        time: 0, fade: 1, resetHistory: false,
      });
    }
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5));
    const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
    gl.deleteQuery(q);
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
    return ns / 1e6 / frames;
  }

  // ---- pointer: click to choose where to dive ------------------------------

  private bindPointer(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    c.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
      const rect = c.getBoundingClientRect();
      const px = (e.clientX - rect.left - rect.width / 2) / (rect.height / 2);
      const py = -(e.clientY - rect.top - rect.height / 2) / (rect.height / 2);
      this.dive.click(px, py, rect.width / rect.height);
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.worker?.terminate();
    this.dive?.dispose();
    this.renderer.dispose();
  }
}

function smoothFade(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}
