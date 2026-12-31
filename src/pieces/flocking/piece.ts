import { type GLCaps, createContext } from '../../gl/gl';
import { Flock, type PointerInput } from './flock';
import { Renderer } from './renderer';
import { type FlockSettings, cloneSettings } from './settings';

export interface FrameStats {
  fps: number;
  frameMs: number;
  /** CPU time of the simulation step, smoothed. */
  simMs: number;
  /** CPU time spent issuing the draw (upload, trails, composite), smoothed. */
  drawMs: number;
  /** GPU time of a frame's drawing, smoothed (0 when timer queries are unavailable). */
  gpuMs: number;
  frames: number;
  simTime: number;
  agents: number;
  /** Neighbour pairs examined per agent in the last step. */
  pairsPerAgent: number;
  canvas: [number, number];
}

/** Largest drawing buffer we allocate (keeps the float trail buffers in budget). */
const MAX_PIXELS = 2560 * 1600;

/**
 * The flocking art piece: owns the GL context, the flock and the renderer,
 * and drives them each frame.
 */
export class FlockingPiece {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: FlockSettings;
  paused = false;
  readonly stats: FrameStats = {
    fps: 0, frameMs: 0, simMs: 0, drawMs: 0, gpuMs: 0, frames: 0, simTime: 0, agents: 0, pairsPerAgent: 0, canvas: [0, 0],
  };

