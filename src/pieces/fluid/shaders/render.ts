import { PRECISION, SAMPLING } from './common';

/**
 * Composite the three layers over the background in a configurable order.
 * Each layer yields a premultiplied colour P and coverage A, then blends:
 *   0 normal     base * (1 - A*o) + P*o
 *   1 add        base + P*o
 *   2 screen     base + P*o * (1 - base)
 *   3 multiply   base * mix(1, P/A, A*o)
 *   4 soft-light mix(base, softLight(base, P/A), A*o)
 * A second output collects each layer's glow share for the bloom pass.
 */
export const COMPOSITE = PRECISION + SAMPLING + /* glsl */ `
uniform sampler2D uDye;
uniform sampler2D uTrail;
uniform sampler2D uVorticity;
uniform ivec2 uGrid;
uniform vec2 uViewport;
// per layer (0 dye, 1 particles, 2 vorticity): opacity (0 when off), intensity, glow, blend
uniform vec4 uLayer[3];
uniform ivec3 uOrder;
uniform vec3 uBackground;
uniform vec3 uBackgroundGlow;
uniform vec3 uPositive[3];
uniform vec3 uNegative[3];
uniform float uSensitivity;
uniform float uContrast;
uniform float uTrailContrast;
in vec2 vUv;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oGlow;

vec3 gradient3(vec3 g[3], float t) {
  return t < 0.5 ? mix(g[0], g[1], smoothstep(0.0, 0.5, t)) : mix(g[1], g[2], smoothstep(0.5, 1.0, t));
}

vec3 softLight(vec3 b, vec3 s) {
  b = clamp(b, 0.0, 1.0);
  s = clamp(s, 0.0, 1.0);
  vec3 d = mix(sqrt(b), ((16.0 * b - 12.0) * b + 4.0) * b, step(b, vec3(0.25)));
  return mix(b - (1.0 - 2.0 * s) * b * (1.0 - b), b + (2.0 * s - 1.0) * (d - b), step(0.5, s));
}

// premultiplied colour (rgb) and coverage (a) of a layer
vec4 layerSample(int id, float intensity) {
  if (id == 0) {
    vec3 d = max(texture(uDye, vUv).rgb, 0.0);
    vec3 P = 1.0 - exp(-d * intensity);
    return vec4(P, max(max(P.r, P.g), P.b));
  }
  if (id == 1) {
    vec4 t = max(texture(uTrail, vUv), 0.0);
    if (t.a < 1e-6) return vec4(0.0);
    // The contrast exponent sinks faint, old strands into the background so
    // the freshest filaments read clearly against the dark.
    float A = pow(1.0 - exp(-t.a * intensity), uTrailContrast);
    return vec4(t.rgb / t.a * A, A);
  }
  float w = bspline(uVorticity, vUv * vec2(uGrid), uGrid).r * uSensitivity;
  float m = 1.0 - exp(-abs(w));
  float shaped = pow(m, uContrast);
  vec3 c = w >= 0.0 ? gradient3(uPositive, shaped) : gradient3(uNegative, shaped);
  return vec4(c * shaped * intensity, shaped);
}

vec3 blendLayer(vec3 base, vec4 L, float o, int mode) {
  vec3 C = L.a > 1e-6 ? L.rgb / L.a : vec3(0.0);
  if (mode == 0) return base * (1.0 - L.a * o) + L.rgb * o;
  if (mode == 1) return base + L.rgb * o;
  if (mode == 2) return base + L.rgb * o * (1.0 - clamp(base, 0.0, 1.0));
  if (mode == 3) return base * mix(vec3(1.0), C, L.a * o);
  return mix(base, softLight(base, C), L.a * o);
}

void main() {
  vec2 p = (vUv - vec2(0.42, 0.55)) * vec2(uViewport.x / uViewport.y, 1.0);
  vec3 base = mix(uBackgroundGlow, uBackground, smoothstep(0.0, 0.95, length(p)));
  vec3 glow = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    int id = uOrder[k];
    vec4 cfg = uLayer[id];
    if (cfg.x <= 0.0) continue;
    vec4 L = layerSample(id, cfg.y);
    base = blendLayer(base, L, cfg.x, int(cfg.w));
    glow += L.rgb * cfg.x * cfg.z;
  }
  oColor = vec4(base, 1.0);
  oGlow = vec4(glow, 1.0);
}`;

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
