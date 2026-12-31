import { type GLCaps, createContext } from '../../gl/gl';
import { type Vec3, cameraPose, keplerOmega } from './geodesic';
import { type HorizonFrame, Renderer } from './renderer';
import { type HorizonSettings, cloneSettings } from './settings';

export interface FrameStats {
  fps: number;
  frameMs: number;
  /** Slowest frame of the last couple of seconds, ms. */
  worstMs: number;
  frames: number;
  /** Trace resolution over CSS resolution, after the automatic step-down. */
  scale: number;
  canvas: [number, number];
  inner: [number, number];
}

/** Everything that moves, accumulated so a slider bends the motion instead of making it jump. */
export interface MotionState {
  flowTime: number;
  evolveTime: number;
  bodyAngle: number;
  /** Seconds since the start, for the sway. */
  clock: number;
}

/** Largest drawing buffer we allocate. */
const MAX_PIXELS = 2560 * 1600;
/** Seconds the piece takes to emerge from the dark. */
const FADE_IN = 2;

// Halton (2, 3) sub-pixel offsets for the temporal resolve
const JITTER: Array<[number, number]> = Array.from({ length: 16 }, (_, i) => {
  const h = (b: number, n: number) => {
    let f = 1, r = 0;
    for (let k = n + 1; k > 0; k = Math.floor(k / b)) {
      f /= b;
      r += f * (k % b);
    }
    return r;
  };
  return [h(2, i) - 0.5, h(3, i) - 0.5];
});

export function initialMotion(): MotionState {
  return { flowTime: 0, evolveTime: 0, bodyAngle: 0.6, clock: 0 };
}

export function advanceMotion(m: MotionState, s: HorizonSettings, dt: number): void {
  m.flowTime += dt * s.disk.flow;
  m.evolveTime += dt * s.disk.evolve * 0.25;
  m.bodyAngle = (m.bodyAngle + dt * s.disk.flow * keplerOmega(s.extras.bodyOrbit)) % (2 * Math.PI);
  m.clock += dt;
}

export function bodyPosition(m: MotionState, s: HorizonSettings): Vec3 {
  const R = s.extras.bodyOrbit;
  const tilt = (s.extras.bodyTilt * Math.PI) / 180;
  const c = Math.cos(m.bodyAngle), sn = Math.sin(m.bodyAngle);
  return [R * c, R * sn * Math.cos(tilt), R * sn * Math.sin(tilt)];
}

/** The frame for a settings object and a moment (also used by the tests). */
export function buildFrame(s: HorizonSettings, m: MotionState, aspect: number, extra: Partial<HorizonFrame> = {}): HorizonFrame {
  void aspect;
  const c = s.camera;
  const sway = c.sway * Math.sin(m.clock * 0.07);
  const camera = cameraPose(c.distance, Math.max(-89, Math.min(89, c.elevation + sway)), c.azimuth, c.roll, c.fov);
  return {
    settings: s,
    camera,
    flowTime: m.flowTime,
    evolveTime: m.evolveTime,
    bodyPos: bodyPosition(m, s),
    time: m.clock,
    jitter: [0, 0],
    frame: 0,
    resetHistory: true,
    fade: 1,
    ...extra,
  };
}

/** The black hole piece: owns the GL context, moves the camera and the gas, and draws. */
export class HorizonPiece {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  settings: HorizonSettings;
  paused = false;
  motion: MotionState = initialMotion();
  readonly stats: FrameStats = { fps: 0, frameMs: 0, worstMs: 0, frames: 0, scale: 1, canvas: [0, 0], inner: [0, 0] };
  /** Called when the piece changes its own settings (a drag, the drift). */
  onSettingsChanged: (() => void) | null = null;

