import { type GLCaps, FULLSCREEN_VS, PingPong, Program, Target, drawFullscreen, formats } from '../../gl/gl';
import { PostChain } from '../../gl/post';
import { hexToLinear } from '../../lib/color';
import type { DiveMotion, DiveView } from './dive';
import { FRACTALS, type FractalId } from './formulas';
import { PALETTES } from './palettes';
import type { FractalSettings } from './settings';
import { COLOR_FS, MAX_CYCLE, ORBIT_WIDTH, PRESENT_FS, cycleShader, referenceShader } from './shaders';

export interface FrameInput {
  fractal: FractalId;
  view: DiveView;
  motion: DiveMotion;
  settings: FractalSettings;
  /** Reference engine: the orbit and its version (re-uploaded when it changes). */
  orbit?: { data: Float64Array; length: number; version: number };
  /** Cycle engine. */
  cycle?: { points: Float64Array; period: number; param: [number, number]; roots: Array<[number, number]> };
  /** Wall time in seconds (palette cycling, grain). */
  time: number;
  /** Brightness envelope for fades between dives. */
  fade: number;
  /** Drop the accumulated history (a new dive, a resize). */
  resetHistory: boolean;
}

// Halton (2, 3) sub-pixel offsets for temporal antialiasing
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

/**
 * Draws a frame: the fractal's data pass at the internal resolution, the
 * colour pass blended into a reprojected history, then the shared bloom and
 * finish at screen resolution.
 */
