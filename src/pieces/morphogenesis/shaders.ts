// GLSL for the morphogenesis piece. The state texture holds, per cell:
// r = u (substrate), g = v (activator), b = age of the tissue in time units,
// a = a running mean of |dv/dt|. The params texture holds feed, kill, a
// diffusion multiplier and the flow angle. The edges of the grid are closed
// (no flux), so the pattern meets the frame the way it meets a wall.

import { GLSL_PRECISION as PRECISION } from '../../gl/gl';
import { CLEARING_KILL, FEED_SPAN, KILL_SPAN, MAX_SEEDS } from './model';

/** Seeded Perlin noise from the shared permutation table (src/lib/noise.ts). */
const NOISE = /* glsl */ `
precision highp usampler2D;
uniform usampler2D uPerm;
int perm(int i) { return int(texelFetch(uPerm, ivec2(i & 511, 0), 0).r); }
float grad(int h, vec3 p) {
  int k = h & 15;
  float u = k < 8 ? p.x : p.y;
  float v = k < 4 ? p.y : (k == 12 || k == 14 ? p.x : p.z);
  return ((k & 1) == 0 ? u : -u) + ((k & 2) == 0 ? v : -v);
}
float noise(vec3 p) {
  vec3 f = floor(p);
  ivec3 c = ivec3(f) & 255;
  p -= f;
  vec3 w = p * p * p * (p * (p * 6.0 - 15.0) + 10.0);
  int A = perm(c.x) + c.y, AA = perm(A) + c.z, AB = perm(A + 1) + c.z;
  int B = perm(c.x + 1) + c.y, BA = perm(B) + c.z, BB = perm(B + 1) + c.z;
  return mix(
    mix(mix(grad(perm(AA), p), grad(perm(BA), p - vec3(1, 0, 0)), w.x),
        mix(grad(perm(AB), p - vec3(0, 1, 0)), grad(perm(BB), p - vec3(1, 1, 0)), w.x), w.y),
    mix(mix(grad(perm(AA + 1), p - vec3(0, 0, 1)), grad(perm(BA + 1), p - vec3(1, 0, 1)), w.x),
        mix(grad(perm(AB + 1), p - vec3(0, 1, 1)), grad(perm(BB + 1), p - vec3(1, 1, 1)), w.x), w.y),
    w.z);
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
`;

/**
 * Feed, kill, diffusion multiplier and flow angle for every cell, once a
 * frame. Feed sweeps along the saddle-node line so that the regions stay in
 * the pattern-forming band while they turn from one tissue into another.
 */
