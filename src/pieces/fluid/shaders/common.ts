// GLSL shared by the solver, particle and display passes.
//
// Grid layout (MAC / staggered). The domain is nx * ny square cells of size
// h = 1 / ny in domain units, so the domain spans [0, nx*h] x [0, 1].
// Positions inside shaders are in *cell units* (one unit per cell) unless a
// name says otherwise. Cell (i, j) has its centre at (i + 0.5, j + 0.5).
//
// The velocity texture is nx x ny, RG:
//   R of texel (i, j) = u on the vertical face at   (i,       j + 0.5)
//   G of texel (i, j) = v on the horizontal face at (i + 0.5, j      )
// Faces on the walls (i == 0 or i == nx for u, j == 0 or j == ny for v) carry
// no flow (free-slip walls); the faces at i == nx and j == ny are implicit.
// Velocities are stored in domain units per second.

export const PRECISION = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export const GRID = /* glsl */ `
uniform sampler2D uVelocity;
uniform ivec2 uGrid;   // nx, ny
uniform float uH;      // cell size in domain units

float fetchU(ivec2 c) {
  if (c.x <= 0 || c.x >= uGrid.x) return 0.0;
  c.y = clamp(c.y, 0, uGrid.y - 1);
  return texelFetch(uVelocity, c, 0).r;
}

float fetchV(ivec2 c) {
  if (c.y <= 0 || c.y >= uGrid.y) return 0.0;
  c.x = clamp(c.x, 0, uGrid.x - 1);
  return texelFetch(uVelocity, c, 0).g;
}

// Bilinear interpolation of the staggered components at a point in cell units.
float sampleU(vec2 p) {
  vec2 q = p - vec2(0.0, 0.5);
  vec2 f = fract(q);
  ivec2 i = ivec2(floor(q));
  float a = fetchU(i), b = fetchU(i + ivec2(1, 0));
  float c = fetchU(i + ivec2(0, 1)), d = fetchU(i + ivec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float sampleV(vec2 p) {
  vec2 q = p - vec2(0.5, 0.0);
  vec2 f = fract(q);
  ivec2 i = ivec2(floor(q));
  float a = fetchV(i), b = fetchV(i + ivec2(1, 0));
  float c = fetchV(i + ivec2(0, 1)), d = fetchV(i + ivec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec2 sampleVelocity(vec2 p) { return vec2(sampleU(p), sampleV(p)); }

vec2 clampToDomain(vec2 p) { return clamp(p, vec2(0.0), vec2(uGrid)); }

// Departure point of the characteristic through p over time dt
// (second-order midpoint rule), in cell units.
vec2 traceBack(vec2 p, float dt) {
  float k = dt / uH;
  vec2 mid = clampToDomain(p - 0.5 * k * sampleVelocity(p));
  return clampToDomain(p - k * sampleVelocity(mid));
}

// Cell-centred vorticity omega = dv/dx - du/dy, from the four corner values
// that the staggered layout gives exactly.
float cornerVorticity(ivec2 c) {
  return (fetchV(c) - fetchV(c - ivec2(1, 0)) - fetchU(c) + fetchU(c - ivec2(0, 1))) / uH;
}
`;

/** Bilinear / bicubic texelFetch sampling of an arbitrary float texture. */
export const SAMPLING = /* glsl */ `
vec4 fetchClamped(sampler2D s, ivec2 c, ivec2 size) {
  return texelFetch(s, clamp(c, ivec2(0), size - 1), 0);
}

// p is in texel units, texel centres at k + 0.5.
vec4 bilinear(sampler2D s, vec2 p, ivec2 size) {
  vec2 q = p - 0.5;
  vec2 f = fract(q);
  ivec2 i = ivec2(floor(q));
  vec4 a = fetchClamped(s, i, size), b = fetchClamped(s, i + ivec2(1, 0), size);
  vec4 c = fetchClamped(s, i + ivec2(0, 1), size), d = fetchClamped(s, i + ivec2(1, 1), size);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Min and max of the four texels a bilinear lookup at p would blend; used to
// limit MacCormack corrections so they never create new extrema.
void bilinearBounds(sampler2D s, vec2 p, ivec2 size, out vec4 lo, out vec4 hi) {
  ivec2 i = ivec2(floor(p - 0.5));
  vec4 a = fetchClamped(s, i, size), b = fetchClamped(s, i + ivec2(1, 0), size);
  vec4 c = fetchClamped(s, i + ivec2(0, 1), size), d = fetchClamped(s, i + ivec2(1, 1), size);
  lo = min(min(a, b), min(c, d));
  hi = max(max(a, b), max(c, d));
}

// Smooth cubic B-spline reconstruction (C2), for display of coarse fields.
vec4 bspline(sampler2D s, vec2 p, ivec2 size) {
  vec2 q = p - 0.5;
  vec2 f = fract(q);
  ivec2 i = ivec2(floor(q));
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec4 wx = vec4(w0.x, w1.x, w2.x, w3.x);
  vec4 wy = vec4(w0.y, w1.y, w2.y, w3.y);
  vec4 acc = vec4(0.0);
  for (int y = 0; y < 4; y++) {
    vec4 row = vec4(0.0);
    for (int x = 0; x < 4; x++) {
      row += wx[x] * fetchClamped(s, i + ivec2(x - 1, y - 1), size);
    }
    acc += wy[y] * row;
  }
  return acc;
}
`;

export const HASH = /* glsl */ `
// Integer hash (PCG-style); stable across GPUs.
uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float rand01(uint v) { return float(pcg(v)) / 4294967295.0; }
vec2 rand2(uint v) { return vec2(rand01(v), rand01(v ^ 0x9e3779b9u)); }
`;