export class Renderer {
  width = 0;
  height = 0;
  /** Internal (render) resolution. */
  innerWidth = 0;
  innerHeight = 0;
  private data!: Target;
  private history!: PingPong;
  private readonly post: PostChain;
  private readonly programs = new Map<string, Program>();
  private readonly color: Program;
  private readonly present: Program;
  private orbitTex: WebGLTexture | null = null;
  private orbitRows = 0;
  private orbitVersion = -1;
  private frame = 0;
  private readonly vao: WebGLVertexArrayObject;
  private readonly cycleData = new Float32Array(MAX_CYCLE * 2);
  private readonly stops = new Float32Array(15);

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.color = new Program(gl, FULLSCREEN_VS, COLOR_FS, 'fractal-color');
    this.present = new Program(gl, FULLSCREEN_VS, PRESENT_FS, 'fractal-present');
    this.post = new PostChain(gl, caps);
    this.vao = gl.createVertexArray()!;
  }

  private program(fractal: FractalId): Program {
    let p = this.programs.get(fractal);
    if (!p) {
      const info = FRACTALS[fractal];
      const fs = info.engine === 'reference' ? referenceShader(info.code) : cycleShader(info.code - 4);
      p = new Program(this.gl, FULLSCREEN_VS, fs, `fractal-${fractal}`);
      this.programs.set(fractal, p);
    }
    return p;
  }

  /** Compile a fractal's shader ahead of use (so switching does not hitch). */
  prepare(fractal: FractalId): void {
    this.program(fractal);
  }

  resize(width: number, height: number, scale: number): void {
    const iw = Math.max(16, Math.round(width * scale)), ih = Math.max(16, Math.round(height * scale));
    if (width === this.width && height === this.height && iw === this.innerWidth && ih === this.innerHeight) return;
    const gl = this.gl;
    const f = formats(gl, this.caps);
    if (iw !== this.innerWidth || ih !== this.innerHeight) {
      this.data?.dispose();
      this.history?.dispose();
      this.data = new Target(gl, iw, ih, f.rgba32);
      this.history = new PingPong(gl, iw, ih, f.rgba16);
      this.history.clear();
      this.innerWidth = iw;
      this.innerHeight = ih;
    }
    this.width = width;
    this.height = height;
    this.post.resize(width, height);
  }

  private uploadOrbit(orbit: { data: Float64Array; length: number; version: number }): void {
    if (orbit.version === this.orbitVersion) return;
    const gl = this.gl;
    const rows = Math.max(1, Math.ceil(orbit.length / ORBIT_WIDTH));
    if (!this.orbitTex || rows > this.orbitRows) {
      if (this.orbitTex) gl.deleteTexture(this.orbitTex);
      this.orbitRows = Math.max(rows, 4);
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32F, ORBIT_WIDTH, this.orbitRows);
      this.orbitTex = tex;
    }
    const buf = new Float32Array(rows * ORBIT_WIDTH * 2);
    for (let i = 0; i < orbit.length * 2; i++) buf[i] = orbit.data[i];
    gl.bindTexture(gl.TEXTURE_2D, this.orbitTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ORBIT_WIDTH, rows, gl.RG, gl.FLOAT, buf);
    this.orbitVersion = orbit.version;
  }

  /** Data pass only (also used by the GPU tests): writes ν, log2 DE, trap and root per pixel. */
  renderData(inp: FrameInput, jitter: [number, number] = [0, 0]): Target {
    const gl = this.gl;
    const { view } = inp;
    const info = FRACTALS[inp.fractal];
    gl.bindVertexArray(this.vao);
    const prog = this.program(inp.fractal).use();
    prog
      .vec2('uViewport', this.innerWidth, this.innerHeight)
      .vec2('uJitter', jitter[0], jitter[1])
      .vec2('uOff', view.off[0], view.off[1])
      .float('uExp', view.exp)
      .float('uPixelLog', view.unitLog + Math.log2(2 / this.innerHeight))
      .int('uMaxIter', view.maxIter)
      .float('uNuOffset', view.nuOffset)
      .vec2('uTrap', 0, 0);
    gl.uniformMatrix2fv(prog.loc('uMat'), false, view.mat);
    if (info.engine === 'reference') {
      const orbit = inp.orbit!;
      this.uploadOrbit(orbit);
      prog.tex('uOrbit', this.orbitTex!, 0).int('uOrbitLen', orbit.length);
    } else {
      const cyc = inp.cycle!;
      this.cycleData.fill(0);
      for (let i = 0; i < cyc.period * 2 && i < MAX_CYCLE * 2; i++) this.cycleData[i] = cyc.points[i];
      gl.uniform2fv(prog.loc('uCycle'), this.cycleData);
      prog.int('uPeriod', cyc.period).vec2('uParam', cyc.param[0], cyc.param[1]).float('uIterStart', view.iterStart);
      const roots = new Float32Array(6);
      cyc.roots.forEach((r, i) => roots.set(r, i * 2));
      gl.uniform2fv(prog.loc('uRoots'), roots);
    }
    this.data.bind();
    drawFullscreen(gl);
    return this.data;
  }

  render(inp: FrameInput): void {
    const gl = this.gl;
    const s = inp.settings;
    this.frame++;
    const smoothing = s.detail.smoothing;
    const jitter = smoothing > 0 ? JITTER[this.frame % JITTER.length] : ([0, 0] as [number, number]);
    this.renderData(inp, jitter);

    // ---- colour, blended into the reprojected history ----
    const pal = PALETTES[s.color.palette];
    pal.stops.forEach((c, i) => this.stops.set(hexToLinear(c), i * 3));
    const m = inp.motion;
    // previous view coordinates of a current pixel: R(turn) 2^zoom p + R(-rotBefore) shift
    const ratio = 2 ** m.zoom;
    const ct = Math.cos(m.turn) * ratio, st = Math.sin(m.turn) * ratio;
    const cb = Math.cos(-m.rotationBefore), sb = Math.sin(-m.rotationBefore);
    const offX = cb * m.shift[0] - sb * m.shift[1], offY = sb * m.shift[0] + cb * m.shift[1];
    const scale = this.innerHeight / 1080;
    const cp = this.color.use();
    cp.tex('uData', this.data.texture, 0)
      .tex('uHistory', this.history.read.texture, 1)
      .vec2('uViewport', this.innerWidth, this.innerHeight)
      .vec2('uReprojectOffset', offX, offY)
      .float('uBlend', inp.resetHistory ? 0 : smoothing)
      .vec3('uGround', hexToLinear(pal.ground))
      .vec3('uInterior', hexToLinear(pal.interior))
      .vec3('uFilament', hexToLinear(pal.filament))
      .vec3('uAccent', hexToLinear(pal.accent))
      .float('uBandWidth', inp.view.bandWidth)
      .float('uPhase', (inp.time * s.color.cycle) / 60)
      .float('uFilaments', s.color.filaments)
      .float('uFilamentWidth', s.color.filamentWidth * Math.max(0.5, scale))
      .float('uGlow', s.color.glow)
      .float('uGlowRadius', s.color.glowRadius * scale)
      .float('uTrap', s.color.trap)
      .float('uTrapSize', s.color.trapSize)
      .float('uInteriorLevel', s.color.interior)
      .float('uFade', inp.fade)
      .int('uRoots', inp.fractal === 'newton' ? 1 : 0);
    gl.uniform3fv(cp.loc('uStops'), this.stops);
    gl.uniformMatrix2fv(cp.loc('uReproject'), false, [ct, st, -st, ct]);
    this.history.write.bind();
    drawFullscreen(gl);
    this.history.swap();

    // ---- into the post chain at screen resolution ----
    this.present.use().tex('uAccum', this.history.read.texture, 0);
    this.post.target.bind();
    drawFullscreen(gl);
    this.post.present(s.post, inp.time);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.data?.dispose();
    this.history?.dispose();
    for (const p of this.programs.values()) p.dispose();
    this.color.dispose();
    this.present.dispose();
    this.post.dispose();
    if (this.orbitTex) this.gl.deleteTexture(this.orbitTex);
    this.gl.deleteVertexArray(this.vao);
  }
}