export const PARAMS_FS = PRECISION + NOISE + /* glsl */ `
uniform vec2 uGrid;
uniform float uFeed, uKill, uSlope, uVariation, uKillOffset;
uniform float uPatch, uZ;            // region size in cells, noise time
uniform float uScaleVariation;
uniform float uClearings;           // share of the canvas too harsh for tissue
uniform int uFlow;                    // 0 curl, 1 whorl, 2 parallel
uniform float uFlowSize, uFlowZ;
uniform vec3 uOffset[5];              // noise offsets per field
out vec4 outColor;

float fbm(vec2 p, float z, vec3 o) {
  return 0.72 * noise(vec3(p, z) + o) + 0.28 * noise(vec3(2.03 * p, 1.7 * z) + o.zxy);
}

void main() {
  vec2 c = gl_FragCoord.xy;
  vec2 q = c / uPatch;
  float n1 = clamp(1.6 * fbm(q, uZ, uOffset[0]), -1.0, 1.0);
  float n2 = clamp(1.6 * noise(vec3(q * 1.4, uZ * 1.3) + uOffset[1]), -1.0, 1.0);
  float n3 = clamp(1.5 * noise(vec3(q * 0.7, uZ * 0.8) + uOffset[2]), -1.0, 1.0);
  float feed = clamp(uFeed + uVariation * ${FEED_SPAN.toFixed(4)} * n1, 0.004, 0.1);
  float kill = uKill + uSlope * (feed - uFeed) + uVariation * ${KILL_SPAN.toFixed(5)} * n2 + uKillOffset;
  // clearings: drifting regions where the kill rate rises until the tissue
  // dies back; it grows in again behind them
  float n4 = noise(vec3(q * 0.8, uZ * 1.2) + uOffset[4]);
  float th = mix(0.9, -0.35, uClearings);
  kill += ${CLEARING_KILL.toFixed(4)} * smoothstep(th, th + 0.3, n4) * step(0.001, uClearings);
  float m = exp2(-2.0 * uScaleVariation * (0.5 + 0.5 * n3));

  float angle;
  vec2 f = c / uFlowSize;
  if (uFlow == 0) {
    float e = 0.05;
    float p0 = noise(vec3(f, uFlowZ) + uOffset[3]);
    float px = noise(vec3(f + vec2(e, 0.0), uFlowZ) + uOffset[3]);
    float py = noise(vec3(f + vec2(0.0, e), uFlowZ) + uOffset[3]);
    vec2 g = vec2(px - p0, py - p0);
    angle = atan(-g.x, g.y);
  } else if (uFlow == 1) {
    // concentric circles around a few drifting centres: fingerprint whorls
    vec2 sum = vec2(0.0);
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      vec2 centre = uGrid * (0.5 + 0.42 * vec2(noise(vec3(fi * 3.1, uFlowZ * 0.5, 1.5) + uOffset[3]),
                                               noise(vec3(fi * 3.1 + 7.3, uFlowZ * 0.5, 4.5) + uOffset[3])) * 2.0);
      vec2 d = c - centre;
      float w = exp(-dot(d, d) / (uFlowSize * uFlowSize));
      sum += w * vec2(-d.y, d.x) / (length(d) + 1.0);
    }
    sum += 1e-3 * vec2(1.0, 0.3);
    angle = atan(sum.y, sum.x);
  } else {
    angle = 6.283185 * uFlowZ * 0.25 + 0.9 * noise(vec3(f * 0.5, uFlowZ) + uOffset[3]);
  }
  outColor = vec4(feed, kill, m, angle);
}`;

/** One explicit Euler step of Gray-Scott with anisotropic diffusion. */
export const STEP_FS = PRECISION + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uParams;
uniform float uDu, uDv, uDt, uAniso;
out vec4 outColor;

float tent(vec2 d) { return max(0.0, 1.0 - abs(d.x)) * max(0.0, 1.0 - abs(d.y)); }

void main() {
  ivec2 size = textureSize(uState, 0);
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 me = texelFetch(uState, c, 0);
  vec4 par = texelFetch(uParams, c, 0);
  vec2 t = vec2(cos(par.w), sin(par.w));
  // both operators are sums of weighted differences from the centre, so a
  // uniform field gives exactly zero
  vec2 iso = vec2(0.0);
  vec2 along = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      if (i == 0 && j == 0) continue;
      vec2 d = texelFetch(uState, clamp(c + ivec2(i, j), ivec2(0), size - 1), 0).xy - me.xy;
      vec2 o = vec2(i, j);
      iso += ((i == 0 || j == 0) ? 0.2 : 0.05) * d;
      // second difference along the flow: bilinear samples at +t and -t
      along += (tent(t - o) + tent(-t - o)) * d;
    }
  }
  vec2 lap = mix(iso, 0.6 * along, uAniso) * par.z;
  float u = me.x, v = me.y;
  float uvv = u * v * v;
  float du = uDu * lap.x - uvv + par.x * (1.0 - u);
  float dv = uDv * lap.y + uvv - (par.x + par.y) * v;
  float nu = clamp(u + uDt * du, 0.0, 1.0);
  float nv = clamp(v + uDt * dv, 0.0, 1.0);
  float tissue = smoothstep(0.03, 0.08, nv);
  float age = mix(me.z * exp(-uDt / 600.0), me.z + uDt, tissue);
  float rate = abs(nv - v) / max(uDt, 1e-6);
  float act = mix(me.w, rate, 1.0 - exp(-uDt / 400.0));
  outColor = vec4(nu, nv, min(age, 1e6), act);
}`;

/** The starting state: empty substrate, then the seeds. */
export const SEED_FS = PRECISION + NOISE + /* glsl */ `
uniform vec2 uGrid;
uniform int uMode;                    // 0 seeds, 1 ring, 2 scatter, 3 field, 4 add seeds only
uniform sampler2D uState;             // for mode 4
uniform vec4 uSeeds[${MAX_SEEDS}];    // x, y, radius, unused
uniform int uSeedCount;
uniform float uSalt;
out vec4 outColor;

