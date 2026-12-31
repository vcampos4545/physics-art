import { type GLCaps, createContext } from '../../gl/gl';
import { gridSize, substeps } from './model';
import { Renderer } from './renderer';
import { type MorphSettings, cloneSettings } from './settings';
import { MorphSim } from './sim';

export interface FrameStats {
  fps: number;
  frameMs: number;
  /** Slowest frame of the last couple of seconds, ms. */
  worstMs: number;
  frames: number;
  /** Simulation time, time units. */
  time: number;
  substeps: number;
  grid: [number, number];
  canvas: [number, number];
  /** Share of the canvas covered by tissue, at the last measurement. */
  tissue: number;
  /** The controller's current change to the kill rate. */
  killOffset: number;
}

/** Largest drawing buffer we allocate. */
const MAX_PIXELS = 2560 * 1600;
/** Seconds the piece takes to emerge from the dark. */
const FADE_IN = 1.2;
/** Time units between whole-canvas measurements. */
const MEASURE_EVERY = 400;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** The morphogenesis piece: owns the GL context, grows the pattern and draws it. */
export class MorphPiece {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: MorphSettings;
  paused = false;
  readonly sim: MorphSim;
  readonly stats: FrameStats = {
    fps: 0, frameMs: 0, worstMs: 0, frames: 0, time: 0, substeps: 0, grid: [0, 0], canvas: [0, 0], tissue: 0, killOffset: 0,
  };
  /** Called when the piece changes its own settings. */
  onSettingsChanged: (() => void) | null = null;

  private readonly renderer: Renderer;
  private simSeed: number;
  private wallTime = 0;
  private sinceReset = 0;
  private last = 0;
  private smoothDt = 1 / 60;
  private raf = 0;
  private pixelScale = 1;
  private cssSize: [number, number] = [1, 1];
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private stepOnce = false;
  private captureRequests: Array<(b: Blob | null) => void> = [];
  private pointer: { id: number; x: number; y: number } | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    settings: MorphSettings,
    private readonly options: { warmup?: number } = {},
  ) {
    const { gl, caps } = createContext(canvas);
    if (!caps.floatRender) throw new Error('This piece needs 32-bit float render targets (EXT_color_buffer_float).');
    this.gl = gl;
    this.caps = caps;
    this.settings = cloneSettings(settings);
    this.simSeed = settings.seed;
    this.renderer = new Renderer(gl, caps);
    this.measureCanvas();
    const [w, h] = gridSize(this.cssSize[0], this.cssSize[1], this.settings.growth.scale);
    this.sim = new MorphSim(gl, caps, w, h);
    this.applyCanvasSize();
    this.reset();
    this.resizeObserver = new ResizeObserver(() => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.measureCanvas();
        this.applyCanvasSize();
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

  applySettings(next: MorphSettings): void {
    this.settings = cloneSettings(next);
    this.fitGrid();
  }

  /** Back to the first seeds. */
  reset(): void {
    this.fitGrid();
    this.simSeed = this.settings.seed;
    this.sim.reset(this.settings);
    this.sinceReset = 0;
    const warm = this.options.warmup ?? 0;
    if (warm > 0) this.advance(warm);
  }

  step(): void {
    this.stepOnce = true;
  }

  /** Grow on by `seconds` (at 60 frames a second) without drawing, measuring as the live piece does. */
  advance(seconds: number): void {
    const frames = Math.round(seconds * 60);
    for (let i = 0; i < frames; i++) this.sim.advance(this.settings, this.settings.growth.speed, { measureEvery: MEASURE_EVERY });
    this.sinceReset += seconds;
  }

  /** Re-fit the grid to the canvas and the pattern scale, keeping the pattern. */
  fitGrid(): void {
    const [w, h] = gridSize(this.cssSize[0], this.cssSize[1], this.settings.growth.scale);
    this.sim.resize(w, h);
    this.stats.grid = [w, h];
  }

  private measureCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.cssSize = [Math.max(1, rect.width), Math.max(1, rect.height)];
    let w = Math.max(1, Math.round(rect.width * dpr));
    let h = Math.max(1, Math.round(rect.height * dpr));
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    this.pixelScale = dpr * scale;
    this.canvas.width = w;
    this.canvas.height = h;
  }

  private applyCanvasSize(): void {
    this.renderer.resize(this.canvas.width, this.canvas.height);
    this.stats.canvas = [this.canvas.width, this.canvas.height];
    if (this.sim) this.fitGrid();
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
    const s = this.settings;
    if (s.seed !== this.simSeed) this.reset();
    if (!this.paused || this.stepOnce) {
      // faster displays take smaller steps; a slow frame slows the growth
      // instead of asking for more work, so a busy GPU never spirals down
      const time = s.growth.speed * (this.paused ? 1 : clamp(this.smoothDt * 60, 0.5, 1));
      st.substeps = substeps(time, s.reaction.diffusion, s.flow.anisotropy).count;
      this.sim.advance(s, time);
      this.sim.measureAsync(s, MEASURE_EVERY);
      this.sinceReset += this.paused ? 1 / 60 : this.smoothDt;
    }
    this.stepOnce = false;
    this.draw();
    st.time = this.sim.time;
    st.tissue = this.sim.stats?.tissue ?? 0;
    st.killOffset = this.sim.control.killOffset;
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  private draw(): void {
    const f = clamp(this.sinceReset / FADE_IN, 0, 1);
    this.renderer.render(this.sim, this.settings, this.pixelScale, this.wallTime, f * f * (3 - 2 * f));
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  /**
   * GPU time of a frame (the substeps and the drawing), from a timer query,
   * so other GPU work on the machine does not count. Null without the extension.
   */
  async gpuTimes(frames = 20): Promise<{ frameMs: number; simMs: number } | null> {
    const gl = this.gl;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    if (!ext) return null;
    const time = async (work: () => void) => {
      const q = gl.createQuery()!;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      for (let i = 0; i < frames; i++) work();
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5));
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(q);
      return gl.getParameter(ext.GPU_DISJOINT_EXT) ? NaN : ns / 1e6 / frames;
    };
    const s = this.settings;
    const simMs = await time(() => this.sim.advance(s, s.growth.speed));
    const drawMs = await time(() => this.draw());
    if (!Number.isFinite(simMs) || !Number.isFinite(drawMs)) return null;
    return { frameMs: simMs + drawMs, simMs };
  }

  // ---- pointer: drag to seed, disturb or erase ----

  private toGrid(e: PointerEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * this.sim.width, (1 - (e.clientY - r.top) / r.height) * this.sim.height];
  }

  private paint(from: [number, number], to: [number, number]): void {
    const r = this.canvas.getBoundingClientRect();
    const radius = (this.settings.seeding.brushSize / Math.max(1, r.width)) * this.sim.width;
    this.sim.brush(this.settings, from, to, radius);
  }

  private bindPointer(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
      const at = this.toGrid(e);
      this.paint(at, at);
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointer;
      if (!p || e.pointerId !== p.id) return;
      const r = c.getBoundingClientRect();
      const from: [number, number] = [((p.x - r.left) / r.width) * this.sim.width, (1 - (p.y - r.top) / r.height) * this.sim.height];
      this.paint(from, this.toGrid(e));
      p.x = e.clientX;
      p.y = e.clientY;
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
    this.sim.dispose();
    this.renderer.dispose();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
