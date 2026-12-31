import { GLSL_PRECISION as PRECISION } from '../../../gl/gl';

// Display passes. Stars are additive point sprites into half-float HDR
// buffers; a half-resolution "glow" buffer collects soft unresolved light and
// glowing gas in rgb and dust optical depth in alpha; the composite writes the
// colour and glow attachments of the shared PostChain (bloom and tone curve).

/** Colour and flux of a star, shared by the sharp and soft passes. */
const STAR_COMMON = /* glsl */ `
uniform sampler2D uPos;
uniform sampler2D uVel;
uniform sampler2D uAttr;
uniform int uWidth;
uniform mat4 uViewProj;
uniform vec3 uForward;
uniform float uFocal;      // target pixels per world unit at unit depth
uniform float uRefDepth;   // camera distance
uniform float uMaxPoint;
uniform int uColorMode;    // 0 population, 1 speed, 2 galaxy, 3 doppler
uniform vec3 uCore;
uniform vec3 uDisk;
uniform vec3 uYoung;
uniform vec3 uHot;
uniform vec3 uGalaxy[4];
uniform float uStarburst;
uniform float uSpeedRef;

struct Star { vec4 clip; vec3 color; float flux; int pop; float glow; bool visible; };

Star loadStar(int id) {
  Star s;
  ivec2 c = ivec2(id % uWidth, id / uWidth);
  vec4 p = texelFetch(uPos, c, 0);
  vec4 a = texelFetch(uAttr, c, 0);
  s.pop = int(a.x + 0.5);
  s.clip = uViewProj * vec4(p.xyz, 1.0);
  s.visible = s.clip.w > 0.05;
  s.glow = min(p.w * uStarburst, 3.0);
  s.flux = a.w;
  if (s.pop == 2) s.flux *= 0.55 + 1.4 * s.glow;
  if (uColorMode == 0) {
    if (s.pop == 0) s.color = mix(uCore, uDisk, a.y * 0.3);
    else if (s.pop == 1) s.color = mix(uDisk, uCore, a.y * 0.4);
    else s.color = mix(uYoung, uHot, clamp(s.glow * 0.5, 0.0, 1.0));
  } else if (uColorMode == 1) {
    float sp = length(texelFetch(uVel, c, 0).xyz) / uSpeedRef;
    s.color = sp < 1.0 ? mix(uCore, uDisk, sp) : mix(uDisk, uYoung, clamp(sp - 1.0, 0.0, 1.0));
  } else if (uColorMode == 2) {
    s.color = mix(uGalaxy[int(a.z + 0.5)], uHot, s.pop == 2 ? clamp(s.glow * 0.4, 0.0, 0.6) : 0.0);
  } else {
    // receding stars warm, approaching stars cool
    float los = dot(texelFetch(uVel, c, 0).xyz, uForward) / uSpeedRef;
    vec3 tint = los > 0.0 ? uCore : uYoung;
    s.color = mix(uDisk * 0.8, tint, clamp(abs(los) * 1.6, 0.0, 1.0));
  }
  return s;
}
`;

export const STAR_VS = PRECISION + STAR_COMMON + /* glsl */ `
uniform float uSize;        // sprite diameter in target pixels
uniform float uBrightness;
out vec3 vColor;

void main() {
  Star s = loadStar(gl_VertexID);
  if (s.pop == 3 || !s.visible) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0);
    return;
  }
  float near = clamp(uRefDepth / s.clip.w, 0.2, 6.0);
  float d = uSize * sqrt(near) * (0.8 + 0.35 * sqrt(min(s.flux, 6.0)));
  d = clamp(d, 1.5, uMaxPoint);
  // flux is spread over the sprite so brightness does not depend on its size
  vColor = s.color * s.flux * uBrightness * near * (uSize * uSize) / (d * d);
  gl_Position = s.clip;
  gl_PointSize = d;
}`;

export const STAR_FS = PRECISION + /* glsl */ `
uniform float uTrailDeposit;
in vec3 vColor;
layout(location = 0) out vec4 outStar;
layout(location = 1) out vec4 outTrail;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  vec3 c = vColor * exp(-r2 * 3.0) * 1.6;
  outStar = vec4(c, 0.0);
  outTrail = vec4(c * uTrailDeposit, 0.0);
}`;

/**
 * Soft light at half resolution. Every k-th star adds a broad sprite of
 * unresolved starlight; gas particles add emission where they glow and dust
 * optical depth everywhere. Sprites have a fixed world radius, so surface
 * brightness and dust depth do not change with the camera distance.
 */
