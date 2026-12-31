import { type GLCaps, FULLSCREEN_VS, Program, Target, drawFullscreen, formats, makeTexture } from '../../gl/gl';
import type { FluidSolver } from './solver';
import * as P from './shaders/particles';

export type ParticleColorMode = 'populations' | 'gradient' | 'dye' | 'vorticity';
const COLOR_MODE_INDEX: Record<ParticleColorMode, number> = { populations: 0, gradient: 1, dye: 2, vorticity: 3 };

export interface ParticleUpdate {
  dt: number;
  time: number;
  lifetime: number;
  lifeJitter: number;
  spawnBias: number;
  /** x, y, radius per spawn point (domain units). */
  spawnPoints: Float32Array;
  spawnCount: number;
  colorMode: ParticleColorMode;
  palette: Float32Array; // 3 * MAX_PALETTE linear RGB
  paletteSize: number;
  brightnessJitter: number;
  vortScale: number;
}

export interface ParticleDraw {
  halfWidth: number;
  softness: number;
  roundCaps: boolean;
  opacity: number;
}

const STATE_WIDTH = 512;

/** A double-buffered set of MRT state textures for one population of particles. */
class StateBuffers {
  readonly targets: [Target, Target];
  readonly textures: [WebGLTexture[], WebGLTexture[]];
  index = 0;
  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly width: number,
    readonly height: number,
    caps: GLCaps,
  ) {
    const f = formats(gl, caps).rgba32;
    const make = () => [0, 1, 2].map(() => makeTexture(gl, width, height, f));
    this.textures = [make(), make()];
    this.targets = [
      new Target(gl, width, height, f, this.textures[0]),
      new Target(gl, width, height, f, this.textures[1]),
    ];
  }
  get read(): WebGLTexture[] {
    return this.textures[this.index];
  }
  get write(): Target {
    return this.targets[1 - this.index];
  }
  swap(): void {
    this.index = 1 - this.index;
  }
  dispose(): void {
    for (const t of this.targets) this.gl.deleteFramebuffer(t.fbo);
    for (const set of this.textures) for (const t of set) this.gl.deleteTexture(t);
  }
}

/**
 * Thousands of Lagrangian particles living entirely on the GPU. Each frame
 * they are advected through the solver's velocity field (RK3), respawned when
 * their lifetime ends, and drawn as segments into a persistent trail buffer.
 */
export class ParticleSystem {
  readonly count: number;
  private readonly state: StateBuffers;
  private readonly update: Program;
  private readonly draw: Program;
  private frame = 0;
  private readonly vao: WebGLVertexArrayObject;

  constructor(
    readonly gl: WebGL2RenderingContext,
    caps: GLCaps,
    count: number,
  ) {
    this.count = Math.max(1, Math.floor(count));
    const height = Math.ceil(this.count / STATE_WIDTH);
    this.state = new StateBuffers(gl, STATE_WIDTH, height, caps);
    this.update = new Program(gl, FULLSCREEN_VS, P.PARTICLE_UPDATE, 'particle-update');
    this.draw = new Program(gl, P.PARTICLE_DRAW_VS, P.PARTICLE_DRAW_FS, 'particle-draw');
    this.vao = gl.createVertexArray()!;
    this.reset();
  }

  reset(): void {
    for (const t of this.state.targets) t.clear();
    this.frame = 0;
  }

  /** Position texture (x, y, prevX, prevY) of the current state. */
  get positions(): WebGLTexture {
    return this.state.read[0];
  }

  step(solver: FluidSolver, u: ParticleUpdate): void {
    const gl = this.gl;
    const prog = this.update.use();
    gl.uniform2i(prog.loc('uGrid'), solver.nx, solver.ny);
    gl.uniform2i(prog.loc('uDyeSize'), solver.dyeWidth, solver.dyeHeight);
    gl.uniform1ui(prog.loc('uFrame'), this.frame++);
    const [pos, attr, col] = this.state.read;
    prog
      .float('uH', solver.h)
      .tex('uVelocity', solver.velocity.read.texture, 0)
      .tex('uPos', pos, 1)
      .tex('uAttr', attr, 2)
      .tex('uColor', col, 3)
      .tex('uDye', solver.dye.read.texture, 4)
      .tex('uVorticity', solver.vorticity.texture, 5)
      .int('uStateWidth', STATE_WIDTH)
      .int('uCount', this.count)
      .float('uDt', u.dt)
      .float('uTime', u.time)
      .float('uLifetime', u.lifetime)
      .float('uLifeJitter', u.lifeJitter)
      .float('uSpawnBias', u.spawnBias)
      .vec4v('uSpawnPoints', u.spawnPoints)
      .int('uSpawnCount', Math.min(u.spawnCount, P.MAX_SPAWN_POINTS))
      .int('uColorMode', COLOR_MODE_INDEX[u.colorMode])
      .vec3v('uPalette', u.palette)
      .int('uPaletteSize', Math.max(1, Math.min(u.paletteSize, P.MAX_PALETTE)))
      .float('uBrightnessJitter', u.brightnessJitter)
      .float('uVortScale', u.vortScale);
    this.state.write.bind();
    drawFullscreen(gl);
    this.state.swap();
  }

  /** Additively draw the latest segments into the bound target (size w x h px). */
  render(solver: FluidSolver, width: number, height: number, d: ParticleDraw): void {
    const gl = this.gl;
    const prog = this.draw.use();
    const [pos, attr, col] = this.state.read;
    prog
      .tex('uPos', pos, 0)
      .tex('uAttr', attr, 1)
      .tex('uColor', col, 2)
      .int('uStateWidth', STATE_WIDTH)
      .vec2('uDomain', solver.width, 1)
      .vec2('uViewport', width, height)
      .float('uHalfWidth', d.halfWidth)
      .float('uSoftness', d.softness)
      .float('uRoundCaps', d.roundCaps ? 1 : 0)
      .float('uOpacity', d.opacity)
      .float('uMaxSegment', 0.25 * Math.max(width, height));
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.count);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  /** Read back (x, y, prevX, prevY) per particle; for tests and diagnostics. */
  readPositions(): Float32Array {
    const t = this.state.targets[this.state.index];
    return t.readRGBA(0).subarray(0, this.count * 4);
  }

  /** Overwrite positions (and keep particles alive for `life` seconds). */
  setPositions(xy: Float32Array, life = 1e6): void {
    const gl = this.gl;
    const w = STATE_WIDTH;
    const h = this.state.height;
    const pos = new Float32Array(w * h * 4);
    const attr = new Float32Array(w * h * 4);
    const col = new Float32Array(w * h * 4);
    for (let i = 0; i < this.count; i++) {
      pos.set([xy[i * 2], xy[i * 2 + 1], xy[i * 2], xy[i * 2 + 1]], i * 4);
      attr.set([0, life, 0, 0], i * 4);
      col.set([1, 1, 1, 1], i * 4);
    }
    const [tp, ta, tc] = this.state.read;
    for (const [tex, data] of [[tp, pos], [ta, attr], [tc, col]] as const) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, data);
    }
  }

  dispose(): void {
    this.state.dispose();
    this.update.dispose();
    this.draw.dispose();
    this.gl.deleteVertexArray(this.vao);
  }
}
