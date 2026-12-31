import { GLSL_PRECISION as PRECISION } from '../../../gl/gl';

// N-body passes. State lives in RGBA32F textures, one texel per star, in rows
// of uWidth texels; the first uSources texels are the massive sources.
//
//   pos  = (x, y, z, glow)         glow: brightness of recent compression
//   vel  = (vx, vy, vz, meanLogRho) smoothed log of the local source density
//   attr = (population, random, galaxy, brightness), static
//
// Halos live in a uHaloCount x 1 texture pair: pos (xyz, unused), vel.
// Halo parameters are uniforms: (haloMass, haloScale, bulgeMass, bulgeScale).
//
// One leapfrog step (drift-kick-drift) is two passes:
//   DRIFT:  x_half = x + v dt/2                      (stars and halos)
//   KICK:   a = a(x_half); v += a dt; x = x_half + v dt/2
// The formulas match model.ts exactly.
//
// The kick passes loop over every source. Between the passes the sources'
// half-step positions are copied on the GPU (readPixels into a pixel-pack
// buffer) into uniform buffers, so the loop reads them from constant memory:
// every fragment reads the same source at the same time, which uniform
// buffers serve far faster than texture fetches. A block holds `chunk`
// sources; the shaders are generated for a fixed number of blocks.


export const DRIFT = PRECISION + /* glsl */ `
uniform sampler2D uPos;
uniform sampler2D uVel;
uniform float uHalfDt;
out vec4 outPos;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 p = texelFetch(uPos, c, 0);
  outPos = vec4(p.xyz + texelFetch(uVel, c, 0).xyz * uHalfDt, p.w);
}`;

const HALOS = /* glsl */ `
#define MAX_HALOS 4
uniform sampler2D uHaloPos;
uniform sampler2D uHaloVel;
uniform vec4 uHalo[MAX_HALOS];
uniform int uHaloCount;

// g(r) with a(star) = -d * g(r), d = star - halo centre
float haloFactor(float r2, vec4 h) {
  float r = sqrt(r2 + 1e-8);
  float a = r + h.y, b = r + h.w;
  return h.x / (a * a * r) + h.z / (b * b * r);
}
`;

function sourceDecls(chunk: number, blocks: number): string {
  let out = `
uniform int uSources;
uniform int uWidth;
uniform float uSourceMass;
uniform float uEps2;
`;
  for (let b = 0; b < blocks; b++) out += `layout(std140) uniform Sources${b} { vec4 uSrc${b}[${chunk}]; };\n`;
  return out;
}

/** GLSL that runs a body for every source, with src its position and sid its index. */
function forEachSource(body: string, chunk: number, blocks: number): string {
  let out = '';
  for (let b = 0; b < blocks; b++) {
    out += `
  {
    int n = min(uSources - ${b * chunk}, ${chunk});
    for (int i = 0; i < n; i++) {
      vec3 src = uSrc${b}[i].xyz;
      int sid = ${b * chunk} + i;
      ${body}
    }
  }`;
  }
  return out;
}