  flock!: Flock;
  private readonly renderer: Renderer;
  private readonly pointer: PointerInput = { active: false, x: 0, y: 0 };
  private last = 0;
  private smoothDt = 1 / 60;
  private raf = 0;
  private pixelScale = 1;
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private builtKey = '';
  private layoutKey = '';
  private stepOnce = false;
  private captureRequests: Array<(b: Blob | null) => void> = [];
  /** GPU timer (EXT_disjoint_timer_query_webgl2) and its queries in flight. */
  private readonly timer: { ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }; pending: WebGLQuery[] } | null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    settings: FlockSettings,
    private readonly options: { warmup?: number } = {},
  ) {
    const { gl, caps } = createContext(canvas);
    this.gl = gl;
    this.caps = caps;
    this.settings = cloneSettings(settings);
    this.renderer = new Renderer(gl, caps);
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.timer = ext ? { ext, pending: [] } : null;
    this.resizeCanvas();
    this.rebuild();
    this.resizeObserver = new ResizeObserver(() => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        if (this.resizeCanvas()) this.rebuild(true);
      }, 150);
    });
    this.resizeObserver.observe(canvas);
    this.bindPointer();
  }

  get worldWidth(): number {
    return this.canvas.width / Math.max(1, this.canvas.height);
  }

  start(): void {
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Replace all settings (e.g. a preset). Starts over when the population or seed changed. */
  applySettings(next: FlockSettings): void {
    this.settings = cloneSettings(next);
    this.rebuild();
  }

  /**
   * Re-create the flock when its population, species split, world size or
   * seed changed (or when forced); otherwise just refresh the obstacle
   * layout if that changed.
   */
  rebuild(force = false): void {
    const s = this.settings;
    const shares = [s.speciesA.share, s.speciesB.share, s.speciesC.share].join(',');
    const key = `${this.canvas.width}x${this.canvas.height}|${s.flock.count}|${s.flock.species}|${shares}|${s.seed}|${s.trails.brightnessJitter}`;
    const layout = `${s.obstacles.layout}|${s.obstacles.count}|${s.obstacles.size}|${s.predators.count}`;
    if (!force && key === this.builtKey) {
      if (layout !== this.layoutKey) {
        this.layoutKey = layout;
        this.flock.relayout(s);
      }
      return;
    }
    const placed = this.flock && this.flock.width === this.worldWidth ? this.flock.placedObstacles : [];
    this.builtKey = key;
    this.layoutKey = layout;
    this.flock = new Flock(s, this.worldWidth);
    this.flock.placedObstacles = placed;
    this.renderer.clearTrails();
    this.stats.agents = this.flock.n;
    this.warmup(this.options.warmup ?? 240);
  }

  /** Restart from a fresh flock with the current settings. */
  reset(): void {
    this.rebuild(true);
  }

  clearObstacles(): void {
    this.flock.clearPlacedObstacles();
  }

  /** Advance one frame while paused. */
  step(): void {
    this.stepOnce = true;
  }

  private warmup(steps: number): void {
    const dt = 1 / 60;
    // Let the flocks form unseen, then paint the last stretch so the first
    // frame already carries trails.
    const paintFrom = steps - Math.min(steps, Math.ceil(this.settings.trails.length * 60 * 1.5));
    for (let i = 0; i < steps; i++) this.simulate(dt, i >= paintFrom);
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
    // Smooth the frame delta so the motion stays even when frames jitter.
    this.smoothDt += (Math.min(Math.max(raw, 1 / 240), 1 / 20) - this.smoothDt) * 0.1;
    this.stats.frameMs = this.stats.frameMs ? this.stats.frameMs * 0.95 + raw * 1000 * 0.05 : raw * 1000;
    this.stats.fps = 1000 / this.stats.frameMs;
    this.stats.frames++;
    const gl = this.gl;
    const timer = this.timer;
    const query = timer && timer.pending.length < 4 ? gl.createQuery() : null;
    if (query) gl.beginQuery(timer!.ext.TIME_ELAPSED_EXT, query);
    if (!this.paused || this.stepOnce) {
      this.simulate(this.smoothDt, true);
      this.stepOnce = false;
    }
    const t0 = performance.now();
    this.renderer.render(this.flock, this.settings, now / 1000, this.pixelScale);
    this.stats.drawMs += (performance.now() - t0 - this.stats.drawMs) * 0.05;
    if (query) {
      gl.endQuery(timer!.ext.TIME_ELAPSED_EXT);
      timer!.pending.push(query);
    }
    this.collectGpuTimes();
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      // Same task as the draw, so the drawing buffer is still intact.
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  /** Read back finished GPU timer queries into stats.gpuMs. */
  private collectGpuTimes(): void {
    const timer = this.timer;
    if (!timer) return;
    const gl = this.gl;
    while (timer.pending.length && gl.getQueryParameter(timer.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = timer.pending.shift()!;
      if (!gl.getParameter(timer.ext.GPU_DISJOINT_EXT)) {
        const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        this.stats.gpuMs = this.stats.gpuMs ? this.stats.gpuMs + (ms - this.stats.gpuMs) * 0.05 : ms;
      }
      gl.deleteQuery(q);
    }
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  private simulate(frameDt: number, paint: boolean): void {
    const s = this.settings;
    const dt = frameDt * s.flock.timeScale;
    if (dt <= 0) return;
    const t0 = performance.now();
    this.flock.step(dt, s, this.pointer);
    const t1 = performance.now();
    this.stats.simMs += (t1 - t0 - this.stats.simMs) * 0.05;
    this.stats.simTime = this.flock.time;
    this.stats.pairsPerAgent = this.flock.pairChecks / this.flock.n;
    if (paint) {
      this.renderer.upload(this.flock, s);
      this.renderer.paintTrails(s, dt, this.pixelScale, this.flock.width);
      this.stats.drawMs += (performance.now() - t1 - this.stats.drawMs) * 0.05;
    }
  }

  // ---- pointer ----------------------------------------------------------

  private bindPointer(): void {
    const c = this.canvas;
    const toWorld = (e: PointerEvent) => {
      const r = c.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * this.worldWidth, y: 1 - (e.clientY - r.top) / r.height };
    };
    c.addEventListener('pointerdown', (e) => {
      const p = toWorld(e);
      if (this.settings.pointer.mode === 'obstacle' || e.shiftKey) {
        this.flock.addObstacle(p.x, p.y, this.settings.obstacles.size);
        return;
      }
      c.setPointerCapture(e.pointerId);
      this.pointer.x = p.x;
      this.pointer.y = p.y;
      this.pointer.active = true;
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.pointer.active) return;
      const p = toWorld(e);
      this.pointer.x = p.x;
      this.pointer.y = p.y;
    });
    const end = () => {
      this.pointer.active = false;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.renderer.dispose();
  }
}
