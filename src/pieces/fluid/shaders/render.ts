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
 * With the plume on, the dye is coloured by temperature: hot fluid takes the
 * warm-to-hot gradient and glows, cooling fluid fades back to the smoke's own
 * colour.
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
uniform sampler2D uHeat;
uniform float uHeatTint;   // 0 when the plume is off
uniform vec3 uHot[3];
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
    if (uHeatTint > 0.0) {
      vec3 h = max(texture(uHeat, vUv).rgb, 0.0);
      float t = 1.0 - exp(-h.r);
      // The tag picks each filament's hue along the gradient. As a filament
      // cools its hue slides back to the first stop, then into the smoke, so
      // hot colours fade through it (orange, then green, then blue) rather
      // than mixing with the smoke into a muddy middle.
      float tag = smoothstep(0.25, 0.75, clamp(h.b / max(h.r, 1e-4), 0.0, 1.0));
      vec3 hue = mix(uHot[0], gradient3(uHot, tag), smoothstep(0.15, 0.6, t));
      vec3 hot = hue * (1.0 - exp(-0.9 * h.r * intensity));
      P = mix(P, hot, uHeatTint * smoothstep(0.06, 0.35, t));
    }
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
