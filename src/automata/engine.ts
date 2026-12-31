import { type GLCaps, FULLSCREEN_VS, PingPong, Program, createContext, drawFullscreen, formats } from '../gl/gl';
import { PostChain } from '../gl/post';
import { hexToLinear } from '../lib/color';
import { mulberry32 } from '../lib/random';
import { AutomatonGrid, type RuleKernel } from './grid';
import { CELL_STYLES, type AutomatonSettings } from './settings';
import { COMPOSITE, PAINT_DRAW, PAINT_ERASE, PAINT_SOW, shadeSource } from './shaders';

export type Mean = [number, number, number, number];

/** Everything a cellular automaton piece needs from its rule. */
export interface AutomatonRule<S extends AutomatonSettings> extends RuleKernel<S> {
  /** Defines `vec4 shadeCell(ivec2 c)`: linear colour and glow share of a cell. */
  shade: string;
  /** Initial state of an nx * ny grid (RGBA per cell, row 0 at the bottom). */
  seed(s: S, nx: number, ny: number, random: () => number): Float32Array;
  /**
   * Whether the pattern has died out or frozen, from the mean of each state
   * channel. `steady` counts the checks in a row (one every CHECK_EVERY
   * generations) at which the population and activity (channels r and a)
   * did not change at all, which catches a field of still lifes and
   * oscillators. Omit for rules that never stall.
   */
  stalled?(mean: Mean, s: S, grid: { nx: number; ny: number }, steady: number): boolean;
}

export interface AutomatonStats {
  fps: number;
  frameMs: number;
  frames: number;
  generation: number;
  grid: [number, number];
  canvas: [number, number];
  /** Channel means at the last measurement. */
  mean: Mean;
  /** Times the pattern was renewed after stalling. */
  renewals: number;
}

/** Largest drawing buffer we allocate. */
const MAX_PIXELS = 2560 * 1600;
/** Generations between stall checks: a multiple of the common oscillator periods 2, 3, 4, 6 and 8. */
export const CHECK_EVERY = 24;
/** Most generations simulated in one frame, so a slow GPU never spirals. */
const MAX_STEPS_PER_FRAME = 16;

/**
 * Drives one automaton: owns the GL context, the grid, the per-cell display
 * buffer and the post chain; steps at the chosen pace, renews a stalled
 * pattern and lets the pointer draw.
 */
export class AutomatonPiece<S extends AutomatonSettings> {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: S;
  paused = false;
  readonly stats: AutomatonStats = {
    fps: 0, frameMs: 0, frames: 0, generation: 0, grid: [0, 0], canvas: [0, 0], mean: [0, 0, 0, 0], renewals: 0,
  };

