import { type GLCaps, FULLSCREEN_VS, Program, Target, drawFullscreen, formats, makeTexture } from '../../gl/gl';
import { PostChain } from '../../gl/post';
import { hexToLinear } from '../../lib/color';
import { noisePermutation } from '../../lib/noise';
import { mulberry32 } from '../../lib/random';
import type { CameraPose, Vec3 } from './geodesic';
import { PALETTES } from './palettes';
import { FINISHES, type HorizonSettings } from './settings';
import { NOISE_FS, NOISE_PERIOD, NOISE_SIZE, PRESENT_FS, RESOLVE_FS, traceShader } from './shaders';

export interface HorizonFrame {
  settings: HorizonSettings;
  camera: CameraPose;
  /** Accumulated orbital time of the gas, rs/c. */
  flowTime: number;
  /** Accumulated drift of the structure through the noise. */
  evolveTime: number;
  bodyPos: Vec3;
  /** Wall time, seconds (grain). */
  time: number;
  /** Sub-pixel offset of the trace, in trace pixels. */
  jitter: [number, number];
  frame: number;
  /** Drop the temporal history (a cut, a resize). */
  resetHistory: boolean;
  /** Multiplies the exposure (fade-in). */
  fade: number;
  /** The camera is being moved by hand: lean on the history less. */
  interacting?: boolean;
}

/** Generations of the disk structure live this long, rs/c. */
export const DISK_LIFE = 60;

/** Where an escaping ray is handed to the analytic tail, rs. */
export function escapeRadius(cameraDistance: number): number {
  return Math.max(60, 2 * cameraDistance);
}

/**
 * Draws a frame: the ray trace at the internal resolution, the temporal
 * resolve at screen resolution, the finish, then the shared bloom and tone
 * curve.
 */
