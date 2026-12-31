import { GLSL_PRECISION } from '../../gl/gl';

/** The noise volume: NOISE_SIZE³ texels holding NOISE_PERIOD³ cells of periodic noise. */
export const NOISE_SIZE = 128;
export const NOISE_PERIOD = 16;

const HEADER = GLSL_PRECISION + /* glsl */ `
precision highp sampler3D;
precision highp usampler2D;
`;

/**
 * One slice of the noise volume: four independent channels of Perlin's
 * improved gradient noise, periodic over NOISE_PERIOD cells so the texture
 * tiles, hashed through the seed's permutation table.
 */
export const NOISE_FS = HEADER + /* glsl */ `
uniform usampler2D uPerm;
uniform int uLayer;
out vec4 outColor;

const int SIZE = ${NOISE_SIZE};
const int PERIOD = ${NOISE_PERIOD};

int perm(int i) { return int(texelFetch(uPerm, ivec2(i & 511, 0), 0).r); }

float grad(int h, vec3 p) {
  h &= 15;
  float u = h < 8 ? p.x : p.y;
  float v = h < 4 ? p.y : (h == 12 || h == 14 ? p.x : p.z);
  return ((h & 1) == 0 ? u : -u) + ((h & 2) == 0 ? v : -v);
}

float corner(ivec3 c, ivec3 shift, vec3 f) {
  ivec3 w = ((c % PERIOD) + PERIOD) % PERIOD + shift;
  return grad(perm(perm(perm(w.x) + w.y) + w.z), f);
}

float pnoise(vec3 p, int ch) {
  vec3 fl = floor(p);
  ivec3 i = ivec3(fl);
  vec3 f = p - fl;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec3 sh = ivec3(61, 17, 29) * ch;
  float n000 = corner(i, sh, f);
  float n100 = corner(i + ivec3(1, 0, 0), sh, f - vec3(1, 0, 0));
  float n010 = corner(i + ivec3(0, 1, 0), sh, f - vec3(0, 1, 0));
  float n110 = corner(i + ivec3(1, 1, 0), sh, f - vec3(1, 1, 0));
  float n001 = corner(i + ivec3(0, 0, 1), sh, f - vec3(0, 0, 1));
  float n101 = corner(i + ivec3(1, 0, 1), sh, f - vec3(1, 0, 1));
  float n011 = corner(i + ivec3(0, 1, 1), sh, f - vec3(0, 1, 1));
  float n111 = corner(i + ivec3(1, 1, 1), sh, f - vec3(1, 1, 1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}

void main() {
  vec3 p = (vec3(gl_FragCoord.xy, float(uLayer) + 0.5)) * (float(PERIOD) / float(SIZE));
  vec4 n = vec4(pnoise(p, 0), pnoise(p, 1), pnoise(p, 2), pnoise(p, 3));
  outColor = clamp(n * 0.5 + 0.5, 0.0, 1.0);
}`;

/**
 * The ray tracer. Each pixel's ray leaves a static observer and follows the
 * Schwarzschild null geodesic, integrated with RK4 at a step proportional
 * to r, collecting light from the disk, the orbiting body and the grid on
 * the way, then the sky if it escapes. With PROBE defined the same loop runs
 * on rays read from textures and writes where they ended up, for the tests.
 */
