// GLSL for the interference piece. The analytic pass sums the point sources
// per texel; the wave passes step the wave equation and demodulate it back
// into the same complex field textures; the composite turns those fields
// into light.
//
// Field textures, shared by both solvers: attachment 0 holds the complex
// fields (analytic signals) of bands 0 and 1 as (re0, im0, re1, im1),
// attachment 1 band 2 as (re2, im2, 0, 0). The real part of a band's field
// is its instantaneous displacement and its squared modulus its intensity.

import { GLSL_PRECISION as PRECISION } from '../../gl/gl';
import { MAX_EMITTERS } from './arrays';

const EMITTERS = /* glsl */ `
layout(std140) uniform Emitters { vec4 uEmit[${MAX_EMITTERS}]; };
uniform int uBands;
uniform int uBandStart[3];
uniform int uBandCount[3];
`;

const TAU = /* glsl */ `const float TAU = 6.283185307179586;\n`;

/** Exact superposition of the point sources, band by band. */
export const FIELD_FS = PRECISION + EMITTERS + TAU + /* glsl */ `
uniform float uAspect;
uniform float uK[3];        // wavenumber per band
uniform float uPhase[3];    // the band's source phase now, mod 2π
uniform float uNorm[3];     // 1 / Σ amplitudes
uniform float uChirpBeta[3];// frequency-sweep phase depth per band
uniform float uChirpK;      // wavenumber of the sweep's modulation
uniform float uChirpPhase;  // the sweep's phase now
in vec2 vUv;
layout(location = 0) out vec4 outA;
layout(location = 1) out vec4 outB;

vec2 band(int b, vec2 p) {
  vec2 acc = vec2(0.0);
  if (b >= uBands) return acc;
  float k = uK[b];
  float beta = uChirpBeta[b];
  float c0 = cos(uChirpPhase);
  int start = uBandStart[b];
  int count = uBandCount[b];
  for (int i = 0; i < count; i++) {
    vec4 e = uEmit[start + i];
    float r = distance(p, e.xy);
    // retarded phase: the source phase r / c ago (with the sweep, if any)
    float ph = uPhase[b] - k * r + e.z;
    if (beta != 0.0) ph -= beta * (cos(uChirpPhase - uChirpK * r) - c0);
    float a = e.w * inversesqrt(1.0 + r * k / TAU);
    acc += a * vec2(cos(ph), sin(ph));
  }
  return acc * uNorm[b];
}

void main() {
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
  outA = vec4(band(0, p), band(1, p));
  outB = vec4(band(2, p), 0.0, 0.0);
}`;

/**
 * One leapfrog step of u_tt = c² ∇²u with soft sources, and the lock-in
 * averages that recover each band's complex amplitude:
 *   I = <u cos θ>, Q = <u sin θ>, where θ is the band's drive phase.
 */
export const WAVE_STEP_FS = PRECISION + EMITTERS + /* glsl */ `
uniform sampler2D uState;   // u, previous u, I0, Q0
uniform sampler2D uState2;  // I1, Q1, I2, Q2
uniform sampler2D uMedium;  // c², sponge damping
uniform vec2 uGrid;         // nx, ny
uniform float uC2;          // Courant number squared
uniform float uLoss;        // uniform damping per step
uniform float uTheta[3];    // drive phase per band at the new time level
uniform float uAlpha;       // lock-in rate per step
uniform float uSourceGain;
uniform float uSourceRadius;// cells
layout(location = 0) out vec4 out0;
layout(location = 1) out vec4 out1;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 hi = ivec2(uGrid) - 1;
  vec4 s = texelFetch(uState, c, 0);
  vec4 s2 = texelFetch(uState2, c, 0);
  vec2 med = texelFetch(uMedium, c, 0).rg;
  float u = s.x;
  float next = 0.0;
  if (med.x > 0.0) {
    float l = texelFetch(uState, ivec2(max(c.x - 1, 0), c.y), 0).x;
    float r = texelFetch(uState, ivec2(min(c.x + 1, hi.x), c.y), 0).x;
    float d = texelFetch(uState, ivec2(c.x, max(c.y - 1, 0)), 0).x;
    float t = texelFetch(uState, ivec2(c.x, min(c.y + 1, hi.y)), 0).x;
    float lap = l + r + d + t - 4.0 * u;
    float sig = med.y + uLoss;
    next = (2.0 * u - (1.0 - sig) * s.y + uC2 * med.x * lap) / (1.0 + sig);
    // soft sources: a small gaussian per emitter, driven at its band's phase
    vec2 p = vec2(c) + 0.5;
    float src = 0.0;
    float inv = 1.0 / (2.0 * uSourceRadius * uSourceRadius);
    float reach = 9.0 * uSourceRadius * uSourceRadius;
    for (int b = 0; b < 3; b++) {
      if (b >= uBands) break;
      for (int i = 0; i < uBandCount[b]; i++) {
        vec4 e = uEmit[uBandStart[b] + i];
        vec2 q = e.xy * uGrid.y + uGrid * 0.5;
        vec2 dq = p - q;
        float d2 = dot(dq, dq);
        if (d2 < reach) src += e.w * exp(-d2 * inv) * cos(uTheta[b] + e.z);
      }
    }
    next += uSourceGain * src;
  }
  vec4 lock = vec4(s.zw, s2.xy);
  vec2 lock2 = s2.zw;
  vec3 cs = cos(vec3(uTheta[0], uTheta[1], uTheta[2]));
  vec3 sn = sin(vec3(uTheta[0], uTheta[1], uTheta[2]));
  lock += uAlpha * (next * vec4(cs.x, sn.x, cs.y, sn.y) - lock);
  lock2 += uAlpha * (next * vec2(cs.z, sn.z) - lock2);
  out0 = vec4(next, u, lock.xy);
  out1 = vec4(lock.zw, lock2);
}`;

