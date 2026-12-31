import { type GLCaps, createContext } from '../../gl/gl';
import { type Band, type Frame, MAX_EXTRAS, buildFrame, packEmitters, wrapPhase } from './arrays';
import { AnalyticField, EmitterBuffer, FieldTargets, WaveSolver } from './gpu';
import { buildMedium } from './medium';
import { COURANT, TAU, type Vec2 } from './physics';
import { Renderer } from './renderer';
import { type InterferenceSettings, cloneSettings, rebuildKey } from './settings';

export interface FrameStats {
  fps: number;
  frameMs: number;
  frames: number;
  time: number;
  solver: string;
  emitters: number;
  bands: number;
  field: [number, number];
  canvas: [number, number];
  stepsPerFrame: number;
  /** First array right now: element count, spacing in wavelengths, steering angle in degrees. */
  elements: number;
  spacing: number;
  steer: number;
}

/** Largest drawing buffer we allocate. */
const MAX_PIXELS = 2560 * 1600;
/** Most wave steps per frame; past this the simulation clock slows down. */
const MAX_WAVE_STEPS = 12;
/** Lock-in averaging time of the wave solver, in periods of the first band. */
const LOCK_PERIODS = 3;

/**
 * The interference art piece: owns the GL context, builds the phased arrays
 * each frame, runs the analytic field or the wave solver, and draws.
 */
export class InterferencePiece {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: InterferenceSettings;
  paused = false;
  readonly stats: FrameStats = {
    fps: 0, frameMs: 0, frames: 0, time: 0, solver: '', emitters: 0, bands: 0, field: [0, 0], canvas: [0, 0],
    stepsPerFrame: 0, elements: 0, spacing: 0, steer: 0,
  };
  /** Called when the piece changes its own settings. */
  onSettingsChanged: (() => void) | null = null;
  /** Point sources placed with shift-click. */
  extras: Vec2[] = [];
  /** The arrays as last built. */
  frameState: Frame | null = null;

  private readonly emitterBuffer: EmitterBuffer;
  private readonly analytic: AnalyticField;
  private readonly renderer: Renderer;
  private field: FieldTargets | null = null;
  private wave: WaveSolver | null = null;
  private builtKey = '';
  private time = 0;
  private sinceReset = 0;
  private waveDebt = 0;
  /**
   * Phase the wave solver's steady field is drawn at, per band. It turns at
   * the band's frequency in wall-clock time whatever the simulation speed, a
   * stroboscope: the solver can run fast while the crests still glide.
   */
  private strobe = [0, 0, 0];
  private last = 0;
  private smoothDt = 1 / 60;
  private raf = 0;
  private pixelScale = 1;
  private wallTime = 0;
  private clearNext = true;
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private stepOnce = false;
  private captureRequests: Array<(b: Blob | null) => void> = [];
  private pointer: { id: number; pos: Vec2 } | null = null;
  private readonly packed = new Float32Array(256 * 4);

  constructor(
    readonly canvas: HTMLCanvasElement,
    settings: InterferenceSettings,
    private readonly options: { warmup?: number } = {},
  ) {
    const { gl, caps } = createContext(canvas);
    this.gl = gl;
    this.caps = caps;
    this.settings = cloneSettings(settings);
    this.emitterBuffer = new EmitterBuffer(gl);
    this.analytic = new AnalyticField(gl, this.emitterBuffer);
    this.renderer = new Renderer(gl, caps, this.emitterBuffer);
    this.resizeCanvas();
    this.rebuild(true);
    this.resizeObserver = new ResizeObserver(() => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        if (this.resizeCanvas()) this.rebuild(true, false);
      }, 150);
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

  applySettings(next: InterferenceSettings): void {
    this.settings = cloneSettings(next);
    this.rebuild();
  }

  /** Start over: time back to zero, the wave field cleared. */
  reset(): void {
    this.rebuild(true);
  }

  /** Re-create the field textures and wave grid when a setting they depend on changed. */
  rebuild(force = false, resetTime = true): void {
    const s = this.settings;
    const rows = Math.min(s.sim.detail, this.canvas.height);
    const cols = Math.max(1, Math.round((rows * this.canvas.width) / Math.max(1, this.canvas.height)));
    const key = `${rebuildKey(s)}|${cols}x${rows}`;
    if (!force && key === this.builtKey && this.field) return;
    this.builtKey = key;
    this.field?.dispose();
    this.field = new FieldTargets(this.gl, this.caps, cols, rows);
    this.wave?.dispose();
    this.wave = null;
    if (s.solver === 'wave') {
      const medium = buildMedium(s.medium.walls, cols, rows, s.waves.wavelength, s.medium);
      this.wave = new WaveSolver(this.gl, this.caps, cols, rows, medium, this.emitterBuffer);
    }
    if (resetTime) {
      this.time = 0;
      this.sinceReset = 0;
    }
    this.waveDebt = 0;
    this.clearNext = true;
    this.stats.field = [cols, rows];
    this.stats.solver = s.solver;
    const warm = this.options.warmup ?? 0;
    if (warm > 0 && resetTime) this.advance(warm);
  }

