import { type GLCaps, createContext } from '../../gl/gl';
import { packPalette } from '../../lib/color';
import { Forcing, type PointerState } from './forcing';
import { ParticleSystem } from './particles';
import { Renderer } from './renderer';
import { type FluidSettings, cloneSettings } from './settings';
import { MAX_PALETTE } from './shaders/particles';
import { FluidSolver } from './solver';

export interface FrameStats {
  fps: number;
  frameMs: number;
  frames: number;
  simTime: number;
  grid: [number, number];
  dye: [number, number];
  particles: number;
  canvas: [number, number];
}

/** Largest drawing buffer we allocate (keeps the float trail buffers in budget). */
const MAX_PIXELS = 2560 * 1600;

/**
 * The layered fluid art piece: owns the GL context, the solver, the particle
 * population, the forcing and the renderer, and drives them each frame.
 */
export class FluidPiece {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: FluidSettings;
  paused = false;
  readonly stats: FrameStats = {
    fps: 0, frameMs: 0, frames: 0, simTime: 0, grid: [0, 0], dye: [0, 0], particles: 0, canvas: [0, 0],
  };

  private solver: FluidSolver | null = null;
  private particles: ParticleSystem | null = null;
  private readonly renderer: Renderer;
  private forcing: Forcing;
  private readonly pointer: PointerState = { active: false, x: 0, y: 0, vx: 0, vy: 0 };
  private pointerTarget: { x: number; y: number; t: number } | null = null;
  private time = 0;
  private last = 0;
  private smoothDt = 1 / 60;
  private raf = 0;
  private pixelScale = 1;
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private readonly palette = new Float32Array(MAX_PALETTE * 3);
  private builtKey = '';
  private stepOnce = false;
  private captureRequests: Array<(b: Blob | null) => void> = [];

  constructor(
    readonly canvas: HTMLCanvasElement,
    settings: FluidSettings,
    private readonly options: { warmup?: number } = {},
  ) {
    const { gl, caps } = createContext(canvas);
    this.gl = gl;
    this.caps = caps;
    this.settings = cloneSettings(settings);
    this.forcing = new Forcing(this.settings.seed);
    this.renderer = new Renderer(gl, caps);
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

  start(): void {
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Replace all settings (e.g. a preset). Rebuilds only what needs it. */
  applySettings(next: FluidSettings): void {
    const reseed = next.seed !== this.settings.seed;
    this.settings = cloneSettings(next);
    if (reseed) this.forcing = new Forcing(this.settings.seed);
    this.rebuild(reseed);
  }

  /** Start over with the forcing laid out from the current seed. */
  reseed(): void {
    this.forcing = new Forcing(this.settings.seed);
    this.rebuild(true);
  }

  /** Re-create GPU resources whose size depends on settings, if it changed. */
  rebuild(force = false): void {
    const s = this.settings;
    const ny = s.sim.resolution;
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const nx = Math.max(8, Math.round(ny * aspect));
    const key = `${nx}x${ny}|${s.sim.dyeScale}|${s.particles.count}|${s.seed}`;
    if (!force && key === this.builtKey) return;
    this.builtKey = key;
    this.solver?.dispose();
    this.particles?.dispose();
    this.solver = new FluidSolver(this.gl, this.caps, { nx, ny, dyeScale: s.sim.dyeScale });
    this.particles = new ParticleSystem(this.gl, this.caps, s.particles.count);
    this.forcing.reseed(s.seed);
    this.renderer.clearTrails();
    this.time = 0;
    this.stats.grid = [nx, ny];
    this.stats.dye = [this.solver.dyeWidth, this.solver.dyeHeight];
    this.stats.particles = this.particles.count;
    this.warmup(this.options.warmup ?? 180);
  }

  /** Restart the simulation from rest with the current settings. */
  reset(): void {
    this.rebuild(true);
  }

  /** Advance one frame while paused. */
  step(): void {
    this.stepOnce = true;
  }

  private warmup(steps: number): void {
    const dt = 1 / 60;
    for (let i = 0; i < steps; i++) this.simulate(dt, i >= steps - 90);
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
    this.updatePointer(raw);
    if (!this.paused || this.stepOnce) {
      this.simulate(this.smoothDt, true);
      this.stepOnce = false;
    }
    this.renderer.render(this.solver!, this.settings, now / 1000);
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      // Same task as the draw, so the drawing buffer is still intact.
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  private simulate(frameDt: number, paint: boolean): void {
    const s = this.settings;
    const solver = this.solver!;
    const particles = this.particles!;
    const dt = frameDt * s.sim.timeScale;
    if (dt <= 0) return;
    this.time += dt;
    this.stats.simTime = this.time;
    this.forcing.update(s, this.time, dt, solver.width, this.pointer);
    const plume = this.forcing.plume;
    solver.step(this.forcing.forces, {
      scheme: s.sim.advection,
      pressureIterations: Math.round(s.sim.pressureIterations),
      plume,
    });
    if (plume) {
      solver.injectHeat(plume, dt);
      solver.advectHeat(dt, s.sim.advection, Math.exp(-s.plume.cooling * dt), Math.exp(-s.dye.dissipation * dt));
    }

    const needsDye = s.dye.enabled || (s.particles.enabled && s.particles.colorMode === 'dye');
    if (needsDye) {
      solver.injectDye(this.forcing.dyeSources);
      solver.advectDye(dt, s.sim.advection, Math.exp(-s.dye.dissipation * dt));
    }
    if (plume) solver.vent(plume, dt);
    if (s.particles.enabled) {
      const p = s.particles;
      this.palette.fill(0).set(packPalette(p.palette, MAX_PALETTE));
      particles.step(solver, {
        dt,
        time: this.time,
        lifetime: p.lifetime,
        lifeJitter: p.lifeJitter,
        spawnBias: p.spawnBias,
        spawnPoints: this.forcing.spawnPoints,
        spawnCount: this.forcing.spawnCount,
        colorMode: p.colorMode,
        palette: this.palette,
        paletteSize: p.palette.length,
        brightnessJitter: p.brightnessJitter,
        vortScale: s.vorticity.sensitivity,
      });
      if (paint) this.renderer.paintTrails(solver, particles, s, dt, this.pixelScale);
    }
  }

  // ---- pointer ----------------------------------------------------------

  private bindPointer(): void {
    const c = this.canvas;
    const toDomain = (e: PointerEvent) => {
      const r = c.getBoundingClientRect();
      const w = this.solver?.width ?? 1;
      return { x: ((e.clientX - r.left) / r.width) * w, y: 1 - (e.clientY - r.top) / r.height };
    };
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      const p = toDomain(e);
      this.pointer.x = p.x;
      this.pointer.y = p.y;
      this.pointer.vx = this.pointer.vy = 0;
      this.pointerTarget = { ...p, t: performance.now() };
      this.pointer.active = true;
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.pointer.active) return;
      const p = toDomain(e);
      this.pointerTarget = { ...p, t: performance.now() };
    });
    const end = () => {
      this.pointer.active = false;
      this.pointerTarget = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  private updatePointer(dt: number): void {
    if (!this.pointer.active || !this.pointerTarget) return;
    const p = this.pointer;
    const vx = (this.pointerTarget.x - p.x) / Math.max(dt, 1e-3);
    const vy = (this.pointerTarget.y - p.y) / Math.max(dt, 1e-3);
    p.vx += (vx - p.vx) * 0.5;
    p.vy += (vy - p.vy) * 0.5;
    p.x = this.pointerTarget.x;
    p.y = this.pointerTarget.y;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.solver?.dispose();
    this.particles?.dispose();
    this.renderer.dispose();
  }
}