/** The wave solver's lock-in averages as complex fields: A = 2 (I − iQ) e^{iθ}. */
export const WAVE_FIELD_FS = PRECISION + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uState2;
uniform float uTheta[3];
uniform float uNorm[3];
uniform int uBands;
in vec2 vUv;
layout(location = 0) out vec4 outA;
layout(location = 1) out vec4 outB;

vec2 field(vec2 iq, int b) {
  if (b >= uBands) return vec2(0.0);
  vec2 rot = vec2(cos(uTheta[b]), sin(uTheta[b]));
  vec2 c = 2.0 * vec2(iq.x, -iq.y);
  return vec2(c.x * rot.x - c.y * rot.y, c.x * rot.y + c.y * rot.x) * uNorm[b];
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0);
  vec4 s2 = texelFetch(uState2, c, 0);
  outA = vec4(field(s.zw, 0), field(s2.xy, 1));
  outB = vec4(field(s2.zw, 2), 0.0, 0.0);
}`;

/** The fields as light: beams, crests, wavefront lines, intensity contours, walls. */
export const COMPOSITE_FS = PRECISION + TAU + /* glsl */ `
uniform sampler2D uFieldA;
uniform sampler2D uFieldB;
uniform sampler2D uMedium;
uniform int uBands;
uniform float uAspect;
uniform vec3 uBandColor[3];
uniform vec3 uPhaseColor[3];
uniform float uPhaseRef[3];
uniform vec3 uBackground;
uniform vec3 uBackgroundGlow;
uniform vec3 uWallColor;
uniform float uEnvelope;
uniform float uRipples;
uniform float uSharpness;
uniform float uContours;
uniform float uLines;
uniform float uIsolines;
uniform float uPhaseMix;
uniform float uRange;
uniform float uGain;
uniform float uWalls;
uniform float uFade;
uniform float uPixel;       // device pixels per CSS pixel
in vec2 vUv;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;

vec3 cycle(float ph) {
  vec3 w = 0.5 + 0.5 * cos(ph - vec3(0.0, TAU / 3.0, 2.0 * TAU / 3.0));
  w *= w;
  w /= w.x + w.y + w.z;
  return uPhaseColor[0] * w.x + uPhaseColor[1] * w.y + uPhaseColor[2] * w.z;
}

// anti-aliased line where f crosses an integer; fw is |∇f| per pixel
float line(float f, float fw, float width) {
  float d = abs(fract(f + 0.5) - 0.5) / max(fw, 1e-6);
  return 1.0 - smoothstep(width * 0.5 - 0.6, width * 0.5 + 0.6, d);
}

