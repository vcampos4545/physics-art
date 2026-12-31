import { type GLCaps, FULLSCREEN_VS, PingPong, Program, drawFullscreen, formats } from '../../gl/gl';
import { PostChain } from '../../gl/post';
import { hexToLinear } from '../../lib/color';
import type { ParticleSystem } from './particles';
import { TRAIL_FADE } from './shaders/particles';
import { COMPOSITE } from './shaders/render';
import { BLEND_MODES, type FluidSettings, LAYER_IDS, type LayerId } from './settings';
import type { FluidSolver } from './solver';

/**
 * Image-space half of the piece: the persistent particle trail canvas, the
 * layer compositor, the bloom chain and the final tone/grain pass.
 */
export class Renderer {
  width = 0;
  height = 0;
  private trail!: PingPong;
  private readonly post: PostChain;
  private readonly fade: Program;
  private readonly composite: Program;
  private readonly layerData = new Float32Array(12);
  private readonly order = new Int32Array(3);
  private readonly positive = new Float32Array(9);
  private readonly negative = new Float32Array(9);
  private readonly hot = new Float32Array(9);

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.fade = new Program(gl, FULLSCREEN_VS, TRAIL_FADE, 'trail-fade');
    this.composite = new Program(gl, FULLSCREEN_VS, COMPOSITE, 'composite');
    this.post = new PostChain(gl, caps);
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.disposeTargets();
    const gl = this.gl;
    const f = formats(gl, this.caps);
    this.width = width;
    this.height = height;
    this.trail = new PingPong(gl, width, height, f.accum);
    this.trail.clear();
    this.post.resize(width, height);
  }

  clearTrails(): void {
    this.trail?.clear();
  }

  /** Fade the trail canvas, then paint this frame's particle segments into it. */
  paintTrails(solver: FluidSolver, particles: ParticleSystem, s: FluidSettings, dt: number, pixelScale: number): void {
    const gl = this.gl;
    const p = s.particles;
    const fade = this.fade.use();
    gl.uniform2i(fade.loc('uGrid'), solver.nx, solver.ny);
    fade
      .float('uH', solver.h)
      .tex('uVelocity', solver.velocity.read.texture, 0)
      .tex('uTrail', this.trail.read.texture, 1)
      .vec2('uViewport', this.width, this.height)
      .float('uFade', Math.exp(-dt / Math.max(p.trailLength, 1e-3)))
      .float('uFloor', 2e-5 * dt * 60)
      .float('uDrift', p.trailDrift)
      .float('uDt', dt);
    this.trail.write.bind();
    drawFullscreen(gl);
    particles.render(solver, this.width, this.height, {
      halfWidth: p.width * pixelScale,
      softness: p.softness,
      roundCaps: p.roundCaps,
      opacity: p.deposit,
    });
    this.trail.swap();
  }

  render(solver: FluidSolver, s: FluidSettings, time: number): void {
    const gl = this.gl;
    // ---- composite ----
    const layers: Record<LayerId, FluidSettings['dye' | 'particles' | 'vorticity']> = {
      dye: s.dye,
      particles: s.particles,
      vorticity: s.vorticity,
    };
    LAYER_IDS.forEach((id, i) => {
      const l = layers[id];
      this.layerData.set([l.enabled ? l.opacity : 0, l.intensity, l.glow, BLEND_MODES.indexOf(l.blend)], i * 4);
    });
    s.layerOrder.split(', ').forEach((id, k) => (this.order[k] = LAYER_IDS.indexOf(id as LayerId)));
    s.vorticity.positive.forEach((c, i) => this.positive.set(hexToLinear(c), i * 3));
    s.vorticity.negative.forEach((c, i) => this.negative.set(hexToLinear(c), i * 3));
    s.plume.hot.forEach((c, i) => this.hot.set(hexToLinear(c), i * 3));
    const heat = s.plume.enabled ? solver.heat : null;

    const comp = this.composite.use();
    gl.uniform2i(comp.loc('uGrid'), solver.nx, solver.ny);
    comp
      .tex('uDye', solver.dye.read.texture, 0)
      .tex('uTrail', this.trail.read.texture, 1)
      .tex('uVorticity', solver.vorticity.texture, 2)
      .vec2('uViewport', this.width, this.height)
      .vec4v('uLayer', this.layerData)
      .vec3('uBackground', hexToLinear(s.post.background))
      .vec3('uBackgroundGlow', hexToLinear(s.post.backgroundGlow))
      .vec3v('uPositive', this.positive)
      .vec3v('uNegative', this.negative)
      .float('uSensitivity', s.vorticity.sensitivity)
      .float('uContrast', s.vorticity.contrast)
      .float('uTrailContrast', s.particles.contrast)
      .tex('uHeat', (heat?.read ?? solver.dye.read).texture, 3)
      .float('uHeatTint', heat ? s.plume.tint : 0)
      .vec3v('uHot', this.hot);
    gl.uniform3iv(comp.loc('uOrder'), this.order);
    this.post.target.bind();
    drawFullscreen(gl);
    this.post.present(s.post, time);
  }

  private disposeTargets(): void {
    if (!this.trail) return;
    this.trail.dispose();
  }

  dispose(): void {
    this.disposeTargets();
    this.post.dispose();
    for (const p of [this.fade, this.composite]) p.dispose();
  }
}
