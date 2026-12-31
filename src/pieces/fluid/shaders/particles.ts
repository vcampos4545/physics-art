import { GRID, HASH, PRECISION, SAMPLING } from './common';

export const MAX_PALETTE = 4;
export const MAX_SPAWN_POINTS = 8;

/**
 * Particle state update, one texel per particle, written with MRT:
 *   0 position (x, y, prevX, prevY) in domain units
 *   1 attributes (age, lifetime, unused, unused) in seconds
 *   2 colour (r, g, b, weight) carried for the particle's whole life
 * Living particles move with third-order Runge-Kutta through the velocity
 * field; dead ones respawn at a random place with a new colour.
 */
export const PARTICLE_UPDATE = PRECISION + GRID + SAMPLING + HASH + /* glsl */ `
uniform sampler2D uPos;
uniform sampler2D uAttr;
uniform sampler2D uColor;
uniform sampler2D uDye;
uniform sampler2D uVorticity;
uniform ivec2 uDyeSize;
uniform int uStateWidth;
uniform int uCount;
uniform float uDt;
uniform uint uFrame;
uniform float uTime;
uniform float uLifetime;
uniform float uLifeJitter;
uniform float uSpawnBias;           // 0 = uniform over the canvas, 1 = only near spawn points
uniform vec4 uSpawnPoints[${MAX_SPAWN_POINTS}];  // x, y, radius, unused
uniform int uSpawnCount;
uniform int uColorMode;             // 0 populations, 1 spatial gradient, 2 dye, 3 vorticity
uniform vec3 uPalette[${MAX_PALETTE}];
uniform int uPaletteSize;
uniform float uBrightnessJitter;
uniform float uVortScale;           // sensitivity used by colour mode 3

layout(location = 0) out vec4 oPos;
layout(location = 1) out vec4 oAttr;
layout(location = 2) out vec4 oColor;

vec2 domainSize() { return vec2(uGrid) * uH; }

vec2 velocityAt(vec2 x) { return sampleVelocity(clamp(x / uH, vec2(0.0), vec2(uGrid))); }

vec2 rk3(vec2 x, float dt) {
  vec2 k1 = velocityAt(x);
  vec2 k2 = velocityAt(x + 0.5 * dt * k1);
  vec2 k3 = velocityAt(x - dt * k1 + 2.0 * dt * k2);
  return x + dt * (k1 + 4.0 * k2 + k3) / 6.0;
}

vec3 paletteAt(float t) {
  float n = float(max(uPaletteSize - 1, 1));
  float f = clamp(t, 0.0, 1.0) * n;
  int i = int(floor(f));
  int j = min(i + 1, uPaletteSize - 1);
  return mix(uPalette[i], uPalette[j], smoothstep(0.0, 1.0, fract(f)));
}

vec3 spawnColor(int id, vec2 x, uint seed) {
  vec2 dom = domainSize();
  if (uColorMode == 1) {
    float t = 0.5 + 0.5 * sin(6.2831853 * (x.x / dom.x * 0.8 + x.y * 0.35) + uTime * 0.05);
    return paletteAt(t);
  }
  if (uColorMode == 2) {
    vec3 d = bilinear(uDye, x / dom * vec2(uDyeSize), uDyeSize).rgb;
    float m = max(max(d.r, d.g), d.b);
    vec3 hue = m > 1e-4 ? d / m : uPalette[0];
    // Take the dye's hue at full brightness wherever there is any dye.
    return mix(uPalette[0], hue * 0.9 + 0.1, smoothstep(0.004, 0.05, m));
  }
  if (uColorMode == 3) {
    float w = texelFetch(uVorticity, clamp(ivec2(x / uH), ivec2(0), uGrid - 1), 0).r * uVortScale;
    float m = 1.0 - exp(-abs(w));
    vec3 base = w >= 0.0 ? uPalette[0] : uPalette[min(1, uPaletteSize - 1)];
    return mix(base, uPalette[min(2, uPaletteSize - 1)], m * m * 0.6);
  }
  return uPalette[id % max(uPaletteSize, 1)];
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  int id = c.y * uStateWidth + c.x;
  vec4 pos = texelFetch(uPos, c, 0);
  vec4 attr = texelFetch(uAttr, c, 0);
  vec4 col = texelFetch(uColor, c, 0);
  if (id >= uCount) { oPos = pos; oAttr = vec4(0.0); oColor = vec4(0.0); return; }

  bool fresh = attr.y <= 0.0;
  float age = attr.x + uDt;
  if (fresh || age >= attr.y) {
    uint seed = pcg(uint(id) * 1973u + uFrame * 9277u + 26699u);
    vec2 dom = domainSize();
    vec2 x = rand2(seed) * dom;
    if (uSpawnCount > 0 && rand01(seed ^ 0x51ed27u) < uSpawnBias) {
      // Populations each keep their own source, so colours form separate
      // plumes that braid together instead of averaging into one tone.
      int k = uColorMode == 0
        ? (id % max(uPaletteSize, 1) + uPaletteSize * int(rand01(seed ^ 0x2545f491u) * 2.0)) % uSpawnCount
        : int(rand01(seed ^ 0x2545f491u) * float(uSpawnCount)) % uSpawnCount;
      vec4 sp = uSpawnPoints[k];
      // Box-Muller gaussian offset around the spawn point
      vec2 r = rand2(seed ^ 0x6c8e9cf5u);
      float rad = sp.z * sqrt(-2.0 * log(max(r.x, 1e-6)));
      x = sp.xy + rad * vec2(cos(6.2831853 * r.y), sin(6.2831853 * r.y));
    }
    x = clamp(x, vec2(1e-4), dom - 1e-4);
    float life = uLifetime * (1.0 + uLifeJitter * (2.0 * rand01(seed ^ 0x7f4a7c15u) - 1.0));
    life = max(life, 0.05);
    // On the very first spawn, spread ages so particles do not die in sync.
    float startAge = fresh ? rand01(seed ^ 0x1b873593u) * life : 0.0;
    vec3 rgb = spawnColor(id, x, seed);
    // Per-particle weight: with jitter most strands are faint and a few are
    // bright, which reads as depth instead of a uniform mat of lines.
    float r = rand01(seed ^ 0x85ebca6bu);
    float weight = mix(1.0, 0.08 + 0.92 * r * r, uBrightnessJitter);
    oPos = vec4(x, x);
    oAttr = vec4(startAge, life, 0.0, 0.0);
    oColor = vec4(rgb, weight);
    return;
  }
  vec2 x = rk3(pos.xy, uDt);
  x = clamp(x, vec2(1e-4), domainSize() - 1e-4);
  oPos = vec4(x, pos.xy);
  oAttr = vec4(age, attr.y, attr.zw);
  oColor = col;
}`;