export function traceShader(probe = false): string {
  return HEADER + (probe ? '#define PROBE\n' : '') + /* glsl */ `
uniform float uLensing;
uniform float uStep;
uniform int uMaxSteps;
uniform float uEscape;

#ifdef PROBE
uniform sampler2D uRayPos;
uniform sampler2D uRayDir;
layout(location = 0) out vec4 outEnd;
layout(location = 1) out vec4 outInfo;
#else
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;

uniform vec2 uViewport;
uniform vec2 uJitter;
uniform int uFrame;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uForward;
uniform float uTanHalf;
uniform vec2 uShift;

uniform sampler3D uNoise;
uniform vec3 uSeedOffset;

uniform float uInner;
uniform float uOuter;
uniform float uThick;
uniform float uDensity;
uniform float uBright;
uniform float uTurb;
uniform float uFil;
uniform float uDetail;
uniform float uGaps;
uniform float uScale;
uniform float uStretch;
uniform float uFlowTime;
uniform float uLife;
uniform float uEvolveTime;
uniform float uFalloff;
uniform float uDoppler;
uniform float uRedshift;
uniform vec3 uDisk[5];

uniform vec3 uSky;
uniform vec3 uNeb[2];
uniform vec3 uStarColor;
uniform float uAmbient;
uniform float uStars;
uniform float uStarSize;
uniform float uNebula;
uniform float uNebScale;

uniform vec3 uBodyPos;
uniform float uBodyRadius;
uniform float uBody;
uniform vec3 uBodyColor;

uniform float uGrid;
uniform float uGridSpacing;
uniform float uGridDip;
uniform vec3 uGridColor;

const float PI = 3.14159265;
const float PERIOD = ${NOISE_PERIOD}.0;
const float TEXELS_PER_CELL = ${NOISE_SIZE / NOISE_PERIOD}.0;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

/** Signed noise, four channels, mip level chosen from the footprint in cells. */
vec4 noise4(vec3 p, float footprint) {
  float lod = log2(max(footprint * TEXELS_PER_CELL, 1e-3));
  return textureLod(uNoise, p / PERIOD, lod) * 2.0 - 1.0;
}

// ---- the disk --------------------------------------------------------------

/**
 * One generation of the disk's structure: noise turned with the gas by its
 * Keplerian angle since the generation began, then domain-warped and summed
 * over four octaves, from soft clouds to bright threads. Returns the
 * structure (about 0..1) and the large-scale gap field.
 */
vec2 diskLayer(vec2 xy, float r, float age, vec3 off, float fp) {
  float c = cos(age), s = sin(age);
  vec2 q = vec2(c * xy.x + s * xy.y, -s * xy.x + c * xy.y);
  float along = sqrt(max(uStretch * uStretch - 1.0, 0.0));
  vec3 p = vec3(q, r * along + uEvolveTime) / uScale + off;
  float f = fp / uScale;
  vec4 w = noise4(p * 0.31 + 5.3, f * 0.31);
  p += uTurb * w.xyz * 1.2;
  // ridged multifractal: each octave's threads are strongest where the coarser ones are bright
  float sum = 0.0, norm = 0.0, amp = 1.0, prev = 1.0;
  vec3 pp = p;
  for (int o = 0; o < 5; o++) {
    vec4 nv = noise4(pp, f);
    int ch = o & 3;
    float v = ch == 0 ? nv.x : ch == 1 ? nv.y : ch == 2 ? nv.z : nv.w;
    float ridge = 1.0 - abs(v * 1.25);
    ridge = pow(max(ridge, 0.0), 5.0);
    float soft = v * 0.5 + 0.5;
    float term = mix(soft, ridge * (0.45 + 0.55 * prev), uFil);
    prev = term;
    sum += amp * term;
    norm += amp;
    amp *= 0.22 + 0.45 * uDetail;
    pp = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64) * pp * 2.07 + 1.7;
    f *= 2.07;
  }
  return vec2(sum / norm, w.w);
}

/**
 * Surface density and temperature of the disk at a point of its plane. Two
 * generations overlap, each living for uLife and fading in and out, so the
 * shear of the flow never winds the structure into ever finer spirals; a
 * fixed offset in log r staggers their turnover across the disk.
 */
vec2 diskAt(vec2 xy, float fp) {
  float r = length(xy);
  float edge = smoothstep(uInner * 0.97, uInner * 1.12, r) * (1.0 - smoothstep(uOuter * 0.55, uOuter, r));
  if (edge <= 0.0) return vec2(0.0);
  float omega = sqrt(0.5 / (r * r * r));
  float phase = uFlowTime / uLife + 1.3 * log(r);
  float mean = mix(0.5, 0.22, uFil);
  float acc = 0.0, wsum = 0.0, gaps = 0.0;
  for (int i = 0; i < 2; i++) {
    float ph = phase + 0.5 * float(i);
    float gen = floor(ph);
    float age = ph - gen;
    float w = sin(PI * age);
    w *= w;
    vec3 off = uSeedOffset + hash33(vec3(gen, float(i) * 7.0, 3.0)) * PERIOD;
    vec2 l = diskLayer(xy, r, omega * uLife * age, off, fp);
    acc += w * (l.x - mean);
    gaps += w * l.y;
    wsum += w * w;
  }
  float v = mean + acc * inversesqrt(max(wsum, 1e-4));
  // gaps: concentric lanes (round, so the shear leaves them be) and drifting patches
  float lane = noise4(vec3(r * 1.9 / uScale, 3.1, 7.7) + uSeedOffset, fp * 1.9 / uScale).x;
  float g = 0.5 + 0.42 * lane + 0.3 * gaps * inversesqrt(max(wsum, 1e-4)) * 0.7;
  float open = smoothstep(uGaps - 0.1, uGaps + 0.14, g);
  float sigma = edge * open * pow(max(v, 0.0) / mean, mix(1.6, 2.6, uFil)) * pow(uInner / r, 0.35);
  float t = pow(uInner / r, uFalloff) * (0.7 + 0.45 * min(v / mean, 2.2));
  return vec2(sigma, t);
}

vec3 diskRamp(float x) {
  x = clamp(x, 0.0, 1.0) * 4.0;
  int i = int(min(floor(x), 3.0));
  float f = x - float(i);
  f = f * f * (3.0 - 2.0 * f);
  return mix(uDisk[i], uDisk[i + 1], f);
}

/** Observed over emitted frequency, split into gravity's and the motion's share, then scaled for art. */
float shift(vec3 p, vec3 v) {
  float r = length(p);
  float omega = sqrt(0.5 / (r * r * r));
  float ell = -cross(p, v).z;
  float cam = inversesqrt(1.0 - 1.0 / length(uEye));
  float grav = sqrt(max(1.0 - 1.0 / r, 1e-4)) * cam;
  float full = sqrt(max(1.0 - 1.5 / r, 1e-4)) * cam / max(1.0 - omega * ell, 0.05);
  return pow(grav, uRedshift) * pow(full / grav, uDoppler);
}

// ---- the orbiting body ------------------------------------------------------

float erfApprox(float x) {
  float x2 = x * x;
  float a = 0.147;
  return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + a * x2) / (1.0 + a * x2)));
}

/** Line integral of a Gaussian glow of radius sigma at c along the segment a to b. */
float glowSegment(vec3 a, vec3 b, vec3 c, float sigma) {
  vec3 ab = b - a;
  float len = length(ab);
  vec3 d = ab / max(len, 1e-6);
  float t0 = dot(c - a, d);
  vec3 near = a + d * t0 - c;
  float d2 = dot(near, near);
  if (d2 > 16.0 * sigma * sigma) return 0.0;
  return exp(-d2 / (sigma * sigma)) * sigma * 0.8862 * (erfApprox((len - t0) / sigma) - erfApprox(-t0 / sigma));
}

// ---- the sky ----------------------------------------------------------------

vec3 stars(vec3 dir, float fp, float density, float bright, float seed, float share) {
  vec3 g = dir * density;
  vec3 cell = floor(g);
  vec3 h = hash33(cell + seed);
  if (h.z > share) return vec3(0.0);
  vec3 sp = normalize(cell + 0.25 + 0.5 * h);
  float ang = length(dir - sp);
  float size = uStarSize * 1e-3;
  float spread = size * size + 0.3 * fp * fp;
  float b = pow(h.x, 8.0) * bright * size * size / spread;
  // fade a star out where the footprint is as large as the cell, rather than clip it
  b *= 1.0 - smoothstep(0.08, 0.2, fp * density);
  vec3 tint = mix(vec3(1.0, 0.78, 0.6), vec3(0.72, 0.82, 1.0), h.y) * uStarColor;
  return tint * b * exp(-ang * ang / (2.0 * spread));
}

vec3 sky(vec3 dir, float fp) {
  vec3 col = uSky * uAmbient;
  if (uNebula > 0.0) {
    vec3 p = dir * uNebScale * 2.0 + uSeedOffset * 0.37;
    float f = fp * uNebScale * 2.0;
    vec4 a = noise4(p, f);
    vec4 b = noise4(p * 2.13 + a.xyz * 0.8, f * 2.13);
    vec4 c = noise4(p * 4.6 + b.xyz * 0.5, f * 4.6);
    float cloud = smoothstep(-0.15, 0.9, a.x + 0.5 * b.y + 0.25 * c.z);
    float wisp = pow(max(1.0 - abs(b.x * 1.2), 0.0), 6.0) * smoothstep(-0.3, 0.5, a.y);
    float dust = smoothstep(0.05, 0.6, c.w + 0.35 * b.w);
    vec3 tone = mix(uNeb[0], uNeb[1], smoothstep(-0.5, 0.5, a.w + 0.4 * b.w));
    col += tone * (cloud * cloud + 0.8 * wisp * cloud + 0.25 * wisp) * (1.0 - 0.75 * dust) * uNebula;
  }
  if (uStars > 0.0) {
    col += stars(dir, fp, 34.0, 40.0 * uStars, 0.0, 0.22);
    col += stars(dir, fp, 90.0, 10.0 * uStars, 17.0, 0.3);
  }
  return col;
}
#endif

/** Bending acceleration for a ray of squared angular momentum h2. */
vec3 accel(vec3 p, float h2) {
  float r2 = dot(p, p);
  return p * (-1.5 * uLensing * h2 / (r2 * r2 * sqrt(r2)));
}

/** The rest of the deflection, past radius r, of a ray leaving on a near-straight line. */
vec3 tail(vec3 p, vec3 v) {
  vec3 d = normalize(v);
  float s = dot(p, d);
  vec3 off = p - d * s;
  float b = length(off);
  if (b < 1e-6) return d;
  float r = length(p);
  float delta = (uLensing / b) * (1.0 - s * (2.0 * s * s + 3.0 * b * b) / (2.0 * r * r * r));
  return d * cos(delta) - (off / b) * sin(delta);
}

void main() {
#ifdef PROBE
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec3 x = texelFetch(uRayPos, px, 0).xyz;
  vec3 d = normalize(texelFetch(uRayDir, px, 0).xyz);
#else
  vec2 ndc = (gl_FragCoord.xy + uJitter) / uViewport * 2.0 - 1.0;
  vec2 sc = vec2(ndc.x * uViewport.x / uViewport.y, ndc.y) - 2.0 * uShift;
  vec3 x = uEye;
  vec3 d = normalize(uForward + (sc.x * uRight + sc.y * uUp) * uTanHalf);
  float pixelAngle = 2.0 * uTanHalf / uViewport.y;
  float jit = hash12(gl_FragCoord.xy + float(uFrame % 64) * vec2(17.3, 41.9));
  vec3 col = vec3(0.0);
  vec3 glow = vec3(0.0);
  float trans = 1.0;
  float path = 0.0;
#endif

  // a static observer's ray: the sideways part grows by 1/sqrt(1 - rs/r)
  float r0 = length(x);
  vec3 rh = x / r0;
  float radial = dot(d, rh);
  vec3 v = rh * radial + (d - rh * radial) * inversesqrt(1.0 - 1.0 / r0);
  vec3 L = cross(x, v);
  float h2 = dot(L, L);

  int status = 0; // 0 unfinished, 1 captured, 2 escaped
  int steps = 0;
  float rMin = r0;
  vec3 outDir = normalize(v);
  for (int i = 0; i < 4096; i++) {
    if (i >= uMaxSteps) break;
    float r = length(x);
    float dl = uStep * r / length(v);
    vec3 a1 = accel(x, h2);
    vec3 v2 = v + 0.5 * dl * a1;
    vec3 a2 = accel(x + 0.5 * dl * v, h2);
    vec3 v3 = v + 0.5 * dl * a2;
    vec3 a3 = accel(x + 0.5 * dl * v2, h2);
    vec3 v4 = v + dl * a3;
    vec3 a4 = accel(x + dl * v3, h2);
    vec3 xn = x + dl / 6.0 * (v + 2.0 * (v2 + v3) + v4);
    vec3 vn = v + dl / 6.0 * (a1 + 2.0 * (a2 + a3) + a4);
    steps = i + 1;

#ifndef PROBE
    vec3 seg = xn - x;
    float segLen = length(seg);
    // the disk: a slab |z| < H(r), sampled where the segment passes through it
    float H = max(uThick * r, 0.004);
    float z0 = x.z, z1 = xn.z;
    if (uDensity > 0.0 && min(z0, z1) < H && max(z0, z1) > -H) {
      float dz = z1 - z0;
      float tA = 0.0, tB = 1.0;
      if (abs(dz) > 1e-7) {
        float ta = (-H - z0) / dz, tb = (H - z0) / dz;
        tA = clamp(min(ta, tb), 0.0, 1.0);
        tB = clamp(max(ta, tb), 0.0, 1.0);
      }
      float inside = (tB - tA) * segLen;
      // one or two jittered samples per pass through the slab; the temporal resolve averages the rest
      int n = int(clamp(ceil(inside / (2.0 * H)), 1.0, 2.0));
      float ds = inside / float(n);
      for (int k = 0; k < 2; k++) {
        if (k >= n) break;
        float t = tA + (tB - tA) * (float(k) + fract(jit + 0.618 * float(k))) / float(n);
        vec3 p = mix(x, xn, t);
        float rr = length(p.xy);
        if (rr < uInner * 0.95 || rr > uOuter) continue;
        float fp = max(pixelAngle * (path + t * segLen), 0.02);
        vec2 st = diskAt(p.xy, fp);
        float zf = p.z / H;
        float rho = st.x * exp(-2.5 * zf * zf) / (0.8862 * H);
        float tau = uDensity * rho * ds * 0.35;
        if (tau <= 1e-5) continue;
        float g = min(shift(p, mix(v, vn, t)), 4.0);
        float heat = st.y * g;
        vec3 emit = diskRamp(heat * 0.8) * uBright * (0.3 + 1.3 * heat * heat) * g * g * g;
        float absorbed = 1.0 - exp(-tau);
        vec3 light = trans * absorbed * emit;
        col += light;
        glow += light * smoothstep(0.35, 1.1, heat);
        trans *= 1.0 - absorbed;
      }
    }
    // the orbiting body: a lensed ball of light
    if (uBody > 0.0) {
      float b = glowSegment(x, xn, uBodyPos, uBodyRadius);
      float core = glowSegment(x, xn, uBodyPos, uBodyRadius * 0.35);
      vec3 light = trans * uBodyColor * uBody * (0.6 * b + 2.5 * core) / uBodyRadius;
      col += light;
      glow += light;
    }
    // the grid: a sheet that sinks towards the hole, drawn as fine lines
    if (uGrid > 0.0) {
      float s0 = x.z + uGridDip / max(length(x.xy), 0.6);
      float s1 = xn.z + uGridDip / max(length(xn.xy), 0.6);
      if (s0 * s1 < 0.0) {
        float t = s0 / (s0 - s1);
        vec3 p = mix(x, xn, t);
        float fp = pixelAngle * (path + t * segLen) / max(abs(normalize(seg).z), 0.15);
        float w = 0.012 * uGridSpacing;
        float W = max(w, fp * 0.7);
        vec2 q = abs(fract(p.xy / uGridSpacing + 0.5) - 0.5) * uGridSpacing;
        float line = max(exp(-q.x * q.x / (W * W)), exp(-q.y * q.y / (W * W))) * w / W;
        float rho = length(p.xy);
        // fade where lines would crowd below a pixel, far out, and down the steep throat
        float fade = (1.0 - smoothstep(0.12, 0.35, fp / uGridSpacing)) * (1.0 - smoothstep(18.0, 40.0, rho)) * smoothstep(0.6, 1.4, rho * rho / max(uGridDip, 1e-3));
        col += trans * uGridColor * uGrid * line * fade;
      }
    }
    path += segLen;
#endif

    x = xn;
    v = vn;
    float r1 = length(x);
    rMin = min(rMin, r1);
    float out_ = dot(x, v);
    if (r1 < 1.0 || (r1 < 1.5 * uLensing && out_ < 0.0)) { status = 1; break; }
    if (r1 > uEscape && out_ > 0.0) { status = 2; outDir = tail(x, v); break; }
#ifndef PROBE
    if (trans < 0.004) break;
#endif
  }
  if (status == 0) outDir = normalize(v);

#ifdef PROBE
  outEnd = vec4(outDir, float(status));
  outInfo = vec4(float(steps), rMin, sqrt(h2), 0.0);
#else
  // a ray that ran out of steps far out is treated as escaped; close in, as captured
  bool open = status == 2 || (status == 0 && length(x) > 4.0);
  vec3 dir = open ? outDir : vec3(0.0);
  float fp = length(fwidth(dir));
  if (open) {
    vec3 s = sky(dir, fp) * trans;
    col += s;
    glow += s * 0.3;
  }
  // keep within half-float range and never let a NaN into the history
  col = min(col, vec3(2000.0));
  glow = min(glow, vec3(2000.0));
  if (any(isnan(col)) || any(isnan(glow))) { col = vec3(0.0); glow = vec3(0.0); }
  // alpha: how much of the pixel is the hole's shadow (for the ink finish)
  outColor = vec4(col, open ? 0.0 : trans);
  outGlow = vec4(glow, 1.0);
#endif
}`;
}