void main() {
  vec2 c = gl_FragCoord.xy;
  vec4 s = uMode == 4 ? texelFetch(uState, ivec2(c), 0) : vec4(1.0, 0.0, 0.0, 0.0);
  float amount = 0.0;
  for (int i = 0; i < ${MAX_SEEDS}; i++) {
    if (i >= uSeedCount) break;
    vec2 d = c - uSeeds[i].xy;
    amount = max(amount, 1.0 - smoothstep(uSeeds[i].z - 1.0, uSeeds[i].z + 1.0, length(d)));
  }
  if (uMode == 1) {
    float r = length(c - 0.5 * uGrid);
    float R = 0.22 * min(uGrid.x, uGrid.y);
    float wobble = 3.0 * noise(vec3(c / 18.0, uSalt));
    amount = max(amount, 1.0 - smoothstep(2.0, 3.5, abs(r - R - wobble)));
  } else if (uMode == 3) {
    amount = smoothstep(0.35, 0.5, noise(vec3(c / 9.0, uSalt))) * smoothstep(-0.1, 0.3, noise(vec3(c / 60.0, uSalt + 3.0)));
  }
  float jitter = hash(c + uSalt * 17.0);
  if (amount > 0.0) {
    s.x = mix(s.x, 0.5, amount);
    s.y = max(s.y, amount * (0.22 + 0.06 * jitter));
  }
  outColor = s;
}`;

/** The pointer: seed, disturb or erase along the segment it moved through. */
export const BRUSH_FS = PRECISION + NOISE + /* glsl */ `
uniform sampler2D uState;
uniform vec2 uGrid;
uniform vec2 uFrom, uTo;              // grid cells
uniform float uRadius;
uniform int uBrush;                    // 0 seed, 1 disturb, 2 erase
uniform float uSalt;
out vec4 outColor;

