// GLSL for the fractal piece. Two data passes (one per engine) write, per
// pixel, the smooth iteration count, the distance estimate in pixels and an
// orbit trap; a colour pass turns those into light, accumulates it over
// frames (temporal antialiasing with reprojection) and hands it to the shared
// bloom and finish (src/gl/post.ts).
//
// Both data passes mirror their CPU twins line for line: perturb.ts (the
// reference engine) and cycle.ts (the cycle engine).

import { GLSL_PRECISION as PRECISION } from '../../gl/gl';
import { BAILOUT2 } from './formulas';
import { PLAIN_AT } from './cycle';

/** Reference orbit texture width (a power of two). */
export const ORBIT_WIDTH = 4096;
export const MAX_CYCLE = 16;

const COMMON = /* glsl */ `
uniform vec2 uViewport;
uniform vec2 uJitter;
// pixel p (view units, half-height 1) -> offset mantissa uMat p + uOff, times 2^uExp
uniform mat2 uMat;
uniform vec2 uOff;
uniform float uExp;
// log2 of one pixel in offset units
uniform float uPixelLog;
uniform int uMaxIter;
uniform float uNuOffset;
uniform vec2 uTrap;
layout(location = 0) out vec4 outData;

vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 cdiv(vec2 a, vec2 b) { return vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / dot(b, b); }

// keep a mantissa near 1, moving its size into the exponent
void renorm(inout vec2 w, inout float e) {
  float mw = max(abs(w.x), abs(w.y));
  if (mw > 1024.0 || (mw < 0.0009765625 && mw > 0.0)) {
    float k = floor(log2(mw));
    w *= exp2(-k);
    e += k;
  }
}

vec2 pixelOffset(out float E) {
  vec2 p = (gl_FragCoord.xy + uJitter - 0.5 * uViewport) / (0.5 * uViewport.y);
  vec2 d = uMat * p + uOff;
  E = uExp;
  renorm(d, E);
  float md = max(abs(d.x), abs(d.y));
  if (md > 0.0) { float k = floor(log2(md)); d *= exp2(-k); E += k; }
  return d;
}
`;

/**
 * Reference engine: perturbation against the high-precision reference orbit
 * with rescaled deltas and rebasing (see perturb.ts). FORMULA: 0 Mandelbrot,
 * 1 Burning Ship, 2 Tricorn, 3 Multibrot z^3.
 */