void main() {
  vec4 fa = texture(uFieldA, vUv);
  vec4 fb = texture(uFieldB, vUv);
  vec2 fields[3] = vec2[3](fa.xy, fa.zw, fb.xy);
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
  vec3 col = uBackground + uBackgroundGlow * (1.0 - smoothstep(0.0, 0.95, length(p)));
  vec3 glow = vec3(0.0);
  for (int b = 0; b < 3; b++) {
    if (b >= uBands) break;
    vec2 A = fields[b];
    float I = dot(A, A);
    float db = 4.342944819 * log(I + 1e-14) + uGain;  // 10 log10(I) + gain
    float L = clamp(1.0 + db / uRange, 1e-5, 1.0);
    float mag = sqrt(I);
    float psi = atan(A.y, A.x);
    // |∇ψ| from the field's derivatives, so wrapping does not matter
    vec2 dx = dFdx(A), dy = dFdy(A);
    float inv = 1.0 / max(I, 1e-20);
    float gx = (A.x * dx.y - A.y * dx.x) * inv;
    float gy = (A.x * dy.y - A.y * dy.x) * inv;
    float fwPsi = (abs(gx) + abs(gy)) / TAU;
    vec3 base = mix(uBandColor[b], cycle(psi - uPhaseRef[b]), uPhaseMix);
    float env = pow(L, 2.4);
    float crest = pow(clamp(0.5 + 0.5 * A.x / max(mag, 1e-12), 0.0, 1.0), uSharpness);
    // (uniform branches: the derivatives above stay in uniform control flow)
    float front = uContours > 0.0 ? line(psi / TAU * uLines, fwPsi * uLines, 1.1 * uPixel) : 0.0;
    float fwDb = fwidth(db / 3.0);
    float iso = uIsolines > 0.0 ? line(db / 3.0, fwDb, 0.9 * uPixel) * smoothstep(0.0, 0.25, L) * (1.0 - smoothstep(0.92, 1.0, L)) : 0.0;
    vec3 c = base * (uEnvelope * env * 0.55
      + uRipples * crest * pow(L, 1.6) * 0.9
      + uContours * front * pow(L, 1.1) * 0.7
      + uIsolines * iso * pow(L, 0.8) * 0.45);
    col += c;
    glow += base * (uRipples * crest * smoothstep(0.55, 1.0, L) * 0.6 + uEnvelope * pow(smoothstep(0.7, 1.0, L), 2.0) * 0.5
      + uContours * front * smoothstep(0.6, 1.0, L) * 0.3);
  }
  // walls and glass
  float c2 = texture(uMedium, vUv).r;
  float solid = 1.0 - clamp(c2, 0.0, 1.0);
  float edge = clamp(length(vec2(dFdx(c2), dFdy(c2))) * 2.5, 0.0, 1.0);
  float wall = step(0.999, solid);
  col = mix(col, uBackground * 0.4, wall * 0.9);
  col += uWallColor * uWalls * (edge * 0.35 + (1.0 - wall) * solid * 0.04);
  glow += uWallColor * uWalls * edge * 0.05;
  outColor = vec4(col * uFade, 1.0);
  outGlow = vec4(glow * uFade, 1.0);
}`;

/** Emitters as small soft points, tinted by their band. */
export const EMITTER_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
layout(std140) uniform Emitters { vec4 uEmit[${MAX_EMITTERS}]; };
uniform int uBands;
uniform int uBandStart[3];
uniform float uAspect;
uniform float uSize;
uniform vec3 uBandColor[3];
out float vAmp;
out vec3 vColor;
void main() {
  vec4 e = uEmit[gl_VertexID];
  int b = 0;
  for (int i = 1; i < 3; i++) if (i < uBands && gl_VertexID >= uBandStart[i]) b = i;
  gl_Position = vec4(e.x * 2.0 / uAspect, e.y * 2.0, 0.0, 1.0);
  gl_PointSize = uSize * (0.55 + 0.45 * sqrt(e.w));
  vAmp = e.w;
  vColor = uBandColor[b];
}`;

export const EMITTER_FS = PRECISION + /* glsl */ `
uniform vec3 uEmitterColor;
uniform float uBrightness;
in float vAmp;
in vec3 vColor;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(q, q);
  if (d2 > 1.0) discard;
  float core = exp(-d2 * 14.0) + 0.18 * exp(-d2 * 3.5);
  vec3 c = mix(vColor, uEmitterColor, 0.55) * core * uBrightness * (0.25 + 0.75 * vAmp);
  outColor = vec4(c, 1.0);
  outGlow = vec4(c * 0.7, 1.0);
}`;