export const kickStars = (chunk: number, blocks: number) => PRECISION + HALOS + sourceDecls(chunk, blocks) + /* glsl */ `
uniform sampler2D uPos;   // half-step positions
uniform sampler2D uVel;
uniform sampler2D uAttr;
uniform float uDt;
uniform float uInvKernel2;   // 1 / h^2 of the density kernel
uniform float uGlowDecay;    // exp(-dt / tau_glow)
uniform float uMeanRate;     // dt / tau_mean
uniform float uGlowGain;
uniform float uGasDrag;      // rate at which gas relaxes to the local flow, per time unit
uniform vec4 uDragByPop;     // share of that drag per population (bulge, disk, young, gas)
layout(location = 0) out vec4 outPos;
layout(location = 1) out vec4 outVel;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 p = texelFetch(uPos, c, 0);
  vec4 v = texelFetch(uVel, c, 0);
  int id = c.y * uWidth + c.x;
  int pop = int(texelFetch(uAttr, c, 0).x + 0.5);
  // Sources are collisionless; only massless gas and young-star tracers feel the drag.
  float drag = id < uSources ? 0.0 : uGasDrag * uDragByPop[pop];
  vec3 x = p.xyz;
  vec3 acc = vec3(0.0);
  vec3 flow = vec3(0.0);
  float rho = 0.0;
  // Only young stars and gas use the local density (for their glow and drag);
  // populations are stored in contiguous runs, so this branch is coherent.
  if (pop >= 2) {
    ${forEachSource(`
      vec3 d = src - x;
      float r2 = dot(d, d);
      float inv = inversesqrt(r2 + uEps2);
      acc += d * (inv * inv * inv);
      float w = max(0.0, 1.0 - r2 * uInvKernel2);
      w *= w;
      rho += w;
      if (w > 0.0 && drag > 0.0) flow += w * texelFetch(uVel, ivec2(sid % uWidth, sid / uWidth), 0).xyz;`, chunk, blocks)}
  } else {
    ${forEachSource(`
      vec3 d = src - x;
      float inv = inversesqrt(dot(d, d) + uEps2);
      acc += d * (inv * inv * inv);`, chunk, blocks)}
  }
  acc *= uSourceMass;
  // Gas dissipates its random motion: it relaxes towards the mean velocity of
  // the nearby sources, so it stays cold and traces arms and tidal features
  // sharply. Tracers have no mass, so this changes nothing else.
  if (drag > 0.0 && rho > 0.5) acc += drag * (flow / rho - v.xyz);
  for (int k = 0; k < MAX_HALOS; k++) {
    if (k >= uHaloCount) break;
    vec3 d = x - texelFetch(uHaloPos, ivec2(k, 0), 0).xyz;
    acc -= d * haloFactor(dot(d, d), uHalo[k]);
  }
  v.xyz += acc * uDt;
  x += v.xyz * (0.5 * uDt);

  // Star formation glow (young stars and gas): how far the local density has
  // risen above the star's own recent history. Stars entering an arm or a
  // collision light up, then fade as they drift on. The threshold scales with
  // the shot noise of the ~rho sources in the kernel.
  float lr = log(rho * uSourceMass + 1e-4);
  float mean = v.w < -1e5 ? lr : mix(v.w, lr, uMeanRate);
  float excess = max(0.0, lr - mean - 1.2 * inversesqrt(rho + 1.0)) * uGlowGain;
  float glow = pop >= 2 ? max(p.w * uGlowDecay, min(excess, 3.0)) : 0.0;
  outPos = vec4(x, glow);
  outVel = vec4(v.xyz, mean);
}`;

export const kickHalos = (chunk: number, blocks: number) => PRECISION + HALOS + sourceDecls(chunk, blocks) + /* glsl */ `
uniform float uDt;
uniform float uFriction;
layout(location = 0) out vec4 outPos;
layout(location = 1) out vec4 outVel;

void main() {
  int i = int(gl_FragCoord.x);
  if (i >= uHaloCount) { outPos = vec4(0.0); outVel = vec4(0.0); return; }
  vec4 h = uHalo[i];
  vec3 x = texelFetch(uHaloPos, ivec2(i, 0), 0).xyz;
  vec3 v = texelFetch(uHaloVel, ivec2(i, 0), 0).xyz;
  // reaction to every source's pull
  vec3 acc = vec3(0.0);
  ${forEachSource(`
      vec3 d = src - x;
      acc += d * haloFactor(dot(d, d), h);`, chunk, blocks)}
  acc *= uSourceMass / (h.x + h.z);
  // other halos: Plummer softened by both scale radii, plus pair friction
  for (int k = 0; k < MAX_HALOS; k++) {
    if (k >= uHaloCount) break;
    if (k == i) continue;
    vec4 o = uHalo[k];
    vec3 d = texelFetch(uHaloPos, ivec2(k, 0), 0).xyz - x;
    float r2 = dot(d, d) + h.y * h.y + o.y * o.y;
    float inv = (o.x + o.z) * inversesqrt(r2) / r2;
    acc += d * inv;
    acc -= uFriction * inv * (v - texelFetch(uHaloVel, ivec2(k, 0), 0).xyz);
  }
  v += acc * uDt;
  outPos = vec4(x + v * (0.5 * uDt), 0.0);
  outVel = vec4(v, 0.0);
}`;
