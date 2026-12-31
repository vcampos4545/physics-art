// GPU passes of the interference piece: the emitter uniform buffer, the
// complex field textures both solvers write, the analytic superposition and
// the time-domain wave solver with its lock-in demodulation.

import { type GLCaps, FULLSCREEN_VS, Program, Target, drawFullscreen, formats, makeTexture } from '../../gl/gl';
import { type Band, MAX_BANDS, MAX_EMITTERS } from './arrays';
import type { MediumGrid } from './medium';
import { COURANT } from './physics';
import { FIELD_FS, WAVE_FIELD_FS, WAVE_STEP_FS } from './shaders';

const EMITTER_BINDING = 0;

/** The emitters as a uniform buffer (vec4 x, y, phase, amplitude). */
export class EmitterBuffer {
  readonly buffer: WebGLBuffer;
  constructor(readonly gl: WebGL2RenderingContext) {
    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer);
    gl.bufferData(gl.UNIFORM_BUFFER, MAX_EMITTERS * 16, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.UNIFORM_BUFFER, null);
  }

  /** Point a program's Emitters block at this buffer. */
  attach(prog: Program): void {
    const gl = this.gl;
    const index = gl.getUniformBlockIndex(prog.program, 'Emitters');
    if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(prog.program, index, EMITTER_BINDING);
  }

  upload(packed: Float32Array): void {
    const gl = this.gl;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, packed);
    gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, EMITTER_BINDING, this.buffer);
  }

  dispose(): void {
    this.gl.deleteBuffer(this.buffer);
  }
}

/** Set uBands, uBandStart and uBandCount from a frame's bands. */
export function setBands(prog: Program, bands: readonly Band[]): void {
  const gl = prog.gl;
  const start = new Int32Array(MAX_BANDS), count = new Int32Array(MAX_BANDS);
  bands.forEach((b, i) => {
    start[i] = b.start;
    count[i] = b.count;
  });
  prog.int('uBands', bands.length);
  gl.uniform1iv(prog.loc('uBandStart'), start);
  gl.uniform1iv(prog.loc('uBandCount'), count);
}

export function setFloats(prog: Program, name: string, values: ArrayLike<number>): void {
  const out = new Float32Array(MAX_BANDS);
  for (let i = 0; i < Math.min(MAX_BANDS, values.length); i++) out[i] = values[i];
  prog.gl.uniform1fv(prog.loc(name), out);
}

/** The complex field textures (filterable half float), written by either solver. */
export class FieldTargets {
  readonly textures: [WebGLTexture, WebGLTexture];
  readonly target: Target;
  constructor(
    readonly gl: WebGL2RenderingContext,
    caps: GLCaps,
    readonly width: number,
    readonly height: number,
  ) {
    const f = formats(gl, caps).rgba16;
    this.textures = [makeTexture(gl, width, height, f), makeTexture(gl, width, height, f)];
    this.target = new Target(gl, width, height, f, this.textures);
  }

  dispose(): void {
    this.gl.deleteFramebuffer(this.target.fbo);
    for (const t of this.textures) this.gl.deleteTexture(t);
  }
}

export interface AnalyticParams {
  aspect: number;
  bands: readonly Band[];
  /** Each band's source phase now. */
  phases: readonly number[];
  norms: readonly number[];
  chirpBeta: readonly number[];
  chirpK: number;
  chirpPhase: number;
}

/** Exact superposition of the point sources into the field textures. */
export class AnalyticField {
  private readonly prog: Program;
  constructor(
    readonly gl: WebGL2RenderingContext,
    emitters: EmitterBuffer,
  ) {
    this.prog = new Program(gl, FULLSCREEN_VS, FIELD_FS, 'interference-field');
    emitters.attach(this.prog);
  }

  render(out: FieldTargets, p: AnalyticParams): void {
    const gl = this.gl;
    const prog = this.prog.use();
    setBands(prog, p.bands);
    setFloats(prog, 'uK', p.bands.map((b) => b.k));
    setFloats(prog, 'uPhase', p.phases);
    setFloats(prog, 'uNorm', p.norms);
    setFloats(prog, 'uChirpBeta', p.chirpBeta);
    prog.float('uAspect', p.aspect).float('uChirpK', p.chirpK).float('uChirpPhase', p.chirpPhase);
    out.target.bind();
    gl.disable(gl.BLEND);
    drawFullscreen(gl);
  }

  dispose(): void {
    this.prog.dispose();
  }
}

export interface WaveStepParams {
  bands: readonly Band[];
  /** Drive phase of each band at the end of the step. */
  theta: readonly number[];
  /** Lock-in averaging rate for this step (0..1). */
  alpha: number;
  /** Uniform damping per step. */
  loss: number;
  /** Courant number; defaults to the piece's. */
  courant?: number;
  /** Source strength; defaults to one that matches the analytic field's amplitude. */
  sourceGain?: number;
}

/** Radius of a soft source, in cells. */
export const SOURCE_RADIUS = 0.9;

