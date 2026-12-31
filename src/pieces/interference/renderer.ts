import { type GLCaps, FULLSCREEN_VS, Program, drawFullscreen, formats, makeTexture } from '../../gl/gl';
import { PostChain } from '../../gl/post';
import { hexToLinear, packPalette } from '../../lib/color';
import type { Band } from './arrays';
import type { EmitterBuffer, FieldTargets } from './gpu';
import { setBands, setFloats } from './gpu';
import { PALETTES } from './palettes';
import type { InterferenceSettings } from './settings';
import { COMPOSITE_FS, EMITTER_FS, EMITTER_VS } from './shaders';

export interface RenderInput {
  field: FieldTargets;
  /** The wave medium, or null in open space. */
  medium: WebGLTexture | null;
  settings: InterferenceSettings;
  bands: readonly Band[];
  /** Each band's source phase now (the reference for colour by phase). */
  phases: readonly number[];
  emitterCount: number;
  aspect: number;
  /** Device pixels per CSS pixel. */
  pixelScale: number;
  /** Seconds since the last drawn frame (for the fade). */
  frameDt: number;
  time: number;
  /** Brightness envelope around a restart (0..1). */
  fade: number;
  /** Start the persistence buffer over. */
  clear: boolean;
}

/**
 * Turns the complex fields into light: the composite writes colour and glow
 * into the post chain's buffer, blending over the previous frame for a slow
 * fade; the emitters go on top; the shared post chain blooms and tone-maps.
 */
export class Renderer {
  width = 0;
  height = 0;
  private readonly post: PostChain;
  private readonly composite: Program;
  private readonly sprites: Program;
  private readonly vao: WebGLVertexArrayObject;
  /** 1×1 medium for open space: c² = 1 everywhere. */
  private readonly openMedium: WebGLTexture;

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
    emitters: EmitterBuffer,
  ) {
    this.composite = new Program(gl, FULLSCREEN_VS, COMPOSITE_FS, 'interference-composite');
    this.sprites = new Program(gl, EMITTER_VS, EMITTER_FS, 'interference-emitters');
    emitters.attach(this.sprites);
    this.post = new PostChain(gl, caps);
    this.vao = gl.createVertexArray()!;
    this.openMedium = makeTexture(gl, 1, 1, formats(gl, caps).rgba16);
    gl.bindTexture(gl.TEXTURE_2D, this.openMedium);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array([1, 0, 0, 0]));
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.post.resize(width, height);
    this.post.target.clear();
  }

  render(inp: RenderInput): void {
    const gl = this.gl;
    const s = inp.settings;
    const r = s.render;
    const pal = PALETTES[s.post.palette];
    gl.bindVertexArray(this.vao);

    // blend weight of this frame over the last: the slow fade
    const alpha = inp.clear || r.persistence <= 0 ? 1 : 1 - Math.exp(-Math.max(inp.frameDt, 1e-4) / r.persistence);
    this.post.target.bind();
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    gl.blendColor(0, 0, 0, alpha);

    const c = this.composite.use();
    c.tex('uFieldA', inp.field.textures[0], 0)
      .tex('uFieldB', inp.field.textures[1], 1)
      .tex('uMedium', inp.medium ?? this.openMedium, 2)
      .int('uBands', inp.bands.length)
      .float('uAspect', inp.aspect)
      .vec3v('uBandColor', packPalette(pal.bands, 3))
      .vec3v('uPhaseColor', packPalette(pal.phase, 3))
      .vec3('uBackground', hexToLinear(pal.background))
      .vec3('uBackgroundGlow', hexToLinear(pal.backgroundGlow))
      .vec3('uWallColor', hexToLinear(pal.wall))
      .float('uEnvelope', r.envelope)
      .float('uRipples', r.ripples)
      .float('uSharpness', r.sharpness)
      .float('uContours', r.contours)
      .float('uLines', r.contourDensity)
      .float('uIsolines', r.isolines)
      .float('uPhaseMix', r.phaseColor)
      .float('uRange', r.range)
      .float('uGain', r.gain)
      .float('uWalls', inp.medium ? r.walls : 0)
      .float('uFade', inp.fade)
      .float('uPixel', inp.pixelScale);
    setFloats(c, 'uPhaseRef', inp.phases);
    drawFullscreen(gl);

    // emitters: additive, scaled by the blend weight so the fade keeps them steady
    if (r.emitters > 0 && inp.emitterCount > 0) {
      gl.blendFunc(gl.ONE, gl.ONE);
      const sp = this.sprites.use();
      setBands(sp, inp.bands);
      sp.float('uAspect', inp.aspect)
        .float('uSize', 9 * inp.pixelScale)
        .vec3v('uBandColor', packPalette(pal.bands, 3))
        .vec3('uEmitterColor', hexToLinear(pal.emitter))
        .float('uBrightness', r.emitters * alpha * inp.fade);
      gl.drawArrays(gl.POINTS, 0, inp.emitterCount);
    }
    gl.disable(gl.BLEND);
    this.post.present(s.post, inp.time);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.composite.dispose();
    this.sprites.dispose();
    this.post.dispose();
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteTexture(this.openMedium);
  }
}