/**
 * Draws every particle's latest step as a short anti-aliased segment into the
 * trail buffer. With butt ends consecutive segments tile the path without
 * overlap, so brightness follows path length rather than time spent in place;
 * round caps turn slow particles into soft dots for cloud-like styles.
 */
export const PARTICLE_DRAW_VS = PRECISION + /* glsl */ `
uniform sampler2D uPos;
uniform sampler2D uAttr;
uniform sampler2D uColor;
uniform int uStateWidth;
uniform vec2 uDomain;      // domain size (w, h) in domain units
uniform vec2 uViewport;    // target size in pixels
uniform float uHalfWidth;  // pixels
uniform float uRoundCaps;
uniform float uMaxSegment; // pixels; longer jumps are hidden
out vec2 vPix;
flat out vec2 vA;
flat out vec2 vB;
flat out vec4 vColor;

void main() {
  int id = gl_InstanceID;
  ivec2 c = ivec2(id % uStateWidth, id / uStateWidth);
  vec4 pos = texelFetch(uPos, c, 0);
  vec4 attr = texelFetch(uAttr, c, 0);
  vec4 col = texelFetch(uColor, c, 0);
  vec2 A = pos.zw / uDomain * uViewport;
  vec2 B = pos.xy / uDomain * uViewport;
  vec2 d = B - A;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  float R = uHalfWidth + 1.0;
  int v = gl_VertexID;
  // two triangles: (0,1,2) (2,1,3) over corners s in {0,1}, t in {-1,1}
  int corner = v < 3 ? v : (v == 3 ? 2 : (v == 4 ? 1 : 3));
  float s = float(corner & 1);
  float t = (corner & 2) == 0 ? -1.0 : 1.0;
  float ext = R * uRoundCaps;
  vec2 P = mix(A - dir * ext, B + dir * ext, s) + n * t * R;

  float age = attr.x, life = attr.y;
  float fade = min(0.2 * life, 0.6);
  float alpha = smoothstep(0.0, fade, age) * (1.0 - smoothstep(life - fade, life, age));
  if (life <= 0.0 || len > uMaxSegment) alpha = 0.0;
  vColor = vec4(col.rgb, col.a * alpha);
  vPix = P;
  vA = A;
  vB = B;
  gl_Position = vec4(P / uViewport * 2.0 - 1.0, 0.0, 1.0);
}`;

