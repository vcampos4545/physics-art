import { type GLCaps, FULLSCREEN_VS, Program, Target, drawFullscreen, formats, makeTexture } from '../../gl/gl';
import { PostChain } from '../../gl/post';
import { hexToLinear } from '../../lib/color';
import type { CameraFrame } from './camera';
import type { GalaxySim } from './nbody';
import { PALETTES } from './palettes';
import { COLOR_MODES, type GalaxySettings } from './settings';
import * as R from './shaders/render';

const FIELD_STARS = 5000;

export interface RenderInput {
  sim: GalaxySim;
  settings: GalaxySettings;
  camera: CameraFrame;
  /** Device pixels per CSS pixel. */
  pixelScale: number;
  /** Seconds since the last frame (for the trail fade). */
  frameDt: number;
  /** Wall time, for the grain. */
  time: number;
  /** Fade in and out around a reseed (0..1). */
  fade: number;
}

/**
 * Draws the stars as additive sprites into HDR buffers, soft light and dust
 * at half resolution, then composites, blooms and tone-maps to the screen.
 */
export class Renderer {
  width = 0;
  height = 0;
  private stars!: Target;          // MRT: star light, trail
  private starTextures: WebGLTexture[] = [];
  private trailOnly!: Target;
  private glow!: Target;
  private readonly post: PostChain;
  private readonly starProg: Program;
  private readonly glowProg: Program;
  private readonly fieldProg: Program;
  private readonly solid: Program;
  private readonly composite: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readonly maxPoint: number;
  private trailsLive = false;
  private readonly galaxyColors = new Float32Array(12);

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.starProg = new Program(gl, R.STAR_VS, R.STAR_FS, 'galaxy-stars');
    this.glowProg = new Program(gl, R.GLOW_VS, R.GLOW_FS, 'galaxy-glow');
    this.fieldProg = new Program(gl, R.FIELD_VS, R.FIELD_FS, 'galaxy-field');
    this.solid = new Program(gl, FULLSCREEN_VS, R.SOLID_FS, 'galaxy-solid');
    this.composite = new Program(gl, FULLSCREEN_VS, R.COMPOSITE, 'galaxy-composite');
    this.post = new PostChain(gl, caps);
    this.vao = gl.createVertexArray()!;
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array;
    this.maxPoint = Math.min(256, range?.[1] ?? 64);
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.disposeTargets();
    const gl = this.gl;
    const f = formats(gl, this.caps);
    this.width = width;
    this.height = height;
    this.starTextures = [makeTexture(gl, width, height, f.rgba16), makeTexture(gl, width, height, f.rgba16)];
    this.stars = new Target(gl, width, height, f.rgba16, this.starTextures);
    this.trailOnly = new Target(gl, width, height, f.rgba16, [this.starTextures[1]]);
    this.glow = new Target(gl, Math.max(1, width >> 1), Math.max(1, height >> 1), f.rgba16);
    this.post.resize(width, height);
    this.clearTrails();
  }

  clearTrails(): void {
    if (!this.stars) return;
    this.trailOnly.clear();
    this.trailsLive = false;
  }

  private bindStarUniforms(prog: Program, inp: RenderInput, focal: number): void {
    const { sim, settings: s, camera } = inp;
    const pal = PALETTES[s.post.palette];
    pal.galaxies.forEach((c, i) => this.galaxyColors.set(hexToLinear(c), i * 3));
    const gl = this.gl;
    prog
      .tex('uPos', sim.positions, 0)
      .tex('uVel', sim.velocities, 1)
      .tex('uAttr', sim.attr, 2)
      .int('uWidth', sim.width)
      .float('uFocal', focal)
      .float('uRefDepth', s.camera.distance)
      .float('uMaxPoint', this.maxPoint)
      .int('uColorMode', COLOR_MODES.indexOf(s.stars.colorMode))
      .vec3('uCore', hexToLinear(pal.core))
      .vec3('uDisk', hexToLinear(pal.disk))
      .vec3('uYoung', hexToLinear(pal.young))
      .vec3('uHot', hexToLinear(pal.hot))
      .vec3v('uGalaxy', this.galaxyColors)
      .float('uStarburst', s.stars.starburst)
      .float('uSpeedRef', 0.9)
      .vec3('uForward', camera.forward);
    gl.uniformMatrix4fv(prog.loc('uViewProj'), false, camera.viewProj);
  }

  render(inp: RenderInput): void {
    const gl = this.gl;
    const { sim, settings: s, camera } = inp;
    const pal = PALETTES[s.post.palette];
    gl.bindVertexArray(this.vao);
    // Total light stays about the same whatever the star count.
    const countScale = (65536 / sim.count) ** 0.75;

    // ---- stars and trails ----
    const trails = s.stars.trails > 0;
    if (!trails && this.trailsLive) this.clearTrails();
    this.stars.bind();
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    if (trails) {
      this.trailOnly.bind();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ZERO, gl.CONSTANT_ALPHA);
      gl.blendColor(0, 0, 0, Math.exp(-inp.frameDt / Math.max(s.stars.trailLength, 0.05)));
      this.solid.use();
      drawFullscreen(gl);
      this.trailsLive = true;
      this.stars.bind();
    }
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);

    if (s.glow.fieldStars > 0) {
      const fp = this.fieldProg.use();
      gl.uniformMatrix4fv(fp.loc('uViewProj'), false, camera.viewProj);
      fp.float('uBrightness', s.glow.fieldStars * 0.6)
        .float('uSize', 1.6 * inp.pixelScale)
        .vec3('uTintA', hexToLinear(pal.disk))
        .vec3('uTintB', hexToLinear(pal.young));
      gl.drawArrays(gl.POINTS, 0, FIELD_STARS);
    }

    const sp = this.starProg.use();
    this.bindStarUniforms(sp, inp, camera.focal);
    sp.float('uSize', s.stars.size * inp.pixelScale)
      .float('uBrightness', s.stars.brightness * countScale * 0.5)
      .float('uTrailDeposit', trails ? s.stars.trails * (1 - Math.exp(-inp.frameDt / Math.max(s.stars.trailLength, 0.05))) : 0);
    gl.drawArrays(gl.POINTS, 0, sim.count);

    // ---- soft light, gas glow and dust (half resolution) ----
    this.glow.clear();
    if (s.glow.diffuse > 0 || s.glow.emission > 0 || s.glow.dust > 0) {
      const gp = this.glowProg.use();
      const stride = Math.max(1, Math.round(sim.count / 32768));
      this.bindStarUniforms(gp, inp, camera.focal * 0.5);
      gp.int('uStride', stride)
        .float('uDiffuse', s.glow.diffuse * stride * countScale * 0.004)
        .float('uDiffuseRadius', 0.22)
        .float('uGasRadius', 0.16)
        .float('uEmission', s.glow.emission * countScale * 0.08)
        .vec3('uEmissionColor', hexToLinear(pal.emission))
        .float('uDust', s.glow.dust * countScale * 0.04);
      gl.drawArrays(gl.POINTS, 0, sim.count);
    }
    gl.disable(gl.BLEND);

    // ---- composite ----
    const comp = this.composite.use();
    comp
      .tex('uStars', this.starTextures[0], 0)
      .tex('uTrail', this.starTextures[1], 1)
      .tex('uGlow', this.glow.texture, 2)
      .vec2('uViewport', this.width, this.height)
      .vec3('uBackground', hexToLinear(pal.background))
      .vec3('uBackgroundGlow', hexToLinear(pal.backgroundGlow))
      .vec3('uDustTint', hexToLinear(pal.dust))
      .float('uTrailIntensity', trails ? 1 : 0);
    this.post.target.bind();
    drawFullscreen(gl);
    this.post.present({ ...s.post, exposure: s.post.exposure * inp.fade }, inp.time);
    gl.bindVertexArray(null);
  }

  private disposeTargets(): void {
    if (!this.stars) return;
    const gl = this.gl;
    gl.deleteFramebuffer(this.stars.fbo);
    gl.deleteFramebuffer(this.trailOnly.fbo);
    for (const t of this.starTextures) gl.deleteTexture(t);
    this.glow.dispose();
  }

  dispose(): void {
    this.disposeTargets();
    for (const p of [this.starProg, this.glowProg, this.fieldProg, this.solid, this.composite]) p.dispose();
    this.post.dispose();
    this.gl.deleteVertexArray(this.vao);
  }
}
