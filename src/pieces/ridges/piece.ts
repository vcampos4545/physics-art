import { type GLCaps, createContext } from '../../gl/gl';
import { Renderer, type RidgeFrame } from './renderer';
import { type RidgeSettings, cloneSettings } from './settings';
import {
  type MotionState,
  type Noise3,
  advanceMotion,
  buildCamera,
  buildRows,
  buildTerrain,
  clamp,
  createTerrainNoise,
  initialMotion,
} from './terrain';

export interface FrameStats {
  fps: number;
  frameMs: number;
  /** Slowest frame of the last couple of seconds, ms. */
  worstMs: number;
  frames: number;
  time: number;
  lines: number;
  points: number;
  canvas: [number, number];
}

/** Largest drawing buffer we allocate. */
const MAX_PIXELS = 2560 * 1600;
/** Seconds the piece takes to emerge from the dark. */
const FADE_IN = 1.6;

/** The ridges art piece: owns the GL context, moves the terrain and draws it. */
export class RidgesPiece {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: RidgeSettings;
  paused = false;
  motion: MotionState;
  readonly stats: FrameStats = { fps: 0, frameMs: 0, worstMs: 0, frames: 0, time: 0, lines: 0, points: 0, canvas: [0, 0] };
  /** Called when the piece changes its own settings. */
  onSettingsChanged: (() => void) | null = null;

  private readonly renderer: Renderer;
  private noise: Noise3;
  private noiseSeed: number;
  /** Sideways camera offset from dragging, world units. */
  private pan = 0;
  private wallTime = 0;
  private sinceReset = 0;
  private last = 0;
  private smoothDt = 1 / 60;
  private raf = 0;
  private pixelScale = 1;
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private stepOnce = false;
  private captureRequests: Array<(b: Blob | null) => void> = [];
  private pointer: { id: number; x: number; y: number } | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    settings: RidgeSettings,
    private readonly options: { warmup?: number } = {},
  ) {
    const { gl, caps } = createContext(canvas);
    this.gl = gl;
    this.caps = caps;
    this.settings = cloneSettings(settings);
    this.noiseSeed = settings.seed;
    this.noise = createTerrainNoise(settings.seed);
    this.motion = initialMotion(settings);
    this.renderer = new Renderer(gl, caps);
    this.resizeCanvas();
    this.reset();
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

  applySettings(next: RidgeSettings): void {
    this.settings = cloneSettings(next);
  }

  /** Back to the start of the flight. */
  reset(): void {
    this.motion = initialMotion(this.settings);
    this.pan = 0;
    this.sinceReset = 0;
    const warm = this.options.warmup ?? 0;
    if (warm > 0) this.advance(warm);
  }

  step(): void {
    this.stepOnce = true;
  }

  /** Move on by `seconds` without drawing. */
  advance(seconds: number): void {
    const dt = 1 / 30;
    for (let t = 0; t < seconds; t += dt) advanceMotion(this.motion, this.settings, dt);
    this.sinceReset += seconds;
  }

  private resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    let w = Math.max(1, Math.round(rect.width * dpr));
    let h = Math.max(1, Math.round(rect.height * dpr));
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    this.pixelScale = dpr * scale;
    if (w === this.canvas.width && h === this.canvas.height && this.renderer.width === w) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.renderer.resize(w, h);
    this.stats.canvas = [w, h];
  }

  private frame(now: number): void {
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    this.smoothDt += (clamp(raw, 1 / 240, 1 / 20) - this.smoothDt) * 0.1;
    const st = this.stats;
    st.frameMs = st.frameMs ? st.frameMs * 0.95 + raw * 1000 * 0.05 : raw * 1000;
    st.worstMs = Math.max(raw * 1000, st.worstMs * 0.985);
    st.fps = 1000 / st.frameMs;
    st.frames++;
    this.wallTime += this.smoothDt;
    if (!this.paused || this.stepOnce) {
      const dt = this.paused ? 1 / 60 : this.smoothDt;
      advanceMotion(this.motion, this.settings, dt);
      this.sinceReset += dt;
    }
    this.stepOnce = false;
    this.draw();
    st.time = this.motion.clock;
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  private buildFrame(): RidgeFrame {
    let s = this.settings;
    if (s.seed !== this.noiseSeed) {
      this.noiseSeed = s.seed;
      this.noise = createTerrainNoise(s.seed);
    }
    const fade = clamp(this.sinceReset / FADE_IN, 0, 1);
    if (fade < 1) s = { ...s, post: { ...s.post, exposure: s.post.exposure * fade * fade * (3 - 2 * fade) } };
    const rows = buildRows(s, this.motion, this.canvas.height / this.pixelScale);
    const terrain = buildTerrain(s, this.motion);
    const camera = buildCamera(s, this.motion, terrain, this.noise, this.pan);
    this.stats.lines = rows.length;
    this.stats.points = rows.length * s.lines.detail;
    return { settings: s, rows, terrain, camera, pixelScale: this.pixelScale, time: this.wallTime };
  }

  private draw(): void {
    this.renderer.render(this.buildFrame());
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  /**
   * GPU time of drawing a frame, from a timer query, so other GPU work on the
   * machine does not count. Resolves to null when the extension is missing.
   */
  async gpuTimes(frames = 20): Promise<{ frameMs: number } | null> {
    const gl = this.gl;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    if (!ext) return null;
    const q = gl.createQuery()!;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    for (let i = 0; i < frames; i++) this.draw();
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5));
    const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
    gl.deleteQuery(q);
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
    return { frameMs: ns / 1e6 / frames };
  }

  // ---- pointer: drag sideways to slide along, up and down to raise the camera ----

  private bindPointer(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointer;
      if (!p || e.pointerId !== p.id) return;
      const h = Math.max(1, c.getBoundingClientRect().height);
      const v = this.settings.view;
      const reach = v.near + 0.15 * this.settings.lines.count * this.settings.lines.spacing;
      this.pan -= ((e.clientX - p.x) / h) * (reach / v.lens);
      v.height = clamp(v.height * Math.exp((1.5 * (e.clientY - p.y)) / h), 0.1, 8);
      p.x = e.clientX;
      p.y = e.clientY;
      this.onSettingsChanged?.();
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
    window.clearTimeout(this.resizeTimer);
    this.renderer.dispose();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
