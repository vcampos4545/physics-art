import { type GLCaps, FULLSCREEN_VS, Program, Target, drawFullscreen, formats, makeTexture } from '../../gl/gl';
import type { InitialState } from './initial';
import { FRICTION_SCALE, type HaloBody, MAX_GALAXIES, type Vec3 } from './model';
import { DRIFT, kickHalos, kickStars } from './shaders/sim';

/** Texels per row of the star state textures. */
export const STATE_WIDTH = 1024;

/** Most massive sources the shaders are built for. */
export const MAX_SOURCES = 8192;

export interface StepParams {
  dt: number;
  softening: number;
  friction: number;
  /** Radius of the density kernel used for the glow. */
  kernel: number;
  /** Time constants of the glow fade and of the density history. */
  glowTime: number;
  meanTime: number;
  glowGain: number;
  /** Rate at which gas tracers relax to the local mean flow of the sources. */
  gasDrag: number;
}

export const DEFAULT_STEP: Omit<StepParams, 'dt'> = {
  softening: 0.08,
  friction: 0,
  kernel: 0.45,
  glowTime: 2.5,
  meanTime: 6,
  glowGain: 1,
  gasDrag: 0,
};

/** Share of the gas drag felt by tracers of each population: bulge, old disk, young, gas. */
const DRAG_BY_POP = [0, 0, 0.35, 1] as const;

/** Two state textures (pos, vel) and the framebuffers that write them. */
class Bodies {
  readonly pos: WebGLTexture;
  readonly half: Target;
  readonly vel: [WebGLTexture, WebGLTexture];
  /** kick[i] writes pos and vel[1 - i], reading vel[i]. */
  readonly kick: [Target, Target];
  velIndex = 0;

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly width: number,
    readonly height: number,
    caps: GLCaps,
  ) {
    const f = formats(gl, caps).rgba32;
    this.pos = makeTexture(gl, width, height, f);
    this.half = new Target(gl, width, height, f);
    this.vel = [makeTexture(gl, width, height, f), makeTexture(gl, width, height, f)];
    this.kick = [
      new Target(gl, width, height, f, [this.pos, this.vel[1]]),
      new Target(gl, width, height, f, [this.pos, this.vel[0]]),
    ];
  }

  get velRead(): WebGLTexture {
    return this.vel[this.velIndex];
  }

  upload(pos: Float32Array, vel: Float32Array): void {
    const gl = this.gl;
    const n = this.width * this.height * 4;
    const pad = (a: Float32Array) => (a.length === n ? a : (() => { const o = new Float32Array(n); o.set(a.subarray(0, n)); return o; })());
    this.velIndex = 0;
    gl.bindTexture(gl.TEXTURE_2D, this.pos);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RGBA, gl.FLOAT, pad(pos));
    gl.bindTexture(gl.TEXTURE_2D, this.vel[0]);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RGBA, gl.FLOAT, pad(vel));
  }

  /** Read back current positions and velocities (RGBA per body). */
  read(): { pos: Float32Array; vel: Float32Array } {
    const k = this.kick[1 - this.velIndex]; // a target that has pos at 0 and velRead at 1
    return { pos: k.readRGBA(0), vel: k.readRGBA(1) };
  }

  dispose(): void {
    const gl = this.gl;
    this.half.dispose();
    for (const t of this.kick) gl.deleteFramebuffer(t.fbo);
    gl.deleteTexture(this.pos);
    for (const t of this.vel) gl.deleteTexture(t);
  }
}

/**
 * The galaxy N-body system on the GPU: stars (sources first, then tracers)
 * and up to four halo bodies, advanced together with drift-kick-drift
 * leapfrog. Sources and halos interact by direct summation.
 */