export class Renderer {
  width = 0;
  height = 0;
  innerWidth = 0;
  innerHeight = 0;
  readonly post: PostChain;
  /** The trace: attachment 0 colour, 1 glow. */
  trace!: Target;
  private traceTex: WebGLTexture[] = [];
  private history: Array<{ target: Target; tex: WebGLTexture[] }> = [];
  private readonly traceProgram: Program;
  private readonly resolveProgram: Program;
  private readonly presentProgram: Program;
  private readonly noiseProgram: Program;
  readonly noise: WebGLTexture;
  private readonly perm: WebGLTexture;
  private noiseSeed = -1;
  private seedOffset: Vec3 = [0, 0, 0];
  private readonly vao: WebGLVertexArrayObject;

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.post = new PostChain(gl, caps);
    this.traceProgram = new Program(gl, FULLSCREEN_VS, traceShader(), 'horizon-trace');
    this.resolveProgram = new Program(gl, FULLSCREEN_VS, RESOLVE_FS, 'horizon-resolve');
    this.presentProgram = new Program(gl, FULLSCREEN_VS, PRESENT_FS, 'horizon-present');
    this.noiseProgram = new Program(gl, FULLSCREEN_VS, NOISE_FS, 'horizon-noise');
    this.vao = gl.createVertexArray()!;
    this.perm = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.perm);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8UI, 512, 1);
    this.noise = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.noise);
    const levels = Math.log2(NOISE_SIZE) + 1;
    gl.texStorage3D(gl.TEXTURE_3D, levels, gl.RGBA8, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
    gl.bindTexture(gl.TEXTURE_3D, null);
  }

  /** Fill the noise volume for a seed (once per seed). */
  prepareNoise(seed: number): void {
    if (seed === this.noiseSeed) return;
    const gl = this.gl;
    this.noiseSeed = seed;
    gl.bindTexture(gl.TEXTURE_2D, this.perm);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, noisePermutation(seed));
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, NOISE_SIZE, NOISE_SIZE);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    const p = this.noiseProgram.use().tex('uPerm', this.perm, 0);
    for (let z = 0; z < NOISE_SIZE; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.noise, 0, z);
      p.int('uLayer', z);
      drawFullscreen(gl);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.bindTexture(gl.TEXTURE_3D, this.noise);
    gl.generateMipmap(gl.TEXTURE_3D);
    gl.bindTexture(gl.TEXTURE_3D, null);
    const rand = mulberry32(seed * 7919 + 13);
    this.seedOffset = [rand() * NOISE_PERIOD, rand() * NOISE_PERIOD, rand() * NOISE_PERIOD];
  }

  /** Screen size and the trace's share of it. */
  resize(width: number, height: number, innerWidth: number, innerHeight: number): void {
    const gl = this.gl;
    const f = formats(gl, this.caps);
    innerWidth = Math.max(16, Math.round(innerWidth));
    innerHeight = Math.max(16, Math.round(innerHeight));
    if (innerWidth !== this.innerWidth || innerHeight !== this.innerHeight) {
      this.disposeTrace();
      this.traceTex = [makeTexture(gl, innerWidth, innerHeight, f.rgba16), makeTexture(gl, innerWidth, innerHeight, f.rgba16)];
      this.trace = new Target(gl, innerWidth, innerHeight, f.rgba16, this.traceTex);
      this.innerWidth = innerWidth;
      this.innerHeight = innerHeight;
    }
    if (width !== this.width || height !== this.height) {
      this.disposeHistory();
      for (let i = 0; i < 2; i++) {
        const tex = [makeTexture(gl, width, height, f.rgba16), makeTexture(gl, width, height, f.rgba16)];
        this.history.push({ target: new Target(gl, width, height, f.rgba16, tex), tex });
      }
      this.width = width;
      this.height = height;
      this.post.resize(width, height);
    }
  }

  /** The ray trace alone, into `this.trace` (also used by the tests). */
  renderTrace(f: HorizonFrame): Target {
    const gl = this.gl;
    const s = f.settings;
    this.prepareNoise(s.seed);
    const pal = PALETTES[s.look.palette];
    const cam = f.camera;
    const disk = new Float32Array(15);
    pal.disk.forEach((c, i) => disk.set(hexToLinear(c), i * 3));
    const neb = new Float32Array(6);
    pal.nebula.forEach((c, i) => neb.set(hexToLinear(c), i * 3));
    const dist = Math.hypot(...cam.eye);
    const p = this.traceProgram.use();
    p.vec2('uViewport', this.innerWidth, this.innerHeight)
      .vec2('uJitter', f.jitter[0], f.jitter[1])
      .int('uFrame', f.frame)
      .vec3('uEye', cam.eye)
      .vec3('uRight', cam.right)
      .vec3('uUp', cam.up)
      .vec3('uForward', cam.forward)
      .float('uTanHalf', cam.tanHalf)
      .vec2('uShift', s.camera.shiftX, s.camera.shiftY)
      .float('uLensing', s.light.lensing)
      .float('uStep', s.quality.step)
      .int('uMaxSteps', s.quality.maxSteps)
      .float('uEscape', escapeRadius(dist))
      .vec3('uSeedOffset', this.seedOffset)
      .float('uInner', s.disk.inner)
      .float('uOuter', Math.max(s.disk.outer, s.disk.inner + 0.5))
      .float('uThick', s.disk.thickness)
      .float('uDensity', s.disk.density)
      .float('uBright', s.disk.brightness)
      .float('uTurb', s.disk.turbulence)
      .float('uFil', s.disk.filaments)
      .float('uDetail', s.disk.detail)
      .float('uGaps', s.disk.gaps)
      .float('uScale', s.disk.scale)
      .float('uStretch', s.disk.stretch)
      .float('uFlowTime', f.flowTime)
      .float('uLife', DISK_LIFE)
      .float('uEvolveTime', f.evolveTime)
      .float('uFalloff', s.disk.falloff)
      .float('uDoppler', s.light.doppler)
      .float('uRedshift', s.light.redshift)
      .vec3('uSky', hexToLinear(pal.sky))
      .vec3('uStarColor', hexToLinear(pal.stars))
      .float('uAmbient', s.sky.ambient)
      .float('uStars', s.sky.stars)
      .float('uStarSize', s.sky.starSize)
      .float('uNebula', s.sky.nebula)
      .float('uNebScale', s.sky.nebulaScale)
      .vec3('uBodyPos', f.bodyPos)
      .float('uBodyRadius', s.extras.bodySize)
      .float('uBody', s.extras.body)
      .vec3('uBodyColor', hexToLinear(pal.body))
      .float('uGrid', s.extras.grid)
      .float('uGridSpacing', s.extras.gridSpacing)
      .float('uGridDip', s.extras.gridDip)
      .vec3('uGridColor', hexToLinear(pal.grid));
    gl.uniform3fv(p.loc('uDisk'), disk);
    gl.uniform3fv(p.loc('uNeb'), neb);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, this.noise);
    gl.uniform1i(p.loc('uNoise'), 0);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    this.trace.bind();
    drawFullscreen(gl);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, null);
    return this.trace;
  }

  render(f: HorizonFrame): void {
    const gl = this.gl;
    const s = f.settings;
    this.renderTrace(f);

    // temporal resolve into the newer history
    const [prev, next] = this.history;
    this.resolveProgram.use()
      .tex('uCurColor', this.traceTex[0], 0)
      .tex('uCurGlow', this.traceTex[1], 1)
      .tex('uHistColor', prev.tex[0], 2)
      .tex('uHistGlow', prev.tex[1], 3)
      .vec2('uCurSize', this.innerWidth, this.innerHeight)
      .vec2('uOutSize', this.width, this.height)
      .vec2('uJitter', f.jitter[0], f.jitter[1])
      .float('uBlend', f.resetHistory ? 0 : f.interacting ? Math.min(s.quality.smoothing, 0.5) : s.quality.smoothing);
    gl.bindVertexArray(this.vao);
    next.target.bind();
    drawFullscreen(gl);
    this.history = [next, prev];

    // the finish, into the shared chain
    const pal = PALETTES[s.look.palette];
    const exposure = s.look.exposure * f.fade;
    this.presentProgram.use()
      .tex('uColor', next.tex[0], 0)
      .tex('uGlow', next.tex[1], 1)
      .int('uFinish', FINISHES.indexOf(s.look.finish))
      .float('uLines', s.look.lines)
      .float('uExposure', Math.max(exposure, 1e-3))
      .vec3('uPaper', hexToLinear(pal.paper))
      .vec3('uInk', hexToLinear(pal.ink))
      .vec2('uSize', this.width, this.height);
    this.post.target.bind();
    drawFullscreen(gl);
    const post = { ...s.look, exposure, bloomIntensity: s.look.finish === 'ink' ? 0 : s.look.bloomIntensity };
    this.post.present(post, f.time);
    gl.bindVertexArray(null);
  }

  private disposeTrace(): void {
    if (!this.trace) return;
    this.gl.deleteFramebuffer(this.trace.fbo);
    for (const t of this.traceTex) this.gl.deleteTexture(t);
  }

  private disposeHistory(): void {
    for (const h of this.history) {
      this.gl.deleteFramebuffer(h.target.fbo);
      for (const t of h.tex) this.gl.deleteTexture(t);
    }
    this.history = [];
  }

  dispose(): void {
    const gl = this.gl;
    this.disposeTrace();
    this.disposeHistory();
    for (const p of [this.traceProgram, this.resolveProgram, this.presentProgram, this.noiseProgram]) p.dispose();
    gl.deleteTexture(this.noise);
    gl.deleteTexture(this.perm);
    gl.deleteVertexArray(this.vao);
    this.post.dispose();
  }
}