export function referenceShader(formula: number): string {
  return PRECISION + `#define FORMULA ${formula}\n#define BAILOUT2 ${BAILOUT2.toFixed(1)}\n` + COMMON + /* glsl */ `
uniform highp sampler2D uOrbit;
uniform int uOrbitLen;

vec2 orbitAt(int m) { return texelFetch(uOrbit, ivec2(m & ${ORBIT_WIDTH - 1}, m >> ${Math.log2(ORBIT_WIDTH)}), 0).xy; }

// Jacobian of the map at z (column-major)
mat2 jac(vec2 z) {
#if FORMULA == 0
  return mat2(2.0 * z.x, 2.0 * z.y, -2.0 * z.y, 2.0 * z.x);
#elif FORMULA == 1
  float sx = z.x < 0.0 ? -1.0 : 1.0, sy = z.y < 0.0 ? -1.0 : 1.0;
  return mat2(2.0 * z.x, 2.0 * sx * abs(z.y), -2.0 * z.y, 2.0 * abs(z.x) * sy);
#elif FORMULA == 2
  return mat2(2.0 * z.x, -2.0 * z.y, -2.0 * z.y, -2.0 * z.x);
#else
  vec2 q = 3.0 * cmul(z, z);
  return mat2(q.x, q.y, -q.y, q.x);
#endif
}

// one perturbation step on the mantissa w (delta = w 2^e, dc = d 2^E): se = 2^e, sd = 2^(E-e)
vec2 pstep(vec2 Z, vec2 w, vec2 d, float se, float sd) {
#if FORMULA == 0
  return 2.0 * cmul(Z, w) + cmul(w, w) * se + d * sd;
#elif FORMULA == 1
  float nx = 2.0 * (Z.x * w.x - Z.y * w.y) + (w.x * w.x - w.y * w.y) * se + d.x * sd;
  float C = Z.x * Z.y;
  float ds = Z.x * w.y + Z.y * w.x + w.x * w.y * se;
  float D = ds * se;
  float r;
  bool flip = se > 1e-30 && C != 0.0 && sign(C + D) != sign(C);
  if (flip) {
    // |C + D| - |C| when the sign changes: -(2C + D) or 2C + D, in units of 2^e
    r = C >= 0.0 ? -(2.0 * C / se + ds) : (2.0 * C / se + ds);
  } else {
    r = C >= 0.0 ? (C + D >= 0.0 ? ds : -ds) : (C + D > 0.0 ? ds : -ds);
  }
  return vec2(nx, 2.0 * r + d.y * sd);
#elif FORMULA == 2
  return vec2(2.0 * (Z.x * w.x - Z.y * w.y) + (w.x * w.x - w.y * w.y) * se + d.x * sd,
              -2.0 * (Z.x * w.y + Z.y * w.x + w.x * w.y * se) + d.y * sd);
#else
  vec2 z2 = cmul(Z, Z), w2 = cmul(w, w);
  return 3.0 * cmul(z2, w) + 3.0 * cmul(Z, w2) * se + cmul(w2, w) * se * se + d * sd;
#endif
}

void main() {
  float E;
  vec2 d = pixelOffset(E);
  vec2 w = d;
  float e = E;
  float se = exp2(e), sd = 1.0;
  mat2 J = mat2(1.0);
  float fe = 0.0, sj = 1.0;
  int m = 1;
  int n = 1;
  vec2 z = vec2(0.0);
  bool escaped = false;
  bool periodic = false;
  float trap = 1e20;
  int last = uOrbitLen - 1;
  // periodicity check (Brent): compare with a point saved at doubling intervals
  vec2 saved = vec2(1e10);
  float savedJ = 0.0;
  int saveAt = 16;
  for (; n < uMaxIter; n++) {
    vec2 Z = orbitAt(m);
    z = Z + w * se;
    float r2 = dot(z, z);
    if (r2 > BAILOUT2) { escaped = true; break; }
    // orbit trap, once the pixel's own orbit departs from the reference: fade
    // it in smoothly with log2|delta| so neighbouring pixels never jump
    float ld = log2(max(length(w), 1e-30)) + e;
    if (ld > -20.0) trap = min(trap, length(z - uTrap) + max(0.0, -12.0 - ld));
    if (e > -12.0) {
      // only once the pixel has its own orbit: while delta is tiny, z is just the reference.
      // A real attracting cycle also stops the derivative growing; an orbit that
      // merely lingers near a repelling point does not, so both must hold.
      vec2 dz = z - saved;
      if (dot(dz, dz) < 1e-12) {
        float jl = log2(dot(J[0], J[0]) + dot(J[1], J[1])) * 0.5 + fe;
        if (abs(jl - savedJ) < 0.02) { periodic = true; break; }
      }
      if (n >= saveAt) {
        saved = z;
        savedJ = log2(dot(J[0], J[0]) + dot(J[1], J[1])) * 0.5 + fe;
        saveAt *= 2;
      }
    }
    if (r2 < dot(w, w) * se * se || m >= last) {
      // rebase onto the reference's start
      w = z;
      e = 0.0;
      m = 0;
      Z = vec2(0.0);
      renorm(w, e);
      se = exp2(e);
      sd = exp2(E - e);
    }
    J = jac(z) * J + mat2(sj);
    w = pstep(Z, w, d, se, sd);
    m++;
    float e0 = e;
    renorm(w, e);
    if (e != e0) { se = exp2(e); sd = exp2(E - e); }
    float mj = max(max(abs(J[0][0]), abs(J[0][1])), max(abs(J[1][0]), abs(J[1][1])));
    if (mj > 1024.0) {
      float k = floor(log2(mj));
      J *= exp2(-k);
      fe += k;
      sj = exp2(-fe);
    }
  }
  if (!escaped) {
    outData = vec4(-1.0, -30.0, log2(max(trap, 1e-30)), 0.0);
    return;
  }
  float r = length(z);
#if FORMULA == 3
  float nu = float(n) + 1.0 - log(log(r)) / log(3.0);
#else
  float nu = float(n) + 1.0 - log2(log(r));
#endif
  float jn = sqrt((dot(J[0], J[0]) + dot(J[1], J[1])) * 0.5);
  float logDe = log2(r * log(r)) - log2(jn) - fe - uPixelLog;
  outData = vec4(nu - uNuOffset, clamp(logDe, -30.0, 30.0), log2(max(trap, 1e-30)), 0.0);
}
`;
}

/**
 * Cycle engine (see cycle.ts): exact perturbation against the stored cycle
 * after the CPU's skip (already folded into uMat/uOff/uExp), then plain
 * iteration. KIND: 0 Julia z^2 + c, 1 Newton for (z - 1)(z^2 + z + a).
 */