export const GLOW_VS = PRECISION + STAR_COMMON + /* glsl */ `
uniform int uStride;
uniform float uDiffuse;
uniform float uDiffuseRadius;
uniform float uGasRadius;
uniform float uEmission;
uniform vec3 uEmissionColor;
uniform float uDust;
out vec4 vValue;

void main() {
  int id = gl_VertexID;
  Star s = loadStar(id);
  bool gas = s.pop == 3;
  if (!s.visible || (!gas && id % uStride != 0)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vValue = vec4(0.0);
    return;
  }
  float radius = gas ? uGasRadius : uDiffuseRadius;
  float trueD = 2.0 * radius * uFocal / s.clip.w;
  float d = clamp(trueD, 2.0, uMaxPoint);
  float cover = min(1.0, (trueD * trueD) / (d * d));
  if (gas) {
    vValue = vec4(uEmissionColor * s.glow * uEmission, uDust) * cover;
  } else {
    vValue = vec4(s.color * s.flux * uDiffuse, 0.0) * cover;
  }
  gl_Position = s.clip;
  gl_PointSize = d;
}`;

export const GLOW_FS = PRECISION + /* glsl */ `
in vec4 vValue;
out vec4 outColor;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  // smooth bump with compact support
  float w = (1.0 - r2);
  outColor = vValue * (w * w);
}`;

/** Faint stars far behind the scene, generated from the vertex id. */
export const FIELD_VS = PRECISION + /* glsl */ `
uniform mat4 uViewProj;
uniform float uBrightness;
uniform float uSize;
uniform vec3 uTintA;
uniform vec3 uTintB;
out vec3 vColor;

float hash(uint x) {
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return float(x) / 4294967295.0;
}

void main() {
  uint id = uint(gl_VertexID);
  float u = hash(id * 3u + 1u) * 2.0 - 1.0;
  float ph = hash(id * 3u + 2u) * 6.2831853;
  float t = hash(id * 3u + 3u);
  vec3 dir = vec3(sqrt(1.0 - u * u) * cos(ph), sqrt(1.0 - u * u) * sin(ph), u);
  vec4 clip = uViewProj * vec4(dir, 0.0);
  clip.z = clip.w * 0.9999;
  float b = exp(4.0 * (t - 1.0)) * (0.6 + 2.0 * step(0.985, t));
  vColor = mix(uTintA, uTintB, hash(id * 7u + 5u)) * b * uBrightness;
  gl_Position = clip;
  gl_PointSize = uSize * (0.8 + 0.6 * t);
}`;

export const FIELD_FS = PRECISION + /* glsl */ `
in vec3 vColor;
layout(location = 0) out vec4 outStar;
layout(location = 1) out vec4 outTrail;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  outStar = vec4(vColor * exp(-r2 * 3.0), 0.0);
  outTrail = vec4(0.0);
}`;

/** Dims the trail buffer by a constant factor (with blending ZERO, CONSTANT_ALPHA). */
export const SOLID_FS = PRECISION + /* glsl */ `
out vec4 outColor;
void main() { outColor = vec4(0.0); }`;

export const COMPOSITE = PRECISION + /* glsl */ `
uniform sampler2D uStars;
uniform sampler2D uTrail;
uniform sampler2D uGlow;
uniform vec2 uViewport;
uniform vec3 uBackground;
uniform vec3 uBackgroundGlow;
uniform vec3 uDustTint;
uniform float uTrailIntensity;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outBloom;

void main() {
  vec2 p = (vUv - 0.5) * vec2(uViewport.x / uViewport.y, 1.0);
  vec3 base = mix(uBackgroundGlow, uBackground, smoothstep(0.0, 0.9, length(p)));
  vec4 g = max(texture(uGlow, vUv), 0.0);
  float opacity = 1.0 - exp(-g.a);
  vec3 att = mix(vec3(1.0), uDustTint, opacity);
  vec3 stars = max(texture(uStars, vUv).rgb, 0.0) + max(texture(uTrail, vUv).rgb, 0.0) * uTrailIntensity;
  // Dust sits in the disk plane: it swallows the soft light behind it fully
  // and the resolved stars about halfway (some are in front).
  vec3 light = g.rgb * att + stars * mix(vec3(1.0), att, 0.55);
  outColor = vec4(base * mix(vec3(1.0), att, 0.5) + light, 1.0);
  outBloom = vec4(light, 1.0);
}`;