/**
 * Temporal resolve at screen resolution: the jittered trace is reconstructed
 * with a small Gaussian around each pixel, the history is clipped to the
 * spread of the new samples (so moving light leaves no ghost), and the two
 * are blended.
 */
export const RESOLVE_FS = HEADER + /* glsl */ `
uniform sampler2D uCurColor;
uniform sampler2D uCurGlow;
uniform sampler2D uHistColor;
uniform sampler2D uHistGlow;
uniform vec2 uCurSize;
uniform vec2 uOutSize;
uniform vec2 uJitter;
uniform float uBlend;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;

void main() {
  vec2 uv = gl_FragCoord.xy / uOutSize;
  vec2 pc = uv * uCurSize;
  ivec2 nearest = ivec2(floor(pc - uJitter));
  ivec2 hi = ivec2(uCurSize) - 1;
  vec3 c = vec3(0.0), g = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0);
  float wsum = 0.0, hole = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      ivec2 k = clamp(nearest + ivec2(i, j), ivec2(0), hi);
      vec2 d = pc - (vec2(nearest + ivec2(i, j)) + 0.5 + uJitter);
      float w = exp(-2.2 * dot(d, d));
      vec4 cs = texelFetch(uCurColor, k, 0);
      vec3 cc = cs.rgb;
      vec3 gg = texelFetch(uCurGlow, k, 0).rgb;
      hole += cs.a * w;
      c += cc * w;
      g += gg * w;
      wsum += w;
      // moments in a compressed range, so one bright sample does not open the clip box wide
      vec3 t = cc / (1.0 + cc);
      m1 += t;
      m2 += t * t;
    }
  }
  c /= wsum;
  g /= wsum;
  hole /= wsum;
  if (uBlend <= 0.0) {
    outColor = vec4(c, hole);
    outGlow = vec4(g, 1.0);
    return;
  }
  vec3 mean = m1 / 9.0;
  vec3 sd = sqrt(max(m2 / 9.0 - mean * mean, 0.0));
  vec3 lo = mean - 1.4 * sd, hi3 = mean + 1.4 * sd;
  ivec2 o = ivec2(gl_FragCoord.xy);
  vec4 hs = texelFetch(uHistColor, o, 0);
  vec3 hc = hs.rgb;
  vec3 hg = texelFetch(uHistGlow, o, 0).rgb;
  vec3 ht = clamp(hc / (1.0 + hc), lo, min(hi3, vec3(0.999)));
  vec3 clipped = ht / (1.0 - ht);
  vec3 scaleG = clipped / max(hc, vec3(1e-5));
  hg *= clamp(scaleG, 0.0, 1.0);
  outColor = vec4(mix(c, clipped, uBlend), mix(hole, hs.a, uBlend));
  outGlow = vec4(mix(g, hg, uBlend), 1.0);
}`;