export const PARTICLE_DRAW_FS = PRECISION + /* glsl */ `
uniform float uHalfWidth;
uniform float uSoftness;
uniform float uRoundCaps;
uniform float uOpacity;
in vec2 vPix;
flat in vec2 vA;
flat in vec2 vB;
flat in vec4 vColor;
out vec4 outColor;

void main() {
  if (vColor.a <= 0.0) discard;
  vec2 ab = vB - vA;
  float l2 = dot(ab, ab);
  float h = l2 > 1e-8 ? dot(vPix - vA, ab) / l2 : 0.0;
  float dist;
  if (uRoundCaps > 0.5) {
    dist = length(vPix - vA - ab * clamp(h, 0.0, 1.0));
  } else {
    if (l2 <= 1e-8) discard;
    dist = abs(dot(vPix - vA, vec2(-ab.y, ab.x))) / sqrt(l2);
  }
  // Sub-pixel lines keep a one-pixel footprint and lose intensity instead.
  float w = max(uHalfWidth, 0.5);
  float thin = uHalfWidth / w;
  float crisp = clamp(w + 0.5 - dist, 0.0, 1.0);
  float soft = exp(-2.5 * (dist * dist) / (w * w + 0.25));
  float cover = mix(crisp, soft, uSoftness) * thin;
  float a = cover * vColor.a * uOpacity;
  if (a <= 0.0) discard;
  outColor = vec4(vColor.rgb * a, a);
}`;

/**
 * Trail persistence: exponential fade of the accumulation buffer, a small
 * floor so faint residue clears to true black, and optional drift that
 * carries old trails along with the flow. Drift resamples with a clamped
 * Catmull-Rom filter, which keeps strands sharp over many frames where
 * repeated bilinear lookups would smear them.
 */
export const TRAIL_FADE = PRECISION + GRID + /* glsl */ `
uniform sampler2D uTrail;
uniform vec2 uViewport;
uniform float uFade;
uniform float uFloor;
uniform float uDrift;   // 0 = static canvas, 1 = trails move with the fluid
uniform float uDt;
out vec4 outColor;

vec4 tap(ivec2 c) { return texelFetch(uTrail, clamp(c, ivec2(0), ivec2(uViewport) - 1), 0); }

vec4 catmullRom(vec2 p) {
  vec2 q = p - 0.5;
  ivec2 i = ivec2(floor(q));
  vec2 f = q - floor(q);
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec4 wx = vec4(w0.x, w1.x, w2.x, w3.x), wy = vec4(w0.y, w1.y, w2.y, w3.y);
  vec4 acc = vec4(0.0);
  for (int y = 0; y < 4; y++) {
    vec4 row = vec4(0.0);
    for (int x = 0; x < 4; x++) row += wx[x] * tap(i + ivec2(x - 1, y - 1));
    acc += wy[y] * row;
  }
  vec4 a = tap(i), b = tap(i + ivec2(1, 0)), c = tap(i + ivec2(0, 1)), d = tap(i + ivec2(1, 1));
  return clamp(acc, min(min(a, b), min(c, d)), max(max(a, b), max(c, d)));
}

void main() {
  vec4 c;
  if (uDrift > 0.0) {
    vec2 uv = gl_FragCoord.xy / uViewport;
    vec2 vel = sampleVelocity(uv * vec2(uGrid));
    vec2 back = uv - uDrift * uDt * vel / (vec2(uGrid) * uH);
    c = catmullRom(back * uViewport);
  } else {
    c = texelFetch(uTrail, ivec2(gl_FragCoord.xy), 0);
  }
  outColor = max(c * uFade - uFloor, vec4(0.0));
}`;
