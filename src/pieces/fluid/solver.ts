import { type GLCaps, PingPong, Program, Target, FULLSCREEN_VS, drawFullscreen, formats } from '../../gl/gl';
import * as S from './shaders/solver';

export type AdvectionScheme = 'maccormack' | 'semi-lagrangian';

export interface ForceInputs {
  dt: number;
  drag: number;
  confinement: number;
  /** Grid-scale viscosity in cells^2 / s. */
  viscosity: number;
  /** Gyres: centre x, y, radius (domain units) and stream-function amplitude. */
  modes: Float32Array;
  modeCount: number;
  /** x, y, vx, vy per stirrer, domain units. */
  stirrers: Float32Array;
  /** radius, push, swirl, unused per stirrer. */
  stirrerParams: Float32Array;
  stirrerCount: number;
}

export interface DyeSource {
  x: number;
  y: number;
  radius: number;
  amount: number;
  color: [number, number, number];
}

export interface SolverOptions {
  /** Velocity grid size in cells. */
  nx: number;
  ny: number;
  /** Dye texels per velocity cell along each axis (1 = same resolution). */
  dyeScale: number;
}

/**
 * Incompressible 2D Navier-Stokes on a staggered (MAC) grid, entirely on the
 * GPU. One step is: forces (with confinement from the current vorticity),
 * self-advection (MacCormack or semi-Lagrangian), pressure projection, then
 * vorticity of the projected field for confinement and display.
 */
export class FluidSolver {
  readonly nx: number;
  readonly ny: number;
  /** Cell size in domain units; the domain is nx*h wide and 1 tall. */
  readonly h: number;
  readonly dyeWidth: number;
  readonly dyeHeight: number;

  readonly velocity: PingPong;
  readonly pressure: PingPong;
  readonly divergence: Target;
  readonly vorticity: Target;
  readonly confinementForce: Target;
  readonly dye: PingPong;
  private readonly velFwd: Target;
  private readonly velBack: Target;
  private readonly dyeFwd: Target;
  private readonly dyeBack: Target;

  private readonly programs: Record<
    'advectVel' | 'maccormackVel' | 'advectField' | 'maccormackField' | 'vorticity' | 'confinement' | 'forces' | 'divergence' | 'sor' | 'gradient' | 'scale' | 'inject',
    Program
  >;
  private readonly sourceData = new Float32Array(4 * (S.MAX_STIRRERS + 1));
  private readonly sourceColors = new Float32Array(3 * (S.MAX_STIRRERS + 1));

  constructor(
    readonly gl: WebGL2RenderingContext,
    caps: GLCaps,
    opts: SolverOptions,
  ) {
    this.nx = opts.nx;
    this.ny = opts.ny;
    this.h = 1 / opts.ny;
    this.dyeWidth = Math.max(1, Math.round(opts.nx * opts.dyeScale));
    this.dyeHeight = Math.max(1, Math.round(opts.ny * opts.dyeScale));
    const f = formats(gl, caps);
    this.velocity = new PingPong(gl, this.nx, this.ny, f.rg32);
    this.velFwd = new Target(gl, this.nx, this.ny, f.rg32);
    this.velBack = new Target(gl, this.nx, this.ny, f.rg32);
    this.pressure = new PingPong(gl, this.nx, this.ny, f.r32);
    this.divergence = new Target(gl, this.nx, this.ny, f.r32);
    this.vorticity = new Target(gl, this.nx, this.ny, f.r32);
    this.confinementForce = new Target(gl, this.nx, this.ny, f.rg32);
    this.dye = new PingPong(gl, this.dyeWidth, this.dyeHeight, f.rgba16);
    this.dyeFwd = new Target(gl, this.dyeWidth, this.dyeHeight, f.rgba16);
    this.dyeBack = new Target(gl, this.dyeWidth, this.dyeHeight, f.rgba16);

    const p = (name: string, src: string) => new Program(gl, FULLSCREEN_VS, src, name);
    this.programs = {
      advectVel: p('advect-velocity', S.ADVECT_VELOCITY),
      maccormackVel: p('maccormack-velocity', S.MACCORMACK_VELOCITY),
      advectField: p('advect-field', S.ADVECT_FIELD),
      maccormackField: p('maccormack-field', S.MACCORMACK_FIELD),
      vorticity: p('vorticity', S.VORTICITY),
      confinement: p('confinement', S.CONFINEMENT),
      forces: p('forces', S.FORCES),
      divergence: p('divergence', S.DIVERGENCE),
      sor: p('pressure-sor', S.PRESSURE_SOR),
      gradient: p('gradient-subtract', S.GRADIENT_SUBTRACT),
      scale: p('scale', S.SCALE),
      inject: p('dye-inject', S.DYE_INJECT),
    };
    this.reset();
  }

