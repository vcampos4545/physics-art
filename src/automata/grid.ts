import { type GLCaps, FULLSCREEN_VS, PingPong, Program, Target, drawFullscreen, formats } from '../gl/gl';
import { REDUCE, paintSource, stepSource } from './shaders';

/** The GPU half of a rule: GLSL snippets plus the uniforms they read. */
export interface RuleKernel<S> {
  /** Defines `vec4 stepCell(ivec2 c)`. */
  step: string;
  /** Defines `vec4 paintCell(vec4 old, ivec2 c, float rnd, int mode)`. */
  paint: string;
  /** Set the rule's uniforms on a step, paint or shade program. */
  uniforms(p: Program, s: S): void;
}

/**
 * A toroidal grid of cells stepped on the GPU: the state ping-pong, the step
 * and brush passes, and a reduction that measures the whole grid.
 */
export class AutomatonGrid<S> {
  readonly state: PingPong;
  /** Generations since the grid was last seeded. */
  generation = 0;
  private readonly stepProgram: Program;
  private readonly paintProgram: Program;
  private readonly reduceProgram: Program;
  private readonly reduceTargets: Target[] = [];
  private salt = 1;

  constructor(
    readonly gl: WebGL2RenderingContext,
    caps: GLCaps,
    readonly nx: number,
    readonly ny: number,
    readonly kernel: RuleKernel<S>,
  ) {
    const f = formats(gl, caps);
    this.state = new PingPong(gl, nx, ny, f.rgba32);
    this.state.clear();
    this.stepProgram = new Program(gl, FULLSCREEN_VS, stepSource(kernel.step), 'automaton-step');
    this.paintProgram = new Program(gl, FULLSCREEN_VS, paintSource(kernel.paint), 'automaton-paint');
    this.reduceProgram = new Program(gl, FULLSCREEN_VS, REDUCE, 'automaton-reduce');
    let w = nx, h = ny;
    do {
      w = Math.ceil(w / 8);
      h = Math.ceil(h / 8);
      this.reduceTargets.push(new Target(gl, w, h, f.rgba32));
    } while (w > 8 || h > 8);
  }

  /** Replace the whole state (nx * ny RGBA floats) and restart the count. */
  upload(data: Float32Array): void {
    this.state.read.upload(data);
    this.generation = 0;
  }

  read(): Float32Array {
    return this.state.read.readRGBA();
  }

  /** Bind the shared uniforms and the rule's own on a program. */
  private bindCommon(p: Program, settings: S): void {
    const gl = this.gl;
    p.use().tex('uState', this.state.read.texture, 0);
    gl.uniform2i(p.loc('uGrid'), this.nx, this.ny);
    gl.uniform1i(p.loc('uGen'), this.generation);
    this.salt = (Math.imul(this.salt, 1664525) + 1013904223) >>> 0;
    gl.uniform1ui(p.loc('uSalt'), this.salt);
    this.kernel.uniforms(p, settings);
  }

  /** Bind the state and shared uniforms on a display program (does not advance). */
  bindForShade(p: Program, settings: S): void {
    this.bindCommon(p, settings);
  }

  step(settings: S, count = 1): void {
    const gl = this.gl;
    for (let i = 0; i < count; i++) {
      this.bindCommon(this.stepProgram, settings);
      this.state.write.bind();
      drawFullscreen(gl);
      this.state.swap();
      this.generation++;
    }
  }

  /** Apply the rule's brush in a disc (centre and radius in cells). */
  paint(settings: S, cx: number, cy: number, radius: number, mode: number): void {
    const p = this.paintProgram;
    this.bindCommon(p, settings);
    p.vec2('uCenter', cx, cy).float('uRadius', radius).int('uMode', mode);
    this.state.write.bind();
    drawFullscreen(this.gl);
    this.state.swap();
  }

  /** Mean of each state channel over the grid. */
  measure(): [number, number, number, number] {
    const gl = this.gl;
    const p = this.reduceProgram.use();
    let src = this.state.read;
    for (const t of this.reduceTargets) {
      p.tex('uSource', src.texture, 0);
      gl.uniform2i(p.loc('uSize'), src.width, src.height);
      t.bind();
      drawFullscreen(gl);
      src = t;
    }
    const data = src.readRGBA();
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < data.length; i++) sum[i & 3] += data[i];
    const n = this.nx * this.ny;
    return [sum[0] / n, sum[1] / n, sum[2] / n, sum[3] / n];
  }

  dispose(): void {
    this.state.dispose();
    for (const t of this.reduceTargets) t.dispose();
    for (const p of [this.stepProgram, this.paintProgram, this.reduceProgram]) p.dispose();
  }
}