  grid: AutomatonGrid<S> | null = null;
  private display: PingPong | null = null;
  private readonly shadeProgram: Program;
  private readonly composite: Program;
  private readonly post: PostChain;
  private random: () => number;
  private builtKey = '';
  private pending = 0;
  private sinceCheck = 0;
  private stallStreak = 0;
  private sowsSinceHealthy = 0;
  private steady = 0;
  private freshDisplay = true;
  private last = 0;
  private raf = 0;
  private stepOnce = false;
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private brush: { x: number; y: number; mode: number } | null = null;
  private captureRequests: Array<(b: Blob | null) => void> = [];
  private readonly cleanups: Array<() => void> = [];

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly rule: AutomatonRule<S>,
    settings: S,
  ) {
    const { gl, caps } = createContext(canvas);
    this.gl = gl;
    this.caps = caps;
    this.settings = structuredClone(settings);
    this.random = mulberry32(this.settings.seed);
    this.shadeProgram = new Program(gl, FULLSCREEN_VS, shadeSource(rule.shade), 'automaton-shade');
    this.composite = new Program(gl, FULLSCREEN_VS, COMPOSITE, 'automaton-composite');
    this.post = new PostChain(gl, caps);
    this.resizeCanvas();
    this.rebuild(true);
    this.resizeObserver = new ResizeObserver(() => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        if (this.resizeCanvas()) this.rebuild();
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

  /** Replace all settings (e.g. a preset), re-seeding from the new seed. */
  applySettings(next: S): void {
    this.settings = structuredClone(next);
    this.rebuild(true);
  }

  /** Re-create the grid if its size changed, or always when forced; then seed it. */
  rebuild(force = false): void {
    const s = this.settings;
    const css = this.cssSize();
    const nx = Math.max(8, Math.round(css[0] / s.sim.cellSize));
    const ny = Math.max(8, Math.round(css[1] / s.sim.cellSize));
    const key = `${nx}x${ny}`;
    if (key !== this.builtKey) {
      this.builtKey = key;
      this.grid?.dispose();
      this.display?.dispose();
      this.grid = new AutomatonGrid(this.gl, this.caps, nx, ny, this.rule);
      this.display = new PingPong(this.gl, nx, ny, formats(this.gl, this.caps).rgba16);
      this.stats.grid = [nx, ny];
    } else if (!force) {
      return;
    }
    this.reseed();
  }

  /** Start over from the current seed. */
  reseed(): void {
    const grid = this.grid!;
    this.random = mulberry32(this.settings.seed);
    grid.upload(this.rule.seed(this.settings, grid.nx, grid.ny, this.random));
    grid.step(this.settings, Math.round(this.settings.sim.warmup));
    this.pending = 0;
    this.sinceCheck = 0;
    this.stallStreak = 0;
    this.sowsSinceHealthy = 0;
    this.steady = 0;
    this.freshDisplay = true;
    this.stats.generation = grid.generation;
  }

  /** Advance one generation while paused. */
  step(): void {
    this.stepOnce = true;
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  private cssSize(): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [Math.max(1, r.width), Math.max(1, r.height)];
  }

  private resizeCanvas(): boolean {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const [cw, ch] = this.cssSize();
    let w = Math.max(1, Math.round(cw * dpr));
    let h = Math.max(1, Math.round(ch * dpr));
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    if (w === this.canvas.width && h === this.canvas.height && this.post.width === w) return false;
    this.canvas.width = w;
    this.canvas.height = h;
    this.post.resize(w, h);
    this.stats.canvas = [w, h];
    return true;
  }

  private frame(now: number): void {
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    const dt = Math.min(Math.max(raw, 0), 0.1);
    this.stats.frameMs = this.stats.frameMs ? this.stats.frameMs * 0.95 + raw * 1000 * 0.05 : raw * 1000;
    this.stats.fps = 1000 / this.stats.frameMs;
    this.stats.frames++;
    this.advance(dt);
    this.render(dt, now / 1000);
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      // Same task as the draw, so the drawing buffer is still intact.
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  private advance(dt: number): void {
    const grid = this.grid!;
    let steps = 0;
    if (this.stepOnce) {
      steps = 1;
      this.stepOnce = false;
    } else if (!this.paused) {
      this.pending = Math.min(this.pending + dt * this.settings.sim.speed, MAX_STEPS_PER_FRAME);
      steps = Math.floor(this.pending);
      this.pending -= steps;
    }
    if (steps === 0) return;
    grid.step(this.settings, steps);
    this.stats.generation = grid.generation;
    this.sinceCheck += steps;
    if (this.sinceCheck >= CHECK_EVERY) {
      this.sinceCheck = 0;
      this.checkStall();
    }
  }

  /** Measure the grid; sow fresh cells into a stalled pattern, or start afresh if sowing keeps failing. */
  private checkStall(): void {
    const grid = this.grid!;
    const last = this.stats.mean;
    const mean = grid.measure();
    this.stats.mean = mean;
    const same = Math.abs(mean[0] - last[0]) < 1e-6 && Math.abs(mean[3] - last[3]) < 1e-6;
    this.steady = same ? this.steady + 1 : 0;
    if (!this.rule.stalled) return;
    if (!this.rule.stalled(mean, this.settings, grid, this.steady)) {
      this.stallStreak = 0;
      this.sowsSinceHealthy = 0;
      return;
    }
    if (!this.settings.sim.autoRenew || ++this.stallStreak < 2) return;
    this.stallStreak = 0;
    this.steady = 0;
    this.stats.renewals++;
    if (++this.sowsSinceHealthy > 6) {
      // Sowing keeps failing: start over from a fresh soup (the random stream
      // carries on, so this is not the same start as before).
      this.sowsSinceHealthy = 0;
      grid.upload(this.rule.seed(this.settings, grid.nx, grid.ny, this.random));
      return;
    }
    this.sow();
  }

  /** Scatter a few random patches of live cells. */
  sow(patches = 3): void {
    const grid = this.grid!;
    const r = Math.max(5, Math.min(grid.nx, grid.ny) * 0.09);
    for (let i = 0; i < patches; i++) {
      grid.paint(this.settings, this.random() * grid.nx, this.random() * grid.ny, r * (0.6 + 0.6 * this.random()), PAINT_SOW);
    }
  }

  private render(dt: number, time: number): void {
    const gl = this.gl;
    const s = this.settings;
    const grid = this.grid!;
    const display = this.display!;

    // ---- per-cell colour, eased towards the current generation ----
    const shade = this.shadeProgram;
    grid.bindForShade(shade, s);
    const blend = this.freshDisplay || s.look.smoothing <= 0 ? 1 : 1 - Math.exp(-dt / s.look.smoothing);
    this.freshDisplay = false;
    shade.tex('uPrev', display.read.texture, 1).float('uBlend', blend);
    display.write.bind();
    drawFullscreen(gl);
    display.swap();

    // ---- cells over the background, at canvas resolution ----
    const comp = this.composite.use();
    gl.uniform2i(comp.loc('uGrid'), grid.nx, grid.ny);
    comp
      .tex('uDisplay', display.read.texture, 0)
      .vec2('uViewport', this.post.width, this.post.height)
      .int('uStyle', CELL_STYLES.indexOf(s.look.style))
      .float('uDotSize', s.look.dotSize)
      .float('uCellPx', this.post.width / grid.nx)
      .float('uIntensity', s.look.intensity)
      .float('uGlow', s.look.glow)
      .vec3('uBackground', hexToLinear(s.post.background))
      .vec3('uBackgroundGlow', hexToLinear(s.post.backgroundGlow));
    this.post.target.bind();
    drawFullscreen(gl);
    this.post.present(s.post, time);
  }

  // ---- pointer: drag to draw, shift-drag or right-drag to erase ----------

  private bindPointer(): void {
    const c = this.canvas;
    const toCells = (e: PointerEvent) => {
      const r = c.getBoundingClientRect();
      const g = this.grid!;
      return { x: ((e.clientX - r.left) / r.width) * g.nx, y: (1 - (e.clientY - r.top) / r.height) * g.ny };
    };
    const down = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId);
      const p = toCells(e);
      this.brush = { ...p, mode: e.button === 2 || e.shiftKey ? PAINT_ERASE : PAINT_DRAW };
      this.grid!.paint(this.settings, p.x, p.y, this.settings.brush.radius, this.brush.mode);
    };
    const move = (e: PointerEvent) => {
      if (!this.brush) return;
      const p = toCells(e);
      const b = this.brush;
      const r = this.settings.brush.radius;
      const dist = Math.hypot(p.x - b.x, p.y - b.y);
      const n = Math.min(64, Math.ceil(dist / Math.max(1, r * 0.5)));
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        this.grid!.paint(this.settings, b.x + (p.x - b.x) * t, b.y + (p.y - b.y) * t, r, b.mode);
      }
      b.x = p.x;
      b.y = p.y;
    };
    const end = () => {
      this.brush = null;
    };
    const menu = (e: Event) => e.preventDefault();
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('contextmenu', menu);
    this.cleanups.push(() => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', end);
      c.removeEventListener('pointercancel', end);
      c.removeEventListener('contextmenu', menu);
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.resizeTimer);
    this.resizeObserver.disconnect();
    for (const f of this.cleanups) f();
    this.grid?.dispose();
    this.display?.dispose();
    this.post.dispose();
    this.shadeProgram.dispose();
    this.composite.dispose();
  }
}