  step(): void {
    this.stepOnce = true;
  }

  /** Run forward by `seconds` of simulated time without drawing. */
  advance(seconds: number): void {
    const dt = 1 / 30;
    for (let t = 0; t < seconds; t += dt) this.simulate(dt);
  }

  // ---- time and phase -----------------------------------------------------

  /** Source phase of a band at time t: ω t − β cos(Ω t), with its sweep depth β. */
  bandPhase(b: Band, t: number): { phase: number; beta: number } {
    const w = this.settings.waves;
    const omega = TAU * w.frequency * b.ratio;
    const big = TAU * w.chirpRate;
    const beta = w.chirp > 0 && big > 0 ? (omega * w.chirp) / big : 0;
    return { phase: wrapPhase(omega * t - beta * Math.cos(big * t)), beta };
  }

  private buildArrays(): Frame {
    const frame = buildFrame({
      settings: this.settings,
      time: this.time,
      aspect: this.canvas.width / Math.max(1, this.canvas.height),
      pointer: this.pointer?.pos ?? null,
      extras: this.extras,
      fixedWavelength: this.settings.solver === 'wave',
    });
    this.emitterBuffer.upload(packEmitters(frame.emitters, this.packed));
    this.frameState = frame;
    const a0 = frame.arrays[0];
    this.stats.emitters = frame.emitters.length;
    this.stats.bands = frame.bands.length;
    this.stats.elements = a0 ? Math.round(a0.count * 10) / 10 : 0;
    this.stats.spacing = a0 ? Math.round(a0.spacing * 100) / 100 : 0;
    this.stats.steer = a0 ? Math.round((a0.steer * 1800) / Math.PI) / 10 : 0;
    return frame;
  }

  /** Per band: one over the amplitude sum of an array in it, so a lone beam looks the same in any chord. */
  private norms(frame: Frame): number[] {
    return frame.bands.map((b, i) => {
      let sum = 0;
      for (let n = b.start; n < b.start + b.count; n++) sum += frame.emitters[n].amp;
      const arrays = Math.max(1, frame.arrays.filter((a) => a.band === i).length);
      return sum > 0 ? arrays / sum : 0;
    });
  }

  /** Advance the simulation clock (and the wave grid) by frameDt of wall time. */
  private simulate(frameDt: number): void {
    const s = this.settings;
    const total = frameDt * s.sim.timeScale;
    if (!this.wave) {
      this.time += total;
      this.sinceReset += total;
      this.stats.stepsPerFrame = 0;
      return;
    }
    const frame = this.buildArrays();
    const c = s.waves.frequency * s.waves.wavelength;
    const dtStep = (COURANT / this.wave.ny) / c;
    this.waveDebt += total;
    let n = Math.floor(this.waveDebt / dtStep);
    if (n > MAX_WAVE_STEPS) {
      n = MAX_WAVE_STEPS;
      this.waveDebt = 0;
    } else this.waveDebt -= n * dtStep;
    const alpha = 1 - Math.exp(-dtStep / (LOCK_PERIODS / s.waves.frequency));
    const loss = s.medium.loss * dtStep;
    for (let i = 0; i < n; i++) {
      this.time += dtStep;
      this.sinceReset += dtStep;
      const theta = frame.bands.map((b) => this.bandPhase(b, this.time).phase);
      this.wave.step({ bands: frame.bands, theta, alpha, loss });
    }
    this.stats.stepsPerFrame = n;
  }

  private resizeCanvas(): boolean {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    let w = Math.max(1, Math.round(rect.width * dpr));
    let h = Math.max(1, Math.round(rect.height * dpr));
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    this.pixelScale = dpr * scale;
    if (w === this.canvas.width && h === this.canvas.height && this.renderer.width === w) return false;
    this.canvas.width = w;
    this.canvas.height = h;
    this.renderer.resize(w, h);
    this.stats.canvas = [w, h];
    return true;
  }