export function cycleShader(kind: number): string {
  return PRECISION + `#define KIND ${kind}\n#define PLAIN_AT ${PLAIN_AT.toFixed(1)}\n` + COMMON + /* glsl */ `
uniform vec2 uCycle[${MAX_CYCLE}];
uniform int uPeriod;
uniform vec2 uParam;
uniform vec2 uRoots[3];
uniform float uIterStart;

#if KIND == 1
// Newton's map and its derivative for p(z) = z^3 + A z + B0, A = a - 1, B0 = -a
vec2 newton(vec2 z, out vec2 dN) {
  vec2 A = vec2(uParam.x - 1.0, uParam.y);
  vec2 z2 = cmul(z, z);
  vec2 p = cmul(z2, z) + cmul(A, z) - uParam;
  vec2 dp = 3.0 * z2 + A;
  dN = cdiv(cmul(p, 6.0 * z), cmul(dp, dp));
  return z - cdiv(p, dp);
}
// N(Z + d) - N(Z) = d * g (cycle.ts, newtonFactor)
vec2 newtonFactor(vec2 Z, vec2 d) {
  vec2 A = vec2(uParam.x - 1.0, uParam.y);
  vec2 z2 = cmul(Z, Z);
  vec2 P = cmul(z2, Z) + cmul(A, Z) - uParam;
  vec2 Pd = 3.0 * z2 + A;
  vec2 Q = 3.0 * Z;
  vec2 d2 = cmul(d, d);
  vec2 top = cmul(Pd, Pd) - 2.0 * cmul(P, Q) + cmul(cmul(Pd, Q) - 3.0 * P, d) + cmul(Pd, d2);
  vec2 bottom = cmul(Pd, Pd + 2.0 * cmul(Q, d) + 3.0 * d2);
  return vec2(1.0, 0.0) - cdiv(top, bottom);
}
#endif

void main() {
  float E;
  vec2 w = pixelOffset(E);
  float e = E;
  vec2 D = vec2(1.0, 0.0);
  float fe = 0.0;
  int m = 0;
  bool plain = false;
  bool done = false;
  vec2 z = vec2(0.0);
  float trap = 1e20;
  int root = 0;
  float rootDist = 1.0;
  vec2 saved = vec2(1e10);
  float savedD = 0.0;
  int saveAt = 16;
  int n = 0;
  for (; n < uMaxIter; n++) {
    if (!plain) {
      float se = exp2(e);
      vec2 Z = uCycle[m];
      if (e + log2(max(abs(w.x), abs(w.y))) > PLAIN_AT) {
        plain = true;
        z = Z + w * se;
      } else {
        vec2 zf = Z + w * se;
#if KIND == 0
        w = 2.0 * cmul(Z, w) + cmul(w, w) * se;
        D = cmul(D, 2.0 * zf);
#else
        w = cmul(w, newtonFactor(Z, w * se));
        vec2 dN;
        newton(zf, dN);
        D = cmul(D, dN);
#endif
        m = m + 1 == uPeriod ? 0 : m + 1;
        renorm(w, e);
        float md = max(abs(D.x), abs(D.y));
        if (md > 1024.0) { float k = floor(log2(md)); D *= exp2(-k); fe += k; }
        continue;
      }
    }
#if KIND == 0
    if (dot(z, z) > 65536.0) { done = true; break; }
    trap = min(trap, length(z - uTrap));
    vec2 dz = z - saved;
    // attracting cycle: back at the saved point with the derivative shrinking
    if (dot(dz, dz) < 1e-12 && log2(length(D)) + fe < savedD) break;
    if (n >= saveAt) { saved = z; savedD = log2(length(D)) + fe; saveAt *= 2; }
    D = cmul(D, 2.0 * z);
    z = cmul(z, z) + uParam;
#else
    for (int r = 0; r < 3; r++) {
      float dr = length(z - uRoots[r]);
      if (dr < 1e-4) { done = true; root = r; rootDist = max(dr, 1e-9); }
    }
    if (done) break;
    trap = min(trap, length(z - uTrap));
    vec2 dN;
    z = newton(z, dN);
    D = cmul(D, dN);
#endif
    float md = max(abs(D.x), abs(D.y));
    if (md > 1024.0) { float k = floor(log2(md)); D *= exp2(-k); fe += k; }
  }
  if (!done) {
    outData = vec4(-1.0, -30.0, log2(max(trap, 1e-30)), 0.0);
    return;
  }
  float dl = log2(max(length(D), 1e-30)) + fe;
#if KIND == 0
  float r = length(z);
  float nu = uIterStart + float(n) + 1.0 - log2(log(r));
  float logDe = log2(r * log(r)) - dl - uPixelLog;
#else
  float nu = uIterStart + float(n) - log2(log(rootDist) / log(1e-4));
  float logDe = log2(rootDist * -log(rootDist)) - dl - uPixelLog;
#endif
  outData = vec4(nu - uNuOffset, clamp(logDe, -30.0, 30.0), log2(max(trap, 1e-30)), float(root));
}
`;
}

