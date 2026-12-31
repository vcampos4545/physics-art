// The reaction-diffusion simulation on the GPU: the state ping-pong, the
// per-frame parameter field, the step, seeding, the brush, resampling onto a
// new grid and the whole-canvas measurement.

import { type GLCaps, FULLSCREEN_VS, PingPong, Program, Target, drawFullscreen, formats } from '../../gl/gl';
import { noisePermutation } from '../../lib/noise';
import { mulberry32 } from '../../lib/random';
import {
  DRIFT_RATE,
  FEED_SPAN,
  type FieldStats,
  type Homeostasis,
  MAX_SEEDS,
  type SeedDisc,
  TURN_RATE,
  initialHomeostasis,
  regulate,
  saddleNodeSlope,
  seedLayout,
  substeps,
} from './model';
import { BRUSHES, COLOR_BY, FLOWS, type MorphSettings, SEEDINGS } from './settings';
import { BRUSH_FS, PARAMS_FS, REDUCE_FS, RESAMPLE_FS, SEED_FS, STEP_FS, SURFACE_FS } from './shaders';

/** Cells per side of a measurement block. */
const BLOCK = 16;

export class MorphSim {
  width = 0;
  height = 0;
  state!: PingPong;
  params!: Target;
  /** Height, gradient and colour coordinate, filterable, for the material pass. */
  surface!: Target;
  private reduceTarget!: Target;
  /** Simulation time, time units. */
  time = 0;
  /** Noise time of the regions and of the flow, accumulated so slider changes never jump. */
  regionZ = 0;
  flowZ = 0;
  control: Homeostasis = initialHomeostasis();
  stats: FieldStats | null = null;
  /** Seeds planted by the controller since the start. */
  rescues = 0;