  private frame(now: number): void {
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    this.smoothDt += (Math.min(Math.max(raw, 1 / 240), 1 / 20) - this.smoothDt) * 0.1;
    this.stats.frameMs = this.stats.frameMs ? this.stats.frameMs * 0.95 + raw * 1000 * 0.05 : raw * 1000;
    this.stats.fps = 1000 / this.stats.frameMs;
    this.stats.frames++;
    this.wallTime += this.smoothDt;
    const running = !this.paused || this.stepOnce;
    const dt = this.stepOnce && this.paused ? 1 / 60 : this.smoothDt;
    if (running) {
      this.simulate(dt);
      const ratios = this.frameState?.bands.map((b) => b.ratio) ?? [1];
      ratios.forEach((r, i) => (this.strobe[i] = wrapPhase(this.strobe[i] + TAU * this.settings.waves.frequency * r * dt)));
    }
    this.stepOnce = false;
    this.draw(running ? this.smoothDt : 0);
    this.stats.time = this.time;
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  private draw(frameDt: number): void {
    const s = this.settings;
    const frame = this.buildArrays();
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const phases = frame.bands.map((b) => this.bandPhase(b, this.time));
    const norms = this.norms(frame);
    const field = this.field!;
    if (this.wave) {
      // the lock-in amplitudes are relative to the drive phase; draw them at the strobe's
      const shown = frame.bands.map((_, i) => this.strobe[i]);
      this.wave.toField(field, frame.bands, shown, norms);
      phases.forEach((p, i) => (p.phase = shown[i]));
    } else {
      const c = s.waves.frequency * frame.wavelength;
      this.analytic.render(field, {
        aspect,
        bands: frame.bands,
        phases: phases.map((p) => p.phase),
        norms,
        chirpBeta: phases.map((p) => p.beta),
        chirpK: (TAU * s.waves.chirpRate) / c,
        chirpPhase: wrapPhase(TAU * s.waves.chirpRate * this.time),
      });
    }
    const fadeIn = Math.min(1, this.sinceReset / 1.5);
    this.renderer.render({
      field,
      medium: this.wave?.medium ?? null,
      settings: s,
      bands: frame.bands,
      phases: phases.map((p) => p.phase),
      emitterCount: frame.emitters.length,
      aspect,
      pixelScale: this.pixelScale,
      frameDt,
      time: this.wallTime,
      fade: fadeIn * fadeIn * (3 - 2 * fadeIn),
      clear: this.clearNext,
    });
    this.clearNext = false;
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  /**
   * GPU time of drawing a frame (and of a wave step, in the wave solver)
   * from timer queries, so other GPU work on the machine does not count.
   * Resolves to null when the extension is missing.
   */
  async gpuTimes(frames = 20, steps = 40): Promise<{ frameMs: number; stepMs: number | null } | null> {
    const gl = this.gl;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    if (!ext) return null;
    const time = (work: () => void) => {
      const q = gl.createQuery()!;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      work();
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      return q;
    };
    const qf = time(() => { for (let i = 0; i < frames; i++) this.draw(1 / 60); });
    const wave = this.wave;
    const frame = this.frameState!;
    const qs = wave
      ? time(() => {
          for (let i = 0; i < steps; i++) wave.step({ bands: frame.bands, theta: frame.bands.map(() => 0), alpha: 0, loss: 0 });
        })
      : null;
    const result = async (q: WebGLQuery): Promise<number> => {
      while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5));
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(q);
      return ns / 1e6;
    };
    const frameMs = (await result(qf)) / frames;
    const stepMs = qs ? (await result(qs)) / steps : null;
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
    return { frameMs, stepMs };
  }

  // ---- pointer: drag to focus, shift-click to place a source ---------------

  private toWorld(e: PointerEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    const aspect = rect.width / Math.max(1, rect.height);
    return [((e.clientX - rect.left) / rect.width - 0.5) * aspect, 0.5 - (e.clientY - rect.top) / rect.height];
  }

  /** Add a point source (in phase with the first band); the oldest goes past the limit. */
  addSource(p: Vec2): void {
    this.extras.push(p);
    if (this.extras.length > MAX_EXTRAS) this.extras.shift();
  }

  clearSources(): void {
    this.extras = [];
  }

  private bindPointer(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (e.shiftKey) {
        this.addSource(this.toWorld(e));
        return;
      }
      c.setPointerCapture(e.pointerId);
      this.pointer = { id: e.pointerId, pos: this.toWorld(e) };
    });
    c.addEventListener('pointermove', (e) => {
      if (this.pointer && e.pointerId === this.pointer.id) this.pointer.pos = this.toWorld(e);
    });
    const end = (e: PointerEvent) => {
      if (this.pointer && e.pointerId === this.pointer.id) this.pointer = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.wave?.dispose();
    this.field?.dispose();
    this.analytic.dispose();
    this.renderer.dispose();
    this.emitterBuffer.dispose();
  }
}