  /** Domain width in domain units (height is 1). */
  get width(): number {
    return this.nx * this.h;
  }

  reset(): void {
    this.velocity.clear();
    this.pressure.clear();
    this.divergence.clear();
    this.vorticity.clear();
    this.confinementForce.clear();
    this.dye.clear();
  }

  private grid(prog: Program): Program {
    const gl = this.gl;
    gl.uniform2i(prog.loc('uGrid'), this.nx, this.ny);
    prog.float('uH', this.h);
    return prog;
  }

  // ---- velocity -----------------------------------------------------------

  applyForces(f: ForceInputs): void {
    const gl = this.gl;
    const conf = this.grid(this.programs.confinement.use());
    conf.tex('uVorticity', this.vorticity.texture, 0).float('uConfinement', f.confinement);
    this.confinementForce.bind();
    drawFullscreen(gl);
    const prog = this.grid(this.programs.forces.use());
    prog
      .tex('uVelocity', this.velocity.read.texture, 0)
      .tex('uConfinementForce', this.confinementForce.texture, 1)
      .float('uDt', f.dt)
      .float('uDrag', f.drag)
      .float('uViscosity', f.viscosity)
      .vec4v('uModes', f.modes)
      .int('uModeCount', f.modeCount)
      .vec4v('uStirrers', f.stirrers)
      .vec4v('uStirrerParams', f.stirrerParams)
      .int('uStirrerCount', f.stirrerCount);
    this.velocity.write.bind();
    drawFullscreen(gl);
    this.velocity.swap();
  }

  advectVelocity(dt: number, scheme: AdvectionScheme): void {
    const gl = this.gl;
    const adv = this.grid(this.programs.advectVel.use());
    adv.tex('uVelocity', this.velocity.read.texture, 0);
    if (scheme === 'semi-lagrangian') {
      adv.tex('uSource', this.velocity.read.texture, 1).float('uDt', dt);
      this.velocity.write.bind();
      drawFullscreen(gl);
      this.velocity.swap();
      return;
    }
    adv.tex('uSource', this.velocity.read.texture, 1).float('uDt', dt);
    this.velFwd.bind();
    drawFullscreen(gl);
    adv.tex('uSource', this.velFwd.texture, 1).float('uDt', -dt);
    this.velBack.bind();
    drawFullscreen(gl);
    const mc = this.grid(this.programs.maccormackVel.use());
    mc.tex('uVelocity', this.velocity.read.texture, 0)
      .tex('uForward', this.velFwd.texture, 1)
      .tex('uBackward', this.velBack.texture, 2)
      .float('uDt', dt);
    this.velocity.write.bind();
    drawFullscreen(gl);
    this.velocity.swap();
  }

  computeDivergence(): void {
    const prog = this.grid(this.programs.divergence.use());
    prog.tex('uVelocity', this.velocity.read.texture, 0);
    this.divergence.bind();
    drawFullscreen(this.gl);
  }

  /**
   * Make the velocity divergence-free: solve lap(phi) = div(u) by red-black
   * SOR starting from the previous solution (scaled by warmStart), then
   * u -= grad(phi).
   */
  project(iterations: number, omega = 1.8, warmStart = 0.9): void {
    const gl = this.gl;
    this.computeDivergence();
    if (warmStart !== 1) {
      const sc = this.programs.scale.use();
      sc.tex('uSource', this.pressure.read.texture, 0).float('uScale', warmStart);
      this.pressure.write.bind();
      drawFullscreen(gl);
      this.pressure.swap();
    }
    const sor = this.programs.sor.use();
    gl.uniform2i(sor.loc('uGrid'), this.nx, this.ny);
    sor.float('uH', this.h).float('uOmega', omega).tex('uDivergence', this.divergence.texture, 1);
    for (let i = 0; i < iterations; i++) {
      for (let parity = 0; parity < 2; parity++) {
        sor.tex('uPressure', this.pressure.read.texture, 0).int('uParity', parity);
        this.pressure.write.bind();
        drawFullscreen(gl);
        this.pressure.swap();
      }
    }
    const grad = this.grid(this.programs.gradient.use());
    grad.tex('uVelocity', this.velocity.read.texture, 0).tex('uPressure', this.pressure.read.texture, 1);
    this.velocity.write.bind();
    drawFullscreen(gl);
    this.velocity.swap();
  }

