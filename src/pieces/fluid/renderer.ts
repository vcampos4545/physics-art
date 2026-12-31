import { type GLCaps, FULLSCREEN_VS, PingPong, Program, Target, drawFullscreen, formats, makeTexture } from '../../gl/gl';
import { hexToLinear } from '../../lib/color';
import type { ParticleSystem } from './particles';
import { TRAIL_FADE } from './shaders/particles';
import { BLOOM_DOWN, BLOOM_UP, COMPOSITE, FINAL } from './shaders/render';
import { BLEND_MODES, type FluidSettings, LAYER_IDS, type LayerId } from './settings';
import type { FluidSolver } from './solver';

const BLOOM_LEVELS = 6;

/**
 * Image-space half of the piece: the persistent particle trail canvas, the
 * layer compositor, the bloom chain and the final tone/grain pass.
 */
export class Renderer {
  width = 0;
  height = 0;
  private trail!: PingPong;
  private compose!: Target;
  private composeTextures: WebGLTexture[] = [];
  private bloom: Target[] = [];
  private readonly fade: Program;
  private readonly composite: Program;
  private readonly down: Program;
  private readonly up: Program;
  private readonly final: Program;
  private readonly layerData = new Float32Array(12);
  private readonly order = new Int32Array(3);
  private readonly positive = new Float32Array(9);
  private readonly negative = new Float32Array(9);

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.fade = new Program(gl, FULLSCREEN_VS, TRAIL_FADE, 'trail-fade');
    this.composite = new Program(gl, FULLSCREEN_VS, COMPOSITE, 'composite');
    this.down = new Program(gl, FULLSCREEN_VS, BLOOM_DOWN, 'bloom-down');
    this.up = new Program(gl, FULLSCREEN_VS, BLOOM_UP, 'bloom-up');
    this.final = new Program(gl, FULLSCREEN_VS, FINAL, 'final');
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
    this.composeTextures = [makeTexture(gl, width, height, f.rgba16), makeTexture(gl, width, height, f.rgba16)];
    this.compose = new Target(gl, width, height, f.rgba16, this.composeTextures);
    this.bloom = [];
    let w = width, h = height;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      this.bloom.push(new Target(gl, w, h, f.rgba16));
      if (w <= 4 || h <= 4) break;
    }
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
      .float('uTrailContrast', s.particles.contrast);
    gl.uniform3iv(comp.loc('uOrder'), this.order);
    this.compose.bind();
    drawFullscreen(gl);

    // ---- bloom ----
    const down = this.down.use();
    let src = this.composeTextures[1];
    let sw = this.width, sh = this.height;
    for (const level of this.bloom) {
      down.tex('uSource', src, 0).vec2('uTexel', 1 / sw, 1 / sh);
      level.bind();
      drawFullscreen(gl);
      src = level.texture;
      sw = level.width;
      sh = level.height;
    }
    const up = this.up.use();
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE);
    gl.blendColor(0, 0, 0, 0.35 + 0.65 * s.post.bloomRadius);
    for (let i = this.bloom.length - 1; i > 0; i--) {
      const from = this.bloom[i];
      up.tex('uSource', from.texture, 0).vec2('uTexel', 1 / from.width, 1 / from.height);
      this.bloom[i - 1].bind();
      drawFullscreen(gl);
    }
    gl.disable(gl.BLEND);

    // ---- final ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    const fin = this.final.use();
    fin
      .tex('uColor', this.composeTextures[0], 0)
      .tex('uBloom', this.bloom[0].texture, 1)
      .vec2('uViewport', this.width, this.height)
      .float('uExposure', s.post.exposure)
      .float('uBloomIntensity', s.post.bloomIntensity)
      .float('uSaturation', s.post.saturation)
      .float('uVignette', s.post.vignette)
      .float('uGrain', s.post.grain)
      .float('uTime', time);
    drawFullscreen(gl);
  }

  private disposeTargets(): void {
    if (!this.trail) return;
    this.trail.dispose();
    this.gl.deleteFramebuffer(this.compose.fbo);
    for (const t of this.composeTextures) this.gl.deleteTexture(t);
    for (const b of this.bloom) b.dispose();
  }

  dispose(): void {
    this.disposeTargets();
    for (const p of [this.fade, this.composite, this.down, this.up, this.final]) p.dispose();
  }
}