/** Light from the data, accumulated over frames with reprojection. */
export const COLOR_FS = PRECISION + /* glsl */ `
uniform highp sampler2D uData;
uniform sampler2D uHistory;
uniform vec2 uViewport;
// current pixel (view units) -> previous frame (view units)
uniform mat2 uReproject;
uniform vec2 uReprojectOffset;
uniform float uBlend;
uniform vec3 uStops[5];
uniform vec3 uGround;
uniform vec3 uInterior;
uniform vec3 uFilament;
uniform vec3 uAccent;
uniform float uBandWidth;
uniform float uPhase;
uniform float uFilaments;
uniform float uFilamentWidth;
uniform float uGlow;
uniform float uGlowRadius;
uniform float uTrap;
uniform float uTrapSize;
uniform float uInteriorLevel;
uniform float uFade;
uniform int uRoots;
in vec2 vUv;
layout(location = 0) out vec4 outColor;

vec3 ramp(float t) {
  float x = clamp(t, 0.0, 1.0) * 4.0;
  int i = int(min(floor(x), 3.0));
  float f = x - float(i);
  f = f * f * (3.0 - 2.0 * f);
  return mix(uStops[i], uStops[i + 1], f);
}

vec4 shade(vec4 data, float density) {
  // orbit trap: 1 where the orbit came close to the trap point
  float trapped = exp2(-max(data.b - log2(uTrapSize), 0.0) * 1.5);
  if (data.r < 0.0) {
    // the set's interior stays dark, faintly shaded by how close orbits come to the trap
    vec3 c = uInterior * uInteriorLevel * (0.55 + 0.45 * trapped);
    return vec4(c, 0.0);
  }
  float t = data.r / uBandWidth + uPhase;
  if (uRoots > 0) t += data.a / 3.0;
  float tri = 1.0 - abs(2.0 * fract(t) - 1.0);
  // mostly the dark end of the ramp, with a narrow bright crest in each band
  vec3 band = ramp(pow(tri, 1.6));
  float dePx = exp2(data.g);
  // colour lives near the boundary and falls away to the ground
  float near = exp(-pow(dePx / uGlowRadius, 0.75));
  // where the boundary fills every pixel around (chaotic "sand"), soften it:
  // isolated filaments stay crisp and bright, dense regions read as dim texture
  float dense = smoothstep(0.35, 0.9, density);
  near *= 1.0 - 0.7 * dense;
  vec3 col = uGround + band * near * 0.85;
  // hairlines take the band's brighter colour
  float hair = exp(-dePx / uFilamentWidth) * (1.0 - 0.95 * dense);
  vec3 hairCol = mix(ramp(0.5 + 0.5 * tri), uFilament, 0.3);
  col += hairCol * hair * uFilaments * 0.45;
  float accent = uTrap * trapped * near;
  col += uAccent * accent * 0.4;
  float glow = clamp(0.5 * hair * uFilaments * tri + uGlow * near * near * pow(tri, 3.0) * 0.4 + accent * 0.4, 0.0, 1.0);
  return vec4(col, glow);
}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 data = texelFetch(uData, px, 0);
  // how much of the neighbourhood lies on the boundary at pixel scale
  float density = 0.0;
  ivec2 hi = ivec2(uViewport) - 1;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec4 q = texelFetch(uData, clamp(px + ivec2(i, j), ivec2(0), hi), 0);
      density += q.r < 0.0 ? 0.5 : exp(-exp2(q.g) / (2.0 * uFilamentWidth));
    }
  }
  vec4 cur = shade(data, density / 9.0);
  cur.rgb *= uFade;
  vec2 p = (gl_FragCoord.xy - 0.5 * uViewport) / (0.5 * uViewport.y);
  vec2 q = uReproject * p + uReprojectOffset;
  vec2 huv = (q * 0.5 * uViewport.y + 0.5 * uViewport) / uViewport;
  vec4 hist = texture(uHistory, huv);
  bool inside = all(greaterThanEqual(huv, vec2(0.0))) && all(lessThanEqual(huv, vec2(1.0)));
  float a = inside ? uBlend : 0.0;
  outColor = mix(cur, hist, a);
}
`;

/** Upsample the accumulated picture into the post chain's two attachments (colour, glow). */
export const PRESENT_FS = PRECISION + /* glsl */ `
uniform sampler2D uAccum;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;
void main() {
  vec4 c = texture(uAccum, vUv);
  outColor = vec4(c.rgb, 1.0);
  outGlow = vec4(c.rgb * c.a, 1.0);
}
`;