/**
 * Source gain that makes a wave-solver emitter as loud as an analytic one:
 * a gaussian of strength q radiates |u| ≈ q / (4C²) · √(2 / (π k r)) in 2D,
 * and the analytic spreading is √(2π / (k r)), so q = 4πC² and the gain is
 * that over the gaussian's sum, 2πσ².
 */
export function matchedSourceGain(courant: number): number {
  return (2 * courant * courant) / (SOURCE_RADIUS * SOURCE_RADIUS);
}

/**
 * The 2D wave equation on a grid of nx × ny cells (one per field texel),
 * leapfrog in time. State: (u, previous u, I0, Q0) and (I1, Q1, I2, Q2).
 */
export class WaveSolver {
  readonly medium: WebGLTexture;
  private states: [Target, Target];
  private stateTextures: WebGLTexture[][];
  private current = 0;
  private readonly step_: Program;
  private readonly toField_: Program;
  steps = 0;

  constructor(
    readonly gl: WebGL2RenderingContext,
    caps: GLCaps,
    readonly nx: number,
    readonly ny: number,
    medium: MediumGrid,
    emitters: EmitterBuffer,
  ) {
    if (medium.nx !== nx || medium.ny !== ny) throw new Error('medium does not match the grid');
    const f = formats(gl, caps);
    this.stateTextures = [0, 1].map(() => [makeTexture(gl, nx, ny, f.rgba32), makeTexture(gl, nx, ny, f.rgba32)]);
    this.states = [new Target(gl, nx, ny, f.rgba32, this.stateTextures[0]), new Target(gl, nx, ny, f.rgba32, this.stateTextures[1])];
    this.medium = makeTexture(gl, nx, ny, f.rgba16);
    gl.bindTexture(gl.TEXTURE_2D, this.medium);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, nx, ny, gl.RGBA, gl.FLOAT, medium.data);
    this.step_ = new Program(gl, FULLSCREEN_VS, WAVE_STEP_FS, 'interference-wave-step');
    this.toField_ = new Program(gl, FULLSCREEN_VS, WAVE_FIELD_FS, 'interference-wave-field');
    emitters.attach(this.step_);
    this.clear();
  }

  clear(): void {
    const gl = this.gl;
    for (const t of this.states) {
      t.bind();
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
      gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.steps = 0;
  }

  /** Set the field directly: u now and u one step ago (for tests). */
  setField(u: Float32Array, prev: Float32Array): void {
    const gl = this.gl;
    const data = new Float32Array(this.nx * this.ny * 4);
    for (let i = 0; i < this.nx * this.ny; i++) {
      data[i * 4] = u[i];
      data[i * 4 + 1] = prev[i];
    }
    gl.bindTexture(gl.TEXTURE_2D, this.stateTextures[this.current][0]);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.nx, this.ny, gl.RGBA, gl.FLOAT, data);
    gl.bindTexture(gl.TEXTURE_2D, this.stateTextures[this.current][1]);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.nx, this.ny, gl.RGBA, gl.FLOAT, new Float32Array(this.nx * this.ny * 4));
  }

  step(p: WaveStepParams): void {
    const gl = this.gl;
    const courant = p.courant ?? COURANT;
    const src = this.stateTextures[this.current];
    const prog = this.step_.use();
    prog.tex('uState', src[0], 0).tex('uState2', src[1], 1).tex('uMedium', this.medium, 2);
    setBands(prog, p.bands);
    setFloats(prog, 'uTheta', p.theta);
    prog
      .vec2('uGrid', this.nx, this.ny)
      .float('uC2', courant * courant)
      .float('uLoss', p.loss)
      .float('uAlpha', p.alpha)
      .float('uSourceGain', p.sourceGain ?? matchedSourceGain(courant))
      .float('uSourceRadius', SOURCE_RADIUS);
    gl.disable(gl.BLEND);
    this.states[1 - this.current].bind();
    drawFullscreen(gl);
    this.current = 1 - this.current;
    this.steps++;
  }

  /** Write the lock-in amplitudes as complex fields. */
  toField(out: FieldTargets, bands: readonly Band[], theta: readonly number[], norms: readonly number[]): void {
    const gl = this.gl;
    const src = this.stateTextures[this.current];
    const prog = this.toField_.use();
    prog.tex('uState', src[0], 0).tex('uState2', src[1], 1).int('uBands', bands.length);
    setFloats(prog, 'uTheta', theta);
    setFloats(prog, 'uNorm', norms);
    out.target.bind();
    gl.disable(gl.BLEND);
    drawFullscreen(gl);
  }

  /** Read back the state: RGBA (u, prev, I0, Q0) per cell, and the second texture. */
  read(): { state: Float32Array; state2: Float32Array } {
    const t = this.states[this.current];
    return { state: t.readRGBA(0), state2: t.readRGBA(1) };
  }

  /** Make sure every step has run (for timing). */
  finish(): void {
    const px = new Float32Array(4);
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.states[this.current].fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  dispose(): void {
    const gl = this.gl;
    for (const t of this.states) gl.deleteFramebuffer(t.fbo);
    for (const pair of this.stateTextures) for (const t of pair) gl.deleteTexture(t);
    gl.deleteTexture(this.medium);
    this.step_.dispose();
    this.toField_.dispose();
  }
}
