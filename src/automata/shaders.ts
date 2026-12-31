// GLSL shared by every automaton. A rule supplies three snippets:
//
//   vec4 stepCell(ivec2 c)                              next state of cell c
//   vec4 paintCell(vec4 old, ivec2 c, float rnd, int mode)  brush / sowing
//   vec4 shadeCell(ivec2 c)                             linear colour (rgb) and glow share (a)
//
// and reads the current generation through cell(c), which wraps around the
// edges: every grid is a torus. States live in RGBA32F textures, one texel per
// cell, read with texelFetch.

import { GLSL_PRECISION } from '../gl/gl';

/** Paint modes passed to paintCell. */
export const PAINT_DRAW = 0;
export const PAINT_ERASE = 1;
/** Sow a random patch (used to renew a stalled pattern). */
export const PAINT_SOW = 2;

const PRELUDE = GLSL_PRECISION + /* glsl */ `
uniform sampler2D uState;
uniform ivec2 uGrid;
uniform int uGen;     // generations since the last seed
uniform uint uSalt;   // fresh random salt for each pass

ivec2 wrapCell(ivec2 c) {
  // Integer modulo of negative numbers is undefined in GLSL ES, so shift
  // into positive range first.
  c += uGrid * 64;
  return c - (c / uGrid) * uGrid;
}

vec4 cell(ivec2 c) {
  return texelFetch(uState, wrapCell(c), 0);
}

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

/** Uniform random number in [0, 1) for a cell, a pass and a stream. */
float rand(ivec2 c, uint stream) {
  return float(pcg(uint(c.x) ^ pcg(uint(c.y) ^ pcg(uSalt ^ (stream * 0x9e3779b9u))))) / 4294967296.0;
}

/** Three-stop gradient, t in [0, 1]. */
vec3 ramp3(vec3 a, vec3 b, vec3 c, float t) {
  t = clamp(t, 0.0, 1.0);
  return t < 0.5 ? mix(a, b, smoothstep(0.0, 0.5, t)) : mix(b, c, smoothstep(0.5, 1.0, t));
}
`;

export function stepSource(rule: string): string {
  return PRELUDE + rule + /* glsl */ `
out vec4 outState;
void main() {
  outState = stepCell(ivec2(gl_FragCoord.xy));
}`;
}

export function paintSource(rule: string): string {
  return PRELUDE + /* glsl */ `
uniform vec2 uCenter;   // brush centre, in cells
uniform float uRadius;  // in cells
uniform int uMode;
` + rule + /* glsl */ `
#ifndef BRUSH_SPACE
// Where a state texel sits on screen, in cells. A rule whose state is not laid
// out like the picture defines BRUSH_SPACE and its own brushSpace.
vec2 brushSpace(ivec2 c) {
  return vec2(c) + 0.5;
}
#endif
out vec4 outState;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 old = texelFetch(uState, c, 0);
  vec2 d = brushSpace(c) - uCenter;
  d -= vec2(uGrid) * round(d / vec2(uGrid));   // nearest image on the torus
  outState = dot(d, d) <= uRadius * uRadius ? paintCell(old, c, rand(c, 7u), uMode) : old;
}`;
}

export function shadeSource(rule: string): string {
  return PRELUDE + /* glsl */ `
uniform sampler2D uPrev;
uniform float uBlend;   // 1 = show this generation as is; less eases towards it
` + rule + /* glsl */ `
out vec4 outColor;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  outColor = mix(texelFetch(uPrev, c, 0), max(shadeCell(c), 0.0), uBlend);
}`;
}

/**
 * Draw the per-cell colours over the background at canvas resolution, as soft
 * blobs (B-spline), smooth cells (bilinear) or round dots. Writes colour and
 * glow for the shared post chain.
 */
export const COMPOSITE = GLSL_PRECISION + /* glsl */ `
uniform sampler2D uDisplay;
uniform ivec2 uGrid;
uniform vec2 uViewport;
uniform int uStyle;        // 0 soft, 1 smooth, 2 dots
uniform float uDotSize;
uniform float uCellPx;     // device pixels per cell
uniform float uIntensity;
uniform float uGlow;
uniform vec3 uBackground;
uniform vec3 uBackgroundGlow;
in vec2 vUv;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oGlow;

vec4 at(ivec2 c) {
  c += uGrid * 64;
  return texelFetch(uDisplay, c - (c / uGrid) * uGrid, 0);
}

vec4 bilinear(vec2 p) {
  vec2 q = p - 0.5;
  vec2 f = fract(q);
  ivec2 i = ivec2(floor(q));
  return mix(mix(at(i), at(i + ivec2(1, 0)), f.x), mix(at(i + ivec2(0, 1)), at(i + ivec2(1, 1)), f.x), f.y);
}

vec4 bspline(vec2 p) {
  vec2 q = p - 0.5;
  vec2 f = fract(q);
  ivec2 i = ivec2(floor(q));
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec4 s = vec4(0.0);
  for (int y = 0; y < 4; y++) {
    float wy = y == 0 ? w0.y : y == 1 ? w1.y : y == 2 ? w2.y : w3.y;
    vec4 row = at(i + ivec2(-1, y - 1)) * w0.x + at(i + ivec2(0, y - 1)) * w1.x
             + at(i + ivec2(1, y - 1)) * w2.x + at(i + ivec2(2, y - 1)) * w3.x;
    s += row * wy;
  }
  return s;
}

vec4 dots(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec4 s = vec4(0.0);
  float r = 0.5 * uDotSize;
  float aa = 0.75 / max(uCellPx, 1.0);
  // Dots larger than a cell overlap their neighbours, so look one cell around.
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 k = i + ivec2(x, y);
      float d = length(p - (vec2(k) + 0.5));
      float m = 1.0 - smoothstep(r - aa, r + aa, d);
      // a faint halo keeps the beads from looking cut out
      m += 0.12 * exp(-d * d / (r * r + 1e-4) * 2.0);
      s += at(k) * m;
    }
  }
  return s;
}

void main() {
  vec2 p = vUv * vec2(uGrid);
  vec4 d = uStyle == 0 ? bspline(p) : uStyle == 1 ? bilinear(p) : dots(p);
  vec2 q = (vUv - vec2(0.45, 0.55)) * vec2(uViewport.x / uViewport.y, 1.0);
  vec3 base = mix(uBackgroundGlow, uBackground, smoothstep(0.0, 0.95, length(q)));
  vec3 light = max(d.rgb, 0.0) * uIntensity;
  oColor = vec4(base + light, 1.0);
  oGlow = vec4(light * clamp(d.a, 0.0, 4.0) * uGlow, 1.0);
}`;

/** Sum 8x8 blocks of the source (used to measure population and activity). */
export const REDUCE = GLSL_PRECISION + /* glsl */ `
uniform sampler2D uSource;
uniform ivec2 uSize;
out vec4 outSum;
void main() {
  ivec2 b = ivec2(gl_FragCoord.xy) * 8;
  vec4 s = vec4(0.0);
  for (int y = 0; y < 8; y++) {
    for (int x = 0; x < 8; x++) {
      ivec2 p = b + ivec2(x, y);
      if (p.x < uSize.x && p.y < uSize.y) s += texelFetch(uSource, p, 0);
    }
  }
  outSum = s;
}`;