  computeVorticity(): void {
    const prog = this.grid(this.programs.vorticity.use());
    prog.tex('uVelocity', this.velocity.read.texture, 0);
    this.vorticity.bind();
    drawFullscreen(this.gl);
  }

  // ---- dye ----------------------------------------------------------------

  injectDye(sources: readonly DyeSource[]): void {
    const n = Math.min(sources.length, S.MAX_STIRRERS + 1);
    if (n === 0) return;
    for (let i = 0; i < n; i++) {
      const s = sources[i];
      this.sourceData.set([s.x, s.y, s.radius, s.amount], i * 4);
      this.sourceColors.set(s.color, i * 3);
    }
    const prog = this.programs.inject.use();
    prog
      .tex('uSource', this.dye.read.texture, 0)
      .vec2('uFieldToDomain', this.width / this.dyeWidth, 1 / this.dyeHeight)
      .vec4v('uSources', this.sourceData)
      .vec3v('uSourceColors', this.sourceColors)
      .int('uSourceCount', n);
    this.dye.write.bind();
    drawFullscreen(this.gl);
    this.dye.swap();
  }

  advectDye(dt: number, scheme: AdvectionScheme, decay: number): void {
    this.advectField(this.dye, this.dyeFwd, this.dyeBack, dt, scheme, decay);
  }

  /** Advect any cell-centred field (used for dye, and directly by tests). */
  advectField(field: PingPong, fwd: Target, back: Target, dt: number, scheme: AdvectionScheme, decay = 1): void {
    const gl = this.gl;
    const adv = this.grid(this.programs.advectField.use());
    gl.uniform2i(adv.loc('uFieldSize'), field.width, field.height);
    adv
      .tex('uVelocity', this.velocity.read.texture, 0)
      .vec2('uFieldToCell', this.nx / field.width, this.ny / field.height);
    if (scheme === 'semi-lagrangian') {
      adv.tex('uSource', field.read.texture, 1).float('uDt', dt).float('uDecay', decay);
      field.write.bind();
      drawFullscreen(gl);
      field.swap();
      return;
    }
    adv.tex('uSource', field.read.texture, 1).float('uDt', dt).float('uDecay', 1);
    fwd.bind();
    drawFullscreen(gl);
    adv.tex('uSource', fwd.texture, 1).float('uDt', -dt);
    back.bind();
    drawFullscreen(gl);
    const mc = this.grid(this.programs.maccormackField.use());
    gl.uniform2i(mc.loc('uFieldSize'), field.width, field.height);
    mc.tex('uVelocity', this.velocity.read.texture, 0)
      .tex('uSource', field.read.texture, 1)
      .tex('uForward', fwd.texture, 2)
      .tex('uBackward', back.texture, 3)
      .vec2('uFieldToCell', this.nx / field.width, this.ny / field.height)
      .float('uDt', dt)
      .float('uDecay', decay);
    field.write.bind();
    drawFullscreen(gl);
    field.swap();
  }

  // ---- full step ----------------------------------------------------------

  step(f: ForceInputs, opts: { scheme: AdvectionScheme; pressureIterations: number }): void {
    this.applyForces(f);
    this.advectVelocity(f.dt, opts.scheme);
    this.project(opts.pressureIterations);
    this.computeVorticity();
  }

  dispose(): void {
    for (const t of [this.velocity, this.pressure, this.dye]) t.dispose();
    for (const t of [this.velFwd, this.velBack, this.divergence, this.vorticity, this.confinementForce, this.dyeFwd, this.dyeBack]) t.dispose();
    for (const p of Object.values(this.programs)) p.dispose();
  }
}