/**
 * Into the shared finishing chain, with the chosen finish: light as it is,
 * light drawn as isophote lines, or ink on paper.
 */
export const PRESENT_FS = HEADER + /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uGlow;
uniform int uFinish;
uniform float uLines;
uniform float uExposure;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec2 uSize;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;

/** The linear colour the finish's tone curve will turn into this display value. */
vec3 untone(vec3 target) {
  float peak = max(max(target.r, target.g), target.b);
  float lin = -log(1.0 - min(peak, 0.995)) / uExposure;
  return peak > 1e-5 ? target * (lin / peak) : vec3(0.0);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 cs = texelFetch(uColor, p, 0);
  vec3 c = cs.rgb;
  float hole = cs.a;
  vec3 g = texelFetch(uGlow, p, 0).rgb;
  if (uFinish == 0) {
    outColor = vec4(c, 1.0);
    outGlow = vec4(g, 1.0);
    return;
  }
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722)) * uExposure;
  // the isophotes follow a softened copy of the light, so they trace the gas and not the sampling noise
  vec2 uv = gl_FragCoord.xy / uSize, px = 2.5 / uSize;
  float soft = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      float w = (i == 0 ? 2.0 : 1.0) * (j == 0 ? 2.0 : 1.0);
      soft += w * dot(texture(uColor, uv + vec2(i, j) * px).rgb, vec3(0.2126, 0.7152, 0.0722));
    }
  }
  soft *= uExposure / 16.0;
  float q = log2(max(soft, 1e-4)) * uLines;
  float dq = max(fwidth(q), 1e-4);
  float dist = abs(fract(q + 0.5) - 0.5) / dq;
  // lines vanish where they would crowd closer than a couple of pixels, and in the dark
  float line = (1.0 - smoothstep(0.6, 1.4, dist)) * (1.0 - smoothstep(0.25, 0.5, dq)) * smoothstep(0.004, 0.03, soft);
  if (uFinish == 1) {
    vec3 hue = c / max(max(max(c.r, c.g), c.b), 1e-5);
    vec3 thin = c * 0.22 + hue * line * 0.9 * min(1.0, lum * 6.0 + 0.2) / uExposure;
    outColor = vec4(thin, 1.0);
    outGlow = vec4(g * 0.3 + hue * line * 0.15 / uExposure, 1.0);
    return;
  }
  // ink: the light becomes the density of a wash, its isophotes drawn in a darker line
  float wash = 1.0 - exp(-1.6 * lum);
  vec3 ink = mix(uPaper, uInk, wash * 0.85);
  ink = mix(ink, uInk * 0.7, line * 0.85);
  ink = mix(ink, uInk * 0.55, clamp(hole, 0.0, 1.0));
  outColor = vec4(untone(ink), 1.0);
  outGlow = vec4(0.0, 0.0, 0.0, 1.0);
}`;