void main() {
  vec2 c = gl_FragCoord.xy;
  vec4 s = texelFetch(uState, ivec2(c), 0);
  vec2 ab = uTo - uFrom;
  vec2 d = c - uFrom;
  float h = clamp(dot(d, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  float dist = length(d - ab * h);
  float w = 1.0 - smoothstep(0.55 * uRadius, uRadius, dist);
  if (w > 0.0) {
    float n = noise(vec3(c / 3.0, uSalt));
    if (uBrush == 0) {
      float speck = smoothstep(0.05, 0.3, n) * w;
      s.x = mix(s.x, 0.5, speck);
      s.y = max(s.y, speck * 0.25);
    } else if (uBrush == 1) {
      s.x = clamp(s.x + 0.25 * w * n, 0.0, 1.0);
      s.y = clamp(s.y * (1.0 - 0.6 * w * max(n, 0.0)) + 0.12 * w * max(-n, 0.0), 0.0, 1.0);
    } else {
      s.x = mix(s.x, 1.0, w);
      s.y = mix(s.y, 0.0, w);
      s.z *= 1.0 - w;
    }
  }
  outColor = s;
}`;

/** Copy an old state onto a new grid, bilinearly, keeping the canvas position. */
export const RESAMPLE_FS = PRECISION + /* glsl */ `
uniform sampler2D uState;
uniform vec2 uGrid;                   // new grid
out vec4 outColor;

void main() {
  ivec2 size = textureSize(uState, 0);
  vec2 p = gl_FragCoord.xy / uGrid * vec2(size) - 0.5;
  vec2 f = fract(p);
  ivec2 i = ivec2(floor(p));
  ivec2 hi = size - 1;
  vec4 a = texelFetch(uState, clamp(i, ivec2(0), hi), 0);
  vec4 b = texelFetch(uState, clamp(i + ivec2(1, 0), ivec2(0), hi), 0);
  vec4 c = texelFetch(uState, clamp(i + ivec2(0, 1), ivec2(0), hi), 0);
  vec4 d = texelFetch(uState, clamp(i + ivec2(1, 1), ivec2(0), hi), 0);
  outColor = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}`;

/** Block means for the whole-canvas measurement: v, v², tissue share, rate of change. */
export const REDUCE_FS = PRECISION + /* glsl */ `
uniform sampler2D uState;
uniform int uBlock;
out vec4 outColor;

void main() {
  ivec2 size = textureSize(uState, 0);
  ivec2 o = ivec2(gl_FragCoord.xy) * uBlock;
  vec4 sum = vec4(0.0);
  float n = 0.0;
  for (int j = 0; j < 32; j++) {
    if (j >= uBlock) break;
    for (int i = 0; i < 32; i++) {
      if (i >= uBlock) break;
      ivec2 q = o + ivec2(i, j);
      if (q.x >= size.x || q.y >= size.y) continue;
      vec4 s = texelFetch(uState, q, 0);
      sum += vec4(s.y, s.y * s.y, step(0.12, s.y), s.w);
      n += 1.0;
    }
  }
  outColor = n > 0.0 ? vec4(sum.xyz / n, sum.w / n) : vec4(0.0);
}`;

/**
 * The surface, at grid resolution: a lightly smoothed height, its gradient,
 * and the colour coordinate, ready to be filtered up to the canvas.
 */
export const SURFACE_FS = PRECISION + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uParams;
uniform int uColorBy;                 // 0 age, 1 change, 2 depth, 3 tissue
uniform vec2 uFeedRange;
out vec4 outColor;

void main() {
  ivec2 size = textureSize(uState, 0);
  ivec2 c = ivec2(gl_FragCoord.xy);
  float h[9];
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++)
      h[(j + 1) * 3 + i + 1] = texelFetch(uState, clamp(c + ivec2(i, j), ivec2(0), size - 1), 0).y;
  float height = 0.25 * h[4] + 0.125 * (h[1] + h[3] + h[5] + h[7]) + 0.0625 * (h[0] + h[2] + h[6] + h[8]);
  // Sobel gradient, per cell
  float gx = ((h[2] + 2.0 * h[5] + h[8]) - (h[0] + 2.0 * h[3] + h[6])) / 8.0;
  float gy = ((h[6] + 2.0 * h[7] + h[8]) - (h[0] + 2.0 * h[1] + h[2])) / 8.0;
  vec4 me = texelFetch(uState, c, 0);
  float k;
  if (uColorBy == 0) k = exp(-me.z / 12000.0);
  else if (uColorBy == 1) k = 1.0 - exp(-me.w * 1500.0);
  else if (uColorBy == 2) k = 1.0 - smoothstep(0.1, 0.42, height);
  else k = clamp((texelFetch(uParams, c, 0).x - uFeedRange.x) / (uFeedRange.y - uFeedRange.x), 0.0, 1.0);
  outColor = vec4(height, gx, gy, k);
}`;

/**
 * The material, at canvas resolution: a relief lit from the side, with cast
 * shadows, a soft specular, translucency through the thin parts and a thin
 * luminous contour along the tissue's edge.
 */
export const MATERIAL_FS = PRECISION + /* glsl */ `
uniform sampler2D uSurface;
uniform vec2 uGrid;                   // grid size, cells
uniform float uCellPx;                // canvas pixels per cell
uniform vec3 uLight;                  // towards the light
uniform float uRelief, uSpecular, uFill;
uniform float uShine, uSheen, uWrap, uClear, uTranslucency;
uniform vec3 uGround, uEdge, uSheenColor;
uniform vec3 uRamp[3];
uniform float uEdges, uEdgeLevel, uDepth;
uniform float uFade;
uniform float uPixel;                 // canvas pixels per CSS pixel
in vec2 vUv;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;

vec3 ramp(float k) {
  return k < 0.5 ? mix(uRamp[0], uRamp[1], k * 2.0) : mix(uRamp[1], uRamp[2], k * 2.0 - 1.0);
}

// Cubic B-spline filtering from four bilinear taps, so the relief and its
// highlights stay smooth however far the grid is magnified.
vec4 smoothSample(vec2 uv) {
  vec2 p = uv * uGrid - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / uGrid;
  vec2 h1 = (i + 1.5 + w3 / g1) / uGrid;
  return g0.y * (g0.x * texture(uSurface, vec2(h0.x, h0.y)) + g1.x * texture(uSurface, vec2(h1.x, h0.y)))
       + g1.y * (g0.x * texture(uSurface, vec2(h0.x, h1.y)) + g1.x * texture(uSurface, vec2(h1.x, h1.y)));
}

void main() {
  vec4 s = smoothSample(vUv);
  float h = s.x;
  vec2 g = s.yz;                      // per cell
  float H = smoothstep(0.02, 0.4, h);
  float cover = smoothstep(0.05, 0.17, h);

  // relief: height in cells is relief * 10 * v
  float lift = uRelief * 10.0;
  vec3 n = normalize(vec3(-lift * g, 1.0));
  vec3 L = uLight;
  vec3 V = vec3(0.0, 0.0, 1.0);

  // soft cast shadow: march towards the light over the height field
  float shadow = 1.0;
  vec2 dir = normalize(L.xy + 1e-5) / uGrid;
  float slope = L.z / max(length(L.xy), 1e-3);
  float here = lift * h;
  for (int i = 1; i <= 7; i++) {
    float d = float(i * i) * 0.45;
    float other = lift * texture(uSurface, vUv + dir * d).x;
    shadow = min(shadow, 1.0 - 0.8 * smoothstep(0.0, 1.2 + 0.15 * d, other - here - d * slope));
  }

  float ndl = dot(n, L);
  float diffuse = max((ndl + uWrap) / (1.0 + uWrap), 0.0);
  vec3 Lf = normalize(vec3(-L.xy, 0.8));
  float fill = uFill * max(dot(n, Lf), 0.0);
  vec3 Hh = normalize(L + V);
  float fres = 0.04 + 0.96 * pow(1.0 - max(n.z, 0.0), 5.0);
  float spec = uSheen * pow(max(dot(n, Hh), 0.0), uShine) * (uShine + 8.0) / 48.0;
  spec = uSpecular * (spec + uClear * fres * 0.5);

  vec3 albedo = ramp(s.w);
  // thick tissue is a deeper, more saturated version of its colour (light
  // travels further through it); the thin margins stay light
  vec3 deep = albedo * albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 1e-3);
  vec3 body = mix(albedo, deep, uDepth * H * 0.8);
  // light scattered through the thin margin, strongest facing away from the light
  float thin = cover * (1.0 - H) * (0.35 + 0.65 * max(dot(-n.xy, L.xy) / max(length(L.xy), 1e-3), 0.0));
  vec3 through = uTranslucency * uDepth * thin * 0.6 * mix(albedo, uRamp[2], 0.6);

  vec3 lit = body * (0.035 + 1.3 * diffuse * shadow + fill) + through;
  // the ground: dark, a little lit, darkened under nearby tissue
  vec2 r = 4.0 / uGrid;
  float around = texture(uSurface, vUv + vec2(r.x, r.y)).x + texture(uSurface, vUv + vec2(-r.x, r.y)).x
               + texture(uSurface, vUv + vec2(r.x, -r.y)).x + texture(uSurface, vUv - r).x;
  float occl = smoothstep(0.0, 0.9, around);
  vec3 ground = uGround * (0.7 + 0.6 * shadow) * (1.0 - 0.55 * occl);
  float opacity = cover * mix(1.0, 0.35 + 0.65 * H, min(uTranslucency * uDepth, 1.0));
  vec3 col = mix(ground, lit, opacity) + uSheenColor * spec * shadow * cover;

  // contour: distance to the level set in canvas pixels, from the gradient
  float level = uEdgeLevel * 0.45;
  float gradPx = length(g) / uCellPx;
  float dist = abs(h - level) / max(gradPx, 1e-5);
  float width = 0.6 * uPixel;
  float line = exp(-dist * dist / (width * width)) * smoothstep(0.002, 0.01, length(g));
  float young = mix(0.5, 1.5, s.w);
  vec3 edge = uEdge * uEdges * line * young * (0.6 + 0.4 * shadow);
  col += edge;

  col *= uFade;
  outColor = vec4(col, 1.0);
  outGlow = vec4((edge * 0.25 + uSheenColor * spec * shadow * cover * 0.15) * uFade, 1.0);
}`;