export class GalaxySim {
  readonly count: number;
  readonly sources: number;
  readonly sourceMass: number;
  readonly haloCount: number;
  readonly stars: Bodies;
  readonly halos: Bodies;
  readonly attr: WebGLTexture;
  readonly haloParams = new Float32Array(MAX_GALAXIES * 4);
  time = 0;
  steps = 0;
  private readonly drift: Program;
  private readonly kickStars: Program;
  private readonly kickHalos: Program;
  /** Source positions for the uniform blocks, copied from the half-step texture each step. */
  private readonly sourceBuffer: WebGLBuffer;
  private readonly chunk: number;
  private readonly blocks: number;

  constructor(
    readonly gl: WebGL2RenderingContext,
    caps: GLCaps,
    init: InitialState,
  ) {
    if (!caps.floatRender) throw new Error('The galaxy needs EXT_color_buffer_float for its 32-bit state.');
    this.count = init.count;
    this.sources = init.sources;
    this.sourceMass = init.sourceMass;
    this.haloCount = Math.min(init.halos.length, MAX_GALAXIES);
    const width = Math.min(STATE_WIDTH, this.count);
    const height = Math.ceil(this.count / width);
    this.stars = new Bodies(gl, width, height, caps);
    this.halos = new Bodies(gl, MAX_GALAXIES, 1, caps);
    const f = formats(gl, caps).rgba32;
    this.attr = makeTexture(gl, width, height, f);
    if (this.sources > MAX_SOURCES) throw new Error(`At most ${MAX_SOURCES} sources are supported.`);
    // Uniform blocks of up to 4096 sources (64 KiB); WebGL2 guarantees 16 KiB.
    this.chunk = Math.min(4096, Math.floor((gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE) as number) / 16));
    this.blocks = Math.ceil(MAX_SOURCES / this.chunk);
    this.sourceBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.sourceBuffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, (this.blocks * this.chunk + width) * 16, gl.DYNAMIC_COPY);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.drift = new Program(gl, FULLSCREEN_VS, DRIFT, 'galaxy-drift');
    this.kickStars = new Program(gl, FULLSCREEN_VS, kickStars(this.chunk, this.blocks), 'galaxy-kick-stars');
    this.kickHalos = new Program(gl, FULLSCREEN_VS, kickHalos(this.chunk, this.blocks), 'galaxy-kick-halos');
    for (const prog of [this.kickStars, this.kickHalos]) {
      for (let b = 0; b < this.blocks; b++) {
        const index = gl.getUniformBlockIndex(prog.program, `Sources${b}`);
        if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(prog.program, index, b);
      }
    }
    this.load(init);
  }

  get width(): number {
    return this.stars.width;
  }

  load(init: InitialState): void {
    const gl = this.gl;
    this.stars.upload(init.pos, init.vel);
    const n = this.stars.width * this.stars.height * 4;
    const attr = new Float32Array(n);
    attr.set(init.attr.subarray(0, n));
    gl.bindTexture(gl.TEXTURE_2D, this.attr);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.stars.width, this.stars.height, gl.RGBA, gl.FLOAT, attr);
    this.setHalos(init.halos);
    this.time = 0;
    this.steps = 0;
  }

  setHalos(halos: HaloBody[]): void {
    const hp = new Float32Array(MAX_GALAXIES * 4);
    const hv = new Float32Array(MAX_GALAXIES * 4);
    this.haloParams.fill(0);
    halos.slice(0, MAX_GALAXIES).forEach((h, i) => {
      hp.set([...h.pos, 0], i * 4);
      hv.set([...h.vel, 0], i * 4);
      this.haloParams.set([h.haloMass, h.haloScale, h.bulgeMass, h.bulgeScale], i * 4);
    });
    this.halos.upload(hp, hv);
  }

  /** Positions of the stars (current texture), for drawing. */
  get positions(): WebGLTexture {
    return this.stars.pos;
  }

  get velocities(): WebGLTexture {
    return this.stars.velRead;
  }

  step(p: StepParams): void {
    const gl = this.gl;
    const s = this.stars, h = this.halos;
    gl.disable(gl.BLEND);

    // drift half a step
    const drift = this.drift.use();
    drift.float('uHalfDt', p.dt * 0.5);
    drift.tex('uPos', s.pos, 0).tex('uVel', s.velRead, 1);
    s.half.bind();
    drawFullscreen(gl);
    drift.tex('uPos', h.pos, 0).tex('uVel', h.velRead, 1);
    h.half.bind();
    drawFullscreen(gl);

    // copy the sources' half-step positions into the uniform buffer (on the GPU)
    if (this.sources > 0) {
      const w = s.width;
      const rows = Math.ceil(this.sources / w);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.half.fbo);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.sourceBuffer);
      gl.readPixels(0, 0, rows > 1 ? w : this.sources, rows, gl.RGBA, gl.FLOAT, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    }
    for (let b = 0; b < this.blocks; b++) {
      gl.bindBufferRange(gl.UNIFORM_BUFFER, b, this.sourceBuffer, b * this.chunk * 16, this.chunk * 16);
    }

    // halos: kick (from sources and each other) and drift the second half
    const kh = this.kickHalos.use();
    this.bindShared(kh, p);
    kh.float('uFriction', p.friction * FRICTION_SCALE);
    h.kick[h.velIndex].bind();
    drawFullscreen(gl);

    // stars
    const ks = this.kickStars.use();
    this.bindShared(ks, p);
    ks.tex('uPos', s.half.texture, 0)
      .tex('uVel', s.velRead, 3)
      .tex('uAttr', this.attr, 4)
      .float('uInvKernel2', 1 / (p.kernel * p.kernel))
      .float('uGlowDecay', Math.exp(-p.dt / Math.max(p.glowTime, 1e-3)))
      .float('uMeanRate', Math.min(1, p.dt / Math.max(p.meanTime, 1e-3)))
      .float('uGlowGain', p.glowGain)
      .float('uGasDrag', p.gasDrag)
      .vec4('uDragByPop', ...DRAG_BY_POP);
    s.kick[s.velIndex].bind();
    drawFullscreen(gl);

    s.velIndex = 1 - s.velIndex;
    h.velIndex = 1 - h.velIndex;
    this.time += p.dt;
    this.steps++;
  }

  private bindShared(prog: Program, p: StepParams): void {
    const h = this.halos;
    prog
      .tex('uHaloPos', h.half.texture, 1)
      .tex('uHaloVel', h.velRead, 2)
      .vec4v('uHalo', this.haloParams)
      .int('uHaloCount', this.haloCount)
      .int('uSources', this.sources)
      .int('uWidth', this.stars.width)
      .float('uSourceMass', this.sourceMass)
      .float('uEps2', p.softening * p.softening)
      .float('uDt', p.dt);
  }

  /** Block until every step issued so far has finished on the GPU (reads one texel of the state). */
  finish(): void {
    const gl = this.gl;
    const px = new Float32Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.stars.kick[1 - this.stars.velIndex].fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Read back the state (for tests and diagnostics). */
  read(): { pos: Float32Array; vel: Float32Array; haloPos: Vec3[]; haloVel: Vec3[] } {
    const s = this.stars.read();
    const h = this.halos.read();
    const v3 = (a: Float32Array, i: number): Vec3 => [a[i * 4], a[i * 4 + 1], a[i * 4 + 2]];
    return {
      pos: s.pos,
      vel: s.vel,
      haloPos: Array.from({ length: this.haloCount }, (_, i) => v3(h.pos, i)),
      haloVel: Array.from({ length: this.haloCount }, (_, i) => v3(h.vel, i)),
    };
  }

  dispose(): void {
    this.stars.dispose();
    this.halos.dispose();
    this.gl.deleteTexture(this.attr);
    this.gl.deleteBuffer(this.sourceBuffer);
    for (const p of [this.drift, this.kickStars, this.kickHalos]) p.dispose();
  }
}
