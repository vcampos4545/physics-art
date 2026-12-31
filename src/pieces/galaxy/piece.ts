import { type GLCaps, createContext } from '../../gl/gl';
import { cameraFrame } from './camera';
import { generate } from './initial';
import { DEFAULT_STEP, GalaxySim } from './nbody';
import { Renderer } from './renderer';
import { type GalaxySettings, cloneSettings, rebuildKey } from './settings';

export interface FrameStats {
  fps: number;
  frameMs: number;
  frames: number;
  simTime: number;
  stepsPerFrame: number;
  stars: number;
  sources: number;
  galaxies: number;
  canvas: [number, number];
}

export interface BenchResult {
  stars: number;
  sources: number;
  canvas: [number, number];
  /** GPU time of one leapfrog step, ms. */
  stepMs: number;
  /** GPU time of drawing one frame, ms. */
  renderMs: number;
}

/** Largest drawing buffer we allocate. */
const MAX_PIXELS = 2560 * 1600;

/**
 * The galaxy art piece: owns the GL context, the N-body system and the
 * renderer, steers the camera and drives everything each frame.
 */
export class GalaxyPiece {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: GalaxySettings;
  paused = false;
  readonly stats: FrameStats = {
    fps: 0, frameMs: 0, frames: 0, simTime: 0, stepsPerFrame: 0, stars: 0, sources: 0, galaxies: 0, canvas: [0, 0],
  };
  /** Called when the piece changes its own settings (a cycle reseed, a camera drag). */
  onSettingsChanged: (() => void) | null = null;

  private sim: GalaxySim | null = null;
  private readonly renderer: Renderer;
  private builtKey = '';
  private last = 0;
  private smoothDt = 1 / 60;
  private raf = 0;
  private pixelScale = 1;
  private wallTime = 0;
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private stepOnce = false;
  private captureRequests: Array<(b: Blob | null) => void> = [];
  private drag: { x: number; y: number; id: number } | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    settings: GalaxySettings,
    private readonly options: { warmup?: number } = {},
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

  /** Replace all settings (e.g. a preset). Restarts only when the physics changed. */
  applySettings(next: GalaxySettings): void {
    this.settings = cloneSettings(next);
    this.rebuild();
  }

  /** Start over from fresh initial conditions with the current settings. */
  reset(): void {
    this.rebuild(true);
  }

  /** Re-create the simulation if a setting it depends on changed. */
  rebuild(force = false): void {
    const s = this.settings;
    if (s.sim.sources > s.sim.stars) s.sim.sources = s.sim.stars;
    const key = rebuildKey(s);
    if (!force && key === this.builtKey && this.sim) return;
    this.builtKey = key;
    const init = generate({
      scenario: s.scenario,
      seed: s.seed,
      stars: s.sim.stars,
      sources: s.sim.sources,
      softening: s.sim.softening,
      structure: s.galaxy,
    });
    this.sim?.dispose();
    this.sim = new GalaxySim(this.gl, this.caps, init);
    this.renderer.clearTrails();
    this.stats.stars = this.sim.count;
    this.stats.sources = this.sim.sources;
    this.stats.galaxies = this.sim.haloCount;
    this.stats.simTime = 0;
    const warm = this.options.warmup ?? 0;
    if (warm > 0) this.advance(warm);
  }

  /** Advance one frame while paused. */
  step(): void {
    this.stepOnce = true;
  }

  /** Run the simulation forward by `time` units without drawing. */
  advance(time: number): void {
    const dt = this.settings.sim.maxStep;
    const n = Math.ceil(time / dt);
    for (let i = 0; i < n; i++) this.sim!.step(this.stepParams(time / n));
    this.stats.simTime = this.sim!.time;
  }

