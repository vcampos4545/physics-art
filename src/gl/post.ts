// Shared image-space finish for every piece: a bloom chain fed by a glow
// buffer, then exposure, a hue-preserving tone curve, saturation, vignette,
// grain and dither, written to the canvas.
//
// A piece renders its picture into `target`, a two-attachment framebuffer:
// location 0 is the linear colour, location 1 the share of it that glows.

import { type GLCaps, FULLSCREEN_VS, GLSL_PRECISION as PRECISION, Program, Target, drawFullscreen, formats, makeTexture } from './gl';

const BLOOM_LEVELS = 6;

export interface PostSettings {
  exposure: number;
  bloomIntensity: number;
  /** 0..1: how much the wider bloom levels contribute. */
  bloomRadius: number;
  saturation: number;
  vignette: number;
  grain: number;
}

/** 13-tap downsample (Jimenez 2014) for the bloom chain. */
export const BLOOM_DOWN = PRECISION + /* glsl */ `
uniform sampler2D uSource;
uniform vec2 uTexel;  // 1 / source size
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 t = uTexel;
  vec3 a = texture(uSource, vUv + t * vec2(-2.0, 2.0)).rgb;
  vec3 b = texture(uSource, vUv + t * vec2(0.0, 2.0)).rgb;
  vec3 c = texture(uSource, vUv + t * vec2(2.0, 2.0)).rgb;
  vec3 d = texture(uSource, vUv + t * vec2(-2.0, 0.0)).rgb;
  vec3 e = texture(uSource, vUv).rgb;
  vec3 f = texture(uSource, vUv + t * vec2(2.0, 0.0)).rgb;
  vec3 g = texture(uSource, vUv + t * vec2(-2.0, -2.0)).rgb;
  vec3 h = texture(uSource, vUv + t * vec2(0.0, -2.0)).rgb;
  vec3 i = texture(uSource, vUv + t * vec2(2.0, -2.0)).rgb;
  vec3 j = texture(uSource, vUv + t * vec2(-1.0, 1.0)).rgb;
  vec3 k = texture(uSource, vUv + t * vec2(1.0, 1.0)).rgb;
  vec3 l = texture(uSource, vUv + t * vec2(-1.0, -1.0)).rgb;
  vec3 m = texture(uSource, vUv + t * vec2(1.0, -1.0)).rgb;
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  outColor = vec4(col, 1.0);
}`;

/** 3x3 tent upsample, blended additively onto the next level up. */
export const BLOOM_UP = PRECISION + /* glsl */ `
uniform sampler2D uSource;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 t = uTexel;
  vec3 s = texture(uSource, vUv).rgb * 4.0;
  s += (texture(uSource, vUv + vec2(t.x, 0.0)).rgb + texture(uSource, vUv - vec2(t.x, 0.0)).rgb
      + texture(uSource, vUv + vec2(0.0, t.y)).rgb + texture(uSource, vUv - vec2(0.0, t.y)).rgb) * 2.0;
  s += texture(uSource, vUv + t).rgb + texture(uSource, vUv - t).rgb
     + texture(uSource, vUv + vec2(t.x, -t.y)).rgb + texture(uSource, vUv + vec2(-t.x, t.y)).rgb;
  outColor = vec4(s / 16.0, 1.0);
}`;

/** Exposure, bloom, gentle tone curve, saturation, vignette, grain and dither. */
export const FINAL = PRECISION + /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uBloom;
uniform vec2 uViewport;
uniform float uExposure;
uniform float uBloomIntensity;
uniform float uSaturation;
uniform float uVignette;
uniform float uGrain;
uniform float uTime;
in vec2 vUv;
out vec4 outColor;

float hash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec3 c = texture(uColor, vUv).rgb + texture(uBloom, vUv).rgb * uBloomIntensity;
  c *= uExposure;
  // Hue-preserving shoulder: compress the peak channel, keep ratios, then let
  // the very brightest values bleed gently towards white.
  float peak = max(max(c.r, c.g), c.b);
  float mapped = 1.0 - exp(-peak);
  vec3 col = peak > 1e-6 ? c * (mapped / peak) : c;
  col = mix(col, vec3(mapped), smoothstep(0.6, 1.0, mapped) * 0.35);
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(lum), col, uSaturation), 0.0);
  vec2 p = (vUv - 0.5) * vec2(uViewport.x / uViewport.y, 1.0);
  col *= 1.0 - uVignette * smoothstep(0.35, 1.25, length(p));
  vec3 srgb = toSrgb(clamp(col, 0.0, 1.0));
  float n = hash(vec3(gl_FragCoord.xy, fract(uTime) * 997.0)) - 0.5;
  srgb += n * (uGrain + 1.5 / 255.0);
  outColor = vec4(srgb, 1.0);
}`;

export class PostChain {
  width = 0;
  height = 0;
  /** Render the picture here: attachment 0 colour, attachment 1 glow. */
  target!: Target;
  private textures: WebGLTexture[] = [];
  private bloom: Target[] = [];
  private readonly down: Program;
  private readonly up: Program;
  private readonly final: Program;

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.down = new Program(gl, FULLSCREEN_VS, BLOOM_DOWN, 'bloom-down');
    this.up = new Program(gl, FULLSCREEN_VS, BLOOM_UP, 'bloom-up');
    this.final = new Program(gl, FULLSCREEN_VS, FINAL, 'final');
  }

  get colorTexture(): WebGLTexture {
    return this.textures[0];
  }

  get glowTexture(): WebGLTexture {
    return this.textures[1];
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.disposeTargets();
    const gl = this.gl;
    const f = formats(gl, this.caps);
    this.width = width;
    this.height = height;
    this.textures = [makeTexture(gl, width, height, f.rgba16), makeTexture(gl, width, height, f.rgba16)];
    this.target = new Target(gl, width, height, f.rgba16, this.textures);
    this.bloom = [];
    let w = width, h = height;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      this.bloom.push(new Target(gl, w, h, f.rgba16));
      if (w <= 4 || h <= 4) break;
    }
  }

  /** Bloom the glow attachment and write the finished image to the canvas. */
  present(post: PostSettings, time: number): void {
    const gl = this.gl;
    // ---- bloom ----
    const down = this.down.use();
    let src = this.textures[1];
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
    gl.blendColor(0, 0, 0, 0.35 + 0.65 * post.bloomRadius);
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
      .tex('uColor', this.textures[0], 0)
      .tex('uBloom', this.bloom[0].texture, 1)
      .vec2('uViewport', this.width, this.height)
      .float('uExposure', post.exposure)
      .float('uBloomIntensity', post.bloomIntensity)
      .float('uSaturation', post.saturation)
      .float('uVignette', post.vignette)
      .float('uGrain', post.grain)
      .float('uTime', time);
    drawFullscreen(gl);
  }

  private disposeTargets(): void {
    if (!this.target) return;
    this.gl.deleteFramebuffer(this.target.fbo);
    for (const t of this.textures) this.gl.deleteTexture(t);
    for (const b of this.bloom) b.dispose();
  }

  dispose(): void {
    this.disposeTargets();
    for (const p of [this.down, this.up, this.final]) p.dispose();
  }
}