  private readonly programs: Record<'params' | 'step' | 'seed' | 'brush' | 'resample' | 'reduce' | 'surface', Program>;
  private readonly perm: WebGLTexture;
  private permSeed = -1;
  private offsets = new Float32Array(15);
  private readonly vao: WebGLVertexArrayObject;
  private pending: { buffer: WebGLBuffer; sync: WebGLSync; time: number } | null = null;
  private lastMeasureTime = 0;

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
    width: number,
    height: number,
  ) {
    const p = (fs: string, name: string) => new Program(gl, FULLSCREEN_VS, fs, `morph-${name}`);
    this.programs = {
      params: p(PARAMS_FS, 'params'),
      step: p(STEP_FS, 'step'),
      seed: p(SEED_FS, 'seed'),
      brush: p(BRUSH_FS, 'brush'),
      resample: p(RESAMPLE_FS, 'resample'),
      reduce: p(REDUCE_FS, 'reduce'),
      surface: p(SURFACE_FS, 'surface'),
    };
    this.perm = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.perm);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8UI, 512, 1);
    this.vao = gl.createVertexArray()!;
    this.allocate(width, height);
  }

  private allocate(width: number, height: number): void {
    const gl = this.gl;
    const f = formats(gl, this.caps);
    this.width = width;
    this.height = height;
    this.state = new PingPong(gl, width, height, f.rgba32);
    this.params = new Target(gl, width, height, f.rgba32);
    this.surface = new Target(gl, width, height, f.rgba16);
    this.reduceTarget = new Target(gl, Math.ceil(width / BLOCK), Math.ceil(height / BLOCK), f.rgba32);
  }

  private freeTargets(): void {
    this.state.dispose();
    this.params.dispose();
    this.surface.dispose();
    this.reduceTarget.dispose();
    this.dropPending();
  }

  /** Move onto a new grid, keeping the pattern where it is on the canvas. */
  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    const gl = this.gl;
    const old = this.state;
    this.params.dispose();
    this.surface.dispose();
    this.reduceTarget.dispose();
    this.dropPending();
    this.allocate(width, height);
    this.begin();
    this.programs.resample.use().tex('uState', old.read.texture, 0).vec2('uGrid', width, height);
    this.state.write.bind();
    drawFullscreen(gl);
    this.state.swap();
    old.dispose();
  }

  private begin(): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
  }

  private usePerm(seed: number): void {
    if (seed === this.permSeed) return;
    this.permSeed = seed;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.perm);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, noisePermutation(seed));
    const rand = mulberry32(seed ^ 0x5bd1e995);
    for (let i = 0; i < 15; i++) this.offsets[i] = rand() * 200;
  }

  /** Start over: empty substrate and the seeds of the settings. */
  reset(s: MorphSettings): void {
    this.time = 0;
    this.regionZ = 0;
    this.flowZ = 0;
    this.control = initialHomeostasis();
    this.stats = null;
    this.rescues = 0;
    this.lastMeasureTime = 0;
    this.dropPending();
    this.plant(s, SEEDINGS.indexOf(s.seeding.mode), seedLayout(s, this.width, this.height));
    this.updateParams(s);
  }

  /** Draw seeds: mode 0..3 start over, 4 adds `discs` to the current state. */
  plant(s: MorphSettings, mode: number, discs: readonly SeedDisc[], salt = 0): void {
    const gl = this.gl;
    this.usePerm(s.seed);
    this.begin();
    const data = new Float32Array(MAX_SEEDS * 4);
    discs.slice(0, MAX_SEEDS).forEach((d, i) => data.set([d.x, d.y, d.r, 0], i * 4));
    this.programs.seed
      .use()
      .tex('uPerm', this.perm, 0)
      .tex('uState', this.state.read.texture, 1)
      .vec2('uGrid', this.width, this.height)
      .int('uMode', mode)
      .vec4v('uSeeds', data)
      .int('uSeedCount', Math.min(MAX_SEEDS, discs.length))
      .float('uSalt', (s.seed % 97) + salt * 13.7);
    this.state.write.bind();
    drawFullscreen(gl);
    this.state.swap();
  }

  /** The feed, kill, diffusion and flow fields for the current time. */
  updateParams(s: MorphSettings): void {
    const gl = this.gl;
    this.usePerm(s.seed);
    this.begin();
    this.programs.params
      .use()
      .tex('uPerm', this.perm, 0)
      .vec2('uGrid', this.width, this.height)
      .float('uFeed', s.reaction.feed)
      .float('uKill', s.reaction.kill)
      .float('uSlope', saddleNodeSlope(s.reaction.feed))
      .float('uVariation', s.growth.variation)
      .float('uKillOffset', s.growth.homeostasis ? this.control.killOffset : 0)
      .float('uPatch', s.growth.patch)
      .float('uZ', this.regionZ)
      .float('uScaleVariation', s.growth.scaleVariation)
      .int('uFlow', FLOWS.indexOf(s.flow.field))
      .float('uFlowSize', s.flow.size)
      .float('uFlowZ', this.flowZ)
      .float('uClearings', s.growth.clearings)
      .vec3v('uOffset', this.offsets);
    this.params.bind();
    drawFullscreen(gl);
  }

  /** `count` explicit steps of `dt` with the current parameter field. */
  step(s: MorphSettings, dt: number, count: number): void {
    if (count <= 0) return;
    const gl = this.gl;
    this.begin();
    const p = this.programs.step
      .use()
      .tex('uParams', this.params.texture, 1)
      .float('uDu', s.reaction.diffusion)
      .float('uDv', s.reaction.diffusion * s.reaction.ratio)
      .float('uDt', dt)
      .float('uAniso', s.flow.anisotropy);
    for (let i = 0; i < count; i++) {
      p.tex('uState', this.state.read.texture, 0);
      this.state.write.bind();
      drawFullscreen(gl);
      this.state.swap();
    }
    this.time += dt * count;
    const span = dt * count;
    this.regionZ = (this.regionZ + span * DRIFT_RATE * s.growth.drift * (1 + this.control.drift)) % 256;
    this.flowZ = (this.flowZ + span * TURN_RATE * s.flow.turn) % 256;
  }

  /**
   * Advance by `time` time units in stable substeps, refreshing the parameter
   * field first. With `measureEvery`, measures synchronously (for tests and
   * warm-up) and runs the controller, so the result depends only on the
   * settings and the seed.
   */
  advance(s: MorphSettings, time: number, opts: { measureEvery?: number } = {}): void {
    const { count, dt } = substeps(time, s.reaction.diffusion, s.flow.anisotropy);
    this.updateParams(s);
    this.step(s, dt, count);
    if (opts.measureEvery && this.time - this.lastMeasureTime >= opts.measureEvery) {
      this.applyStats(s, this.measure(), this.time - this.lastMeasureTime);
      this.lastMeasureTime = this.time;
    }
  }

  /** Run `total` time units in chunks of `chunk`, measuring every `measureEvery`. */
  run(s: MorphSettings, total: number, chunk = 16, measureEvery = 400): void {
    for (let t = 0; t < total - 1e-9; t += chunk) this.advance(s, Math.min(chunk, total - t), { measureEvery });
  }

  private applyStats(s: MorphSettings, stats: FieldStats, dt: number): void {
    this.stats = stats;
    if (!s.growth.homeostasis) return;
    if (regulate(this.control, stats, dt)) {
      this.rescues++;
      const discs = seedLayout({ ...s, seeding: { ...s.seeding, mode: 'seeds', count: 3 } }, this.width, this.height, this.rescues);
      this.plant(s, 4, discs, this.rescues);
    }
  }

  /** Paint with the brush along a segment, in grid cells. */
  brush(s: MorphSettings, from: [number, number], to: [number, number], radius: number): void {
    const gl = this.gl;
    this.usePerm(s.seed);
    this.begin();
    this.programs.brush
      .use()
      .tex('uPerm', this.perm, 0)
      .tex('uState', this.state.read.texture, 1)
      .vec2('uGrid', this.width, this.height)
      .vec2('uFrom', from[0], from[1])
      .vec2('uTo', to[0], to[1])
      .float('uRadius', radius)
      .int('uBrush', BRUSHES.indexOf(s.seeding.brush))
      .float('uSalt', (this.time * 0.013) % 200);
    this.state.write.bind();
    drawFullscreen(gl);
    this.state.swap();
  }

  /** The surface texture for the material pass. */
  buildSurface(s: MorphSettings): void {
    const gl = this.gl;
    this.begin();
    const f = s.reaction.feed, span = s.growth.variation * FEED_SPAN;
    this.programs.surface
      .use()
      .tex('uState', this.state.read.texture, 0)
      .tex('uParams', this.params.texture, 1)
      .int('uColorBy', COLOR_BY.indexOf(s.material.colorBy))
      .vec2('uFeedRange', f - span - 1e-4, f + span + 1e-4);
    this.surface.bind();
    drawFullscreen(gl);
  }

  private reduce(): void {
    this.begin();
    this.programs.reduce.use().tex('uState', this.state.read.texture, 0).int('uBlock', BLOCK);
    this.reduceTarget.bind();
    drawFullscreen(this.gl);
  }

  private combine(blocks: Float32Array): FieldStats {
    const bw = this.reduceTarget.width, bh = this.reduceTarget.height;
    const sum = [0, 0, 0, 0];
    let total = 0;
    for (let j = 0; j < bh; j++) {
      for (let i = 0; i < bw; i++) {
        const n = Math.min(BLOCK, this.width - i * BLOCK) * Math.min(BLOCK, this.height - j * BLOCK);
        const k = (j * bw + i) * 4;
        for (let c = 0; c < 4; c++) sum[c] += blocks[k + c] * n;
        total += n;
      }
    }
    const [m, m2, tissue, activity] = sum.map((v) => v / total);
    return { meanV: m, varV: Math.max(0, m2 - m * m), tissue, activity };
  }

  /** Measure now, waiting for the GPU. */
  measure(): FieldStats {
    this.reduce();
    return this.combine(this.reduceTarget.readRGBA());
  }

  /**
   * In the live piece: start a measurement every `every` time units and pick
   * up the last one once the GPU has it, without stalling the frame.
   */
  measureAsync(s: MorphSettings, every: number): void {
    const gl = this.gl;
    if (this.pending) {
      const status = gl.clientWaitSync(this.pending.sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return;
      const t = this.reduceTarget;
      const data = new Float32Array(t.width * t.height * 4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pending.buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      const since = this.pending.time - this.lastMeasureTime;
      this.lastMeasureTime = this.pending.time;
      this.dropPending();
      this.applyStats(s, this.combine(data), since);
      return;
    }
    if (this.time - this.lastMeasureTime < every) return;
    this.reduce();
    const t = this.reduceTarget;
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, t.width * t.height * 16, gl.STREAM_READ);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, t.width, t.height, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    gl.flush();
    this.pending = { buffer, sync, time: this.time };
  }

  private dropPending(): void {
    if (!this.pending) return;
    this.gl.deleteSync(this.pending.sync);
    this.gl.deleteBuffer(this.pending.buffer);
    this.pending = null;
  }

  /** The raw state, RGBA per cell, bottom row first. */
  readState(): Float32Array {
    return this.state.read.readRGBA();
  }

  dispose(): void {
    this.freeTargets();
    this.gl.deleteTexture(this.perm);
    this.gl.deleteVertexArray(this.vao);
    for (const p of Object.values(this.programs)) p.dispose();
  }
}