  private readonly renderer: Renderer;
  private last = 0;
  private smoothDt = 1 / 60;
  private raf = 0;
  private sinceReset = 0;
  private frameIndex = 0;
  private resetHistory = true;
  private cssSize: [number, number] = [1, 1];
  private dynScale = 1;
  private slowTime = 0;
  private fastTime = 0;
  /** Highest dynamic scale known to hold 60 fps lately, and until when that is remembered (ms). */
  private ceiling = 1;
  private ceilingUntil = 0;
  /** When the last step up happened (ms), to catch one that did not hold. */
  private steppedUpAt = -Infinity;
  /** The last step down, to undo it if it did not help (the slowness was not ours). */
  private steppedDown: { scale: number; frameMs: number; at: number } | null = null;
  private holdUntil = 0;
  private readonly resizeObserver: ResizeObserver;
  private resizeTimer = 0;
  private stepOnce = false;
  private captureRequests: Array<(b: Blob | null) => void> = [];
  private drag: { x: number; y: number; id: number } | null = null;
  private interactUntil = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    settings: HorizonSettings,
    private readonly options: { warmup?: number } = {},
  ) {
    const { gl, caps } = createContext(canvas);
    this.gl = gl;
    this.caps = caps;
    this.settings = cloneSettings(settings);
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

  applySettings(next: HorizonSettings): void {
    this.settings = cloneSettings(next);
    this.resetHistory = true;
  }

  /** Back to the beginning: the gas, the body and the fade-in. */
  reset(): void {
    this.motion = initialMotion();
    this.sinceReset = 0;
    this.resetHistory = true;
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

  /** Trace resolution as a share of the CSS size. */
  private renderScale(): number {
    return this.settings.quality.resolution * (this.settings.quality.adaptive ? this.dynScale : 1);
  }

  private resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width), cssH = Math.max(1, rect.height);
    let w = Math.max(1, Math.round(cssW * dpr));
    let h = Math.max(1, Math.round(cssH * dpr));
    const fit = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    w = Math.round(w * fit);
    h = Math.round(h * fit);
    this.cssSize = [cssW, cssH];
    const scale = this.renderScale();
    // the trace never runs finer than the canvas
    const iw = Math.min(w, cssW * scale), ih = Math.min(h, cssH * scale);
    const sizeChanged = w !== this.canvas.width || h !== this.canvas.height;
    if (sizeChanged) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.resetHistory = true;
    }
    this.renderer.resize(w, h, iw, ih);
    this.stats.canvas = [w, h];
    this.stats.inner = [this.renderer.innerWidth, this.renderer.innerHeight];
    this.stats.scale = scale;
  }

  /**
   * Step the trace resolution down while frames are being missed, and back up
   * after a long steady spell. A step up that soon misses frames is undone and
   * not tried again for a minute, so the resolution cannot pump. A step down
   * that does not make frames faster is undone too: the time went elsewhere
   * (another busy tab, a display running at 30 Hz), and a coarser picture
   * would not win it back.
   */
  private governResolution(dt: number): void {
    if (!this.settings.quality.adaptive || this.paused) return;
    const now = performance.now();
    const down = this.steppedDown;
    if (down && now - down.at > 2500) {
      this.steppedDown = null;
      if (this.stats.frameMs > down.frameMs * 0.92) {
        this.dynScale = down.scale;
        this.holdUntil = now + 30000;
        this.resizeCanvas();
        return;
      }
    }
    if (this.steppedDown || now < this.holdUntil) {
      this.slowTime = 0;
      return;
    }
    const missing = this.stats.frameMs > 18;
    const steady = this.stats.frameMs < 17.2;
    if (missing) {
      this.slowTime += dt;
      this.fastTime = 0;
    } else if (steady) {
      this.fastTime += dt;
      this.slowTime = 0;
    } else {
      this.slowTime = 0;
      this.fastTime = 0;
    }
    if (this.slowTime > 1 && this.dynScale > 0.5) {
      if (now - this.steppedUpAt < 4000) {
        this.ceiling = this.dynScale * 0.92;
        this.ceilingUntil = now + 60000;
      }
      this.steppedDown = { scale: this.dynScale, frameMs: this.stats.frameMs, at: now };
      this.dynScale = Math.max(0.5, this.dynScale * 0.92);
      this.slowTime = 0;
      this.resizeCanvas();
    } else if (this.fastTime > 8 && this.dynScale < 1) {
      const limit = now < this.ceilingUntil ? this.ceiling : 1;
      const next = Math.min(1, limit, this.dynScale / 0.92);
      if (next > this.dynScale + 1e-6) {
        this.dynScale = next;
        this.steppedUpAt = now;
        this.resizeCanvas();
      }
      this.fastTime = 0;
    }
  }

  private frame(now: number): void {
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    this.smoothDt += (Math.min(Math.max(raw, 1 / 240), 1 / 20) - this.smoothDt) * 0.1;
    const st = this.stats;
    st.frameMs = st.frameMs ? st.frameMs * 0.95 + raw * 1000 * 0.05 : raw * 1000;
    st.worstMs = Math.max(raw * 1000, st.worstMs * 0.985);
    st.fps = 1000 / st.frameMs;
    st.frames++;
    const s = this.settings;
    if (!this.paused || this.stepOnce) {
      const dt = this.paused ? 1 / 60 : this.smoothDt;
      advanceMotion(this.motion, s, dt);
      this.sinceReset += dt;
      if (!this.drag) s.camera.azimuth = wrapDegrees(s.camera.azimuth + s.camera.orbit * dt);
    }
    this.stepOnce = false;
    this.governResolution(this.smoothDt);
    if (this.renderer.innerWidth !== Math.round(Math.min(this.canvas.width, this.cssSize[0] * this.renderScale()))) this.resizeCanvas();
    this.draw();
    if (this.captureRequests.length) {
      const waiting = this.captureRequests;
      this.captureRequests = [];
      this.canvas.toBlob((b) => waiting.forEach((r) => r(b)), 'image/png');
    }
  }

  private draw(): void {
    const fade = Math.min(1, this.sinceReset / FADE_IN);
    const frame = buildFrame(this.settings, this.motion, this.canvas.width / this.canvas.height, {
      jitter: this.settings.quality.smoothing > 0 ? JITTER[this.frameIndex % JITTER.length] : [0, 0],
      frame: this.frameIndex,
      resetHistory: this.resetHistory,
      fade: fade * fade * (3 - 2 * fade),
      interacting: !!this.drag || performance.now() < this.interactUntil,
    });
    this.frameIndex++;
    this.resetHistory = false;
    this.renderer.render(frame);
  }

  /** PNG of the next rendered frame. */
  capture(): Promise<Blob | null> {
    return new Promise((resolve) => this.captureRequests.push(resolve));
  }

  /**
   * Time to draw the trace alone and a whole frame, ms: wall-clock around a
   * forced sync (a one-pixel read), the best of `repeats` runs of `frames`
   * draws each, so that other GPU work on the machine counts as little as it
   * can. Timer queries proved unreliable for this under ANGLE on Metal.
   */
  async timings(frames = 10, repeats = 6): Promise<{ traceMs: number; frameMs: number }> {
    const gl = this.gl;
    const frame = buildFrame(this.settings, this.motion, this.canvas.width / this.canvas.height, { resetHistory: false });
    const px = new Uint8Array(4);
    const fpx = new Float32Array(4);
    // read from both the trace and the canvas: the driver only waits for work on what is read
    const sync = () => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.renderer.trace.fbo);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, fpx);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    };
    const time = async (work: () => void) => {
      let best = Infinity;
      for (let r = 0; r < repeats; r++) {
        sync();
        const t0 = performance.now();
        for (let i = 0; i < frames; i++) work();
        sync();
        best = Math.min(best, (performance.now() - t0) / frames);
        await new Promise((res) => setTimeout(res, 30));
      }
      return best;
    };
    const traceMs = await time(() => this.renderer.renderTrace(frame));
    const frameMs = await time(() => this.renderer.render(frame));
    return { traceMs, frameMs };
  }

  // ---- pointer: drag to orbit, wheel to zoom ------------------------------

  private bindPointer(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      c.style.cursor = 'grabbing';
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const cam = this.settings.camera;
      cam.azimuth = wrapDegrees(cam.azimuth - (e.clientX - this.drag.x) * 0.25);
      cam.elevation = Math.max(-89, Math.min(89, cam.elevation + (e.clientY - this.drag.y) * 0.25));
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
    });
    const end = (e: PointerEvent) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      this.drag = null;
      c.style.cursor = 'grab';
      this.interactUntil = performance.now() + 300;
      this.onSettingsChanged?.();
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const cam = this.settings.camera;
        cam.distance = Math.max(6, Math.min(120, cam.distance * Math.exp(e.deltaY * 0.001)));
        this.interactUntil = performance.now() + 300;
        this.onSettingsChanged?.();
      },
      { passive: false },
    );
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    window.clearTimeout(this.resizeTimer);
    this.renderer.dispose();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

function wrapDegrees(a: number): number {
  return ((((a + 180) % 360) + 360) % 360) - 180;
}