  private stepParams(dt: number) {
    const s = this.settings;
    return {
      ...DEFAULT_STEP,
      dt,
      softening: s.sim.softening,
      friction: s.sim.friction,
      gasDrag: s.sim.gasDrag,
      glowGain: 1,
    };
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
    const s = this.settings;
    if (!this.paused || this.stepOnce) {
      this.simulate(this.stepOnce && this.paused ? 1 / 60 : this.smoothDt);
      if (!this.drag) s.camera.azimuth = wrapDegrees(s.camera.azimuth + s.camera.orbitSpeed * this.smoothDt);
      this.stepOnce = false;
    }
    if (s.sim.cycle > 0 && this.sim!.time >= s.sim.cycle) {
      s.seed = (s.seed + 1) % 10000;
      this.rebuild(true);
      this.onSettingsChanged?.();
    }
    this.draw(this.paused ? 0 : this.smoothDt);
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  private simulate(frameDt: number): void {
    const s = this.settings;
    const total = frameDt * s.sim.timeScale;
    if (total <= 0) return;
    const n = Math.min(Math.max(1, Math.round(s.sim.maxSubsteps)), Math.ceil(total / s.sim.maxStep));
    const dt = Math.min(total / n, s.sim.maxStep * 1.5);
    for (let i = 0; i < n; i++) this.sim!.step(this.stepParams(dt));
    this.stats.stepsPerFrame = n;
    this.stats.simTime = this.sim!.time;
  }

  /** Brightness envelope that fades a cycling piece out before a reseed and in after. */
  private fade(): number {
    const s = this.settings;
    const t = this.sim!.time;
    const fadeIn = Math.min(1, t / 3);
    const fadeOut = s.sim.cycle > 0 ? Math.min(1, Math.max(0, (s.sim.cycle - t) / 6)) : 1;
    const smooth = (x: number) => x * x * (3 - 2 * x);
    return smooth(fadeIn) * smooth(fadeOut);
  }

  private draw(frameDt: number): void {
    const s = this.settings;
    const c = s.camera;
    const sway = c.sway * Math.sin(this.wallTime * 0.05);
    const camera = cameraFrame(
      {
        distance: c.distance,
        elevation: Math.max(-89, Math.min(89, c.elevation + sway)),
        azimuth: c.azimuth,
        fov: c.fov,
        aspect: this.canvas.width / Math.max(1, this.canvas.height),
      },
      this.canvas.height,
    );
    this.renderer.render({
      sim: this.sim!,
      settings: s,
      camera,
      pixelScale: this.pixelScale,
      frameDt,
      time: this.wallTime,
      fade: this.fade(),
    });
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  /** Measure GPU cost of a step and of a frame (blocks; for diagnostics). */
  benchmark(steps = 20, frames = 20): BenchResult {
    const gl = this.gl;
    const px = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const sim = this.sim!;
    const params = this.stepParams(this.settings.sim.maxStep);
    sim.step(params);
    sim.finish();
    let t0 = performance.now();
    for (let i = 0; i < steps; i++) sim.step(params);
    sim.finish();
    const stepMs = (performance.now() - t0) / steps;
    this.draw(1 / 60);
    sync();
    t0 = performance.now();
    for (let i = 0; i < frames; i++) this.draw(1 / 60);
    sync();
    const renderMs = (performance.now() - t0) / frames;
    return { stars: sim.count, sources: sim.sources, canvas: [this.canvas.width, this.canvas.height], stepMs, renderMs };
  }

  /**
   * GPU time of a step and of a frame from timer queries
   * (EXT_disjoint_timer_query_webgl2), so other GPU work on the machine does
   * not count. Resolves to null when the extension is missing.
   */
  async gpuTimes(steps = 20, frames = 20): Promise<{ stepMs: number; renderMs: number } | null> {
    const gl = this.gl;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    if (!ext) return null;
    const sim = this.sim!;
    const params = this.stepParams(this.settings.sim.maxStep);
    const time = (work: () => void) => {
      const q = gl.createQuery()!;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      work();
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      return q;
    };
    const qs = time(() => { for (let i = 0; i < steps; i++) sim.step(params); });
    const qr = time(() => { for (let i = 0; i < frames; i++) this.draw(1 / 60); });
    const result = async (q: WebGLQuery): Promise<number> => {
      while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5));
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(q);
      return ns / 1e6;
    };
    const stepTotal = await result(qs);
    const renderTotal = await result(qr);
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
    return { stepMs: stepTotal / steps, renderMs: renderTotal / frames };
  }

  // ---- pointer: drag to orbit, wheel to zoom ------------------------------

  private bindPointer(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const cam = this.settings.camera;
      cam.azimuth = wrapDegrees(cam.azimuth - (e.clientX - this.drag.x) * 0.25);
      cam.elevation = Math.max(-89, Math.min(89, cam.elevation + (e.clientY - this.drag.y) * 0.25));
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      this.renderer.clearTrails();
    });
    const end = () => {
      if (this.drag) this.onSettingsChanged?.();
      this.drag = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const cam = this.settings.camera;
        cam.distance = Math.max(5, Math.min(120, cam.distance * Math.exp(e.deltaY * 0.001)));
        this.renderer.clearTrails();
        this.onSettingsChanged?.();
      },
      { passive: false },
    );
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.sim?.dispose();
    this.renderer.dispose();
  }
}

function wrapDegrees(a: number): number {
  return ((((a + 180) % 360) + 360) % 360) - 180;
}
