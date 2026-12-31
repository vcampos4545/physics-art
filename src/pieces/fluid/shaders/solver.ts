import { GRID, HASH, PRECISION, SAMPLING } from './common';

// Each export is a fragment shader for one full-grid pass. They are drawn
// with the shared full-screen triangle, one fragment per texel.

const HEADER = PRECISION + GRID;

/**
 * Semi-Lagrangian advection of the staggered velocity by itself.
 * uSource is the field being transported (the velocity for a plain step, or
 * the forward estimate for the MacCormack back-step); uVelocity always traces.
 */
export const ADVECT_VELOCITY = HEADER + /* glsl */ `
uniform sampler2D uSource;
uniform float uDt;
out vec4 outColor;

float srcU(ivec2 c) {
  if (c.x <= 0 || c.x >= uGrid.x) return 0.0;
  c.y = clamp(c.y, 0, uGrid.y - 1);
  return texelFetch(uSource, c, 0).r;
}
float srcV(ivec2 c) {
  if (c.y <= 0 || c.y >= uGrid.y) return 0.0;
  c.x = clamp(c.x, 0, uGrid.x - 1);
  return texelFetch(uSource, c, 0).g;
}
float sampleSrcU(vec2 p) {
  vec2 q = p - vec2(0.0, 0.5); vec2 f = fract(q); ivec2 i = ivec2(floor(q));
  return mix(mix(srcU(i), srcU(i + ivec2(1, 0)), f.x), mix(srcU(i + ivec2(0, 1)), srcU(i + ivec2(1, 1)), f.x), f.y);
}
float sampleSrcV(vec2 p) {
  vec2 q = p - vec2(0.5, 0.0); vec2 f = fract(q); ivec2 i = ivec2(floor(q));
  return mix(mix(srcV(i), srcV(i + ivec2(1, 0)), f.x), mix(srcV(i + ivec2(0, 1)), srcV(i + ivec2(1, 1)), f.x), f.y);
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 pu = vec2(c) + vec2(0.0, 0.5);
  vec2 pv = vec2(c) + vec2(0.5, 0.0);
  float u = (c.x == 0) ? 0.0 : sampleSrcU(traceBack(pu, uDt));
  float v = (c.y == 0) ? 0.0 : sampleSrcV(traceBack(pv, uDt));
  outColor = vec4(u, v, 0.0, 1.0);
}`;

/**
 * MacCormack correction for velocity: phi = fwd + (orig - back) / 2, limited
 * to the range of the original samples around the departure point.
 */
export const MACCORMACK_VELOCITY = HEADER + /* glsl */ `
uniform sampler2D uForward;
uniform sampler2D uBackward;
uniform float uDt;
out vec4 outColor;

void bounds(vec2 p, vec2 offset, int comp, out float lo, out float hi) {
  ivec2 i = ivec2(floor(p - offset));
  float a, b, c, d;
  if (comp == 0) { a = fetchU(i); b = fetchU(i + ivec2(1, 0)); c = fetchU(i + ivec2(0, 1)); d = fetchU(i + ivec2(1, 1)); }
  else           { a = fetchV(i); b = fetchV(i + ivec2(1, 0)); c = fetchV(i + ivec2(0, 1)); d = fetchV(i + ivec2(1, 1)); }
  lo = min(min(a, b), min(c, d));
  hi = max(max(a, b), max(c, d));
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 orig = texelFetch(uVelocity, c, 0).rg;
  vec2 fwd = texelFetch(uForward, c, 0).rg;
  vec2 back = texelFetch(uBackward, c, 0).rg;
  vec2 corrected = fwd + 0.5 * (orig - back);
  float lo, hi;
  bounds(traceBack(vec2(c) + vec2(0.0, 0.5), uDt), vec2(0.0, 0.5), 0, lo, hi);
  corrected.x = clamp(corrected.x, lo, hi);
  bounds(traceBack(vec2(c) + vec2(0.5, 0.0), uDt), vec2(0.5, 0.0), 1, lo, hi);
  corrected.y = clamp(corrected.y, lo, hi);
  if (c.x == 0) corrected.x = 0.0;
  if (c.y == 0) corrected.y = 0.0;
  outColor = vec4(corrected, 0.0, 1.0);
}`;

/**
 * Semi-Lagrangian advection of a cell-centred field (dye) that may have a
 * different resolution than the velocity grid. uFieldSize is its size in
 * texels; uFieldToCell converts field texel units to velocity cell units.
 */
export const ADVECT_FIELD = HEADER + SAMPLING + /* glsl */ `
uniform sampler2D uSource;
uniform ivec2 uFieldSize;
uniform vec2 uFieldToCell;
uniform float uDt;
uniform vec4 uDecay;    // multiplicative decay for this pass, per channel
out vec4 outColor;

void main() {
  vec2 p = gl_FragCoord.xy * uFieldToCell;
  vec2 dep = traceBack(p, uDt) / uFieldToCell;
  outColor = bilinear(uSource, dep, uFieldSize) * uDecay;
}`;

export const MACCORMACK_FIELD = HEADER + SAMPLING + /* glsl */ `
uniform sampler2D uSource;   // original field
uniform sampler2D uForward;
uniform sampler2D uBackward;
uniform ivec2 uFieldSize;
uniform vec2 uFieldToCell;
uniform float uDt;
uniform vec4 uDecay;
out vec4 outColor;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 orig = texelFetch(uSource, c, 0);
  vec4 fwd = texelFetch(uForward, c, 0);
  vec4 back = texelFetch(uBackward, c, 0);
  vec4 corrected = fwd + 0.5 * (orig - back);
  vec2 dep = traceBack(gl_FragCoord.xy * uFieldToCell, uDt) / uFieldToCell;
  vec4 lo, hi;
  bilinearBounds(uSource, dep, uFieldSize, lo, hi);
  outColor = clamp(corrected, lo, hi) * uDecay;
}`;

/** Cell-centred vorticity, average of the four exact corner values. */
export const VORTICITY = HEADER + /* glsl */ `
out vec4 outColor;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float w = 0.25 * (cornerVorticity(c) + cornerVorticity(c + ivec2(1, 0))
                  + cornerVorticity(c + ivec2(0, 1)) + cornerVorticity(c + ivec2(1, 1)));
  outColor = vec4(w, 0.0, 0.0, 1.0);
}`;

export const MAX_MODES = 16;
export const MAX_STIRRERS = 8;

/**
 * Vorticity confinement (Fedkiw, Stam & Jensen 2001), per cell:
 *   f = eps * h * (N x omega),  N = grad|omega| / |grad|omega||.
 * The gradient is taken from a lightly smoothed |omega| so the force follows
 * real vortex structures instead of amplifying cell-to-cell noise.
 */
export const CONFINEMENT = PRECISION + /* glsl */ `
uniform sampler2D uVorticity;
uniform ivec2 uGrid;
uniform float uH;
uniform float uConfinement;
out vec4 outColor;

float omega(ivec2 c) { return texelFetch(uVorticity, clamp(c, ivec2(0), uGrid - 1), 0).r; }
float smoothAbs(ivec2 c) {
  return (4.0 * abs(omega(c)) + abs(omega(c + ivec2(1, 0))) + abs(omega(c - ivec2(1, 0)))
        + abs(omega(c + ivec2(0, 1))) + abs(omega(c - ivec2(0, 1)))) / 8.0;
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 grad = vec2(smoothAbs(c + ivec2(1, 0)) - smoothAbs(c - ivec2(1, 0)),
                   smoothAbs(c + ivec2(0, 1)) - smoothAbs(c - ivec2(0, 1))) * 0.5;
  float len = length(grad);
  float w = omega(c);
  vec2 f = len > 1e-6 ? uConfinement * uH * vec2(grad.y, -grad.x) / len * w : vec2(0.0);
  outColor = vec4(f, 0.0, 1.0);
}`;

/**
 * External forcing applied to every face:
 *  - large and medium scale gyres: the curl of drifting Gaussian stream
 *    function blobs (divergence-free by construction),
 *  - moving stirrers that push along their path and swirl around their centre,
 *  - the pointer,
 *  - vorticity confinement, averaged from the two cells beside each face,
 *  - a little grid-scale viscosity, which damps cell-sized noise but leaves
 *    structures a few cells wide nearly untouched,
 *  - linear drag.
 */
export const FORCES = HEADER + /* glsl */ `
uniform sampler2D uConfinementForce;
uniform float uDt;
uniform float uDrag;
uniform float uViscosity;     // in cells^2 per second
uniform vec4 uModes[${MAX_MODES}];       // gyre centre x, y, radius (domain units), amplitude
uniform int uModeCount;
uniform vec4 uStirrers[${MAX_STIRRERS}];  // x, y (domain), vx, vy (domain / s)
uniform vec4 uStirrerParams[${MAX_STIRRERS}]; // radius, push, swirl, unused
uniform int uStirrerCount;
out vec4 outColor;

vec2 conf(ivec2 c) {
  if (c.x < 0 || c.y < 0 || c.x >= uGrid.x || c.y >= uGrid.y) return vec2(0.0);
  return texelFetch(uConfinementForce, c, 0).rg;
}

vec2 externalForce(vec2 x) {   // x in domain units
  vec2 f = vec2(0.0);
  for (int m = 0; m < ${MAX_MODES}; m++) {
    if (m >= uModeCount) break;
    vec4 g = uModes[m];
    vec2 d = x - g.xy;
    float r2 = g.z * g.z;
    // f = curl(psi) = (dpsi/dy, -dpsi/dx) for psi = a exp(-|d|^2 / r^2)
    f += 2.0 * g.w * exp(-dot(d, d) / r2) / r2 * vec2(-d.y, d.x);
  }
  for (int s = 0; s < ${MAX_STIRRERS}; s++) {
    if (s >= uStirrerCount) break;
    vec4 st = uStirrers[s];
    vec4 sp = uStirrerParams[s];
    vec2 d = x - st.xy;
    float g = exp(-dot(d, d) / (sp.x * sp.x));
    float speed = length(st.zw);
    vec2 dir = speed > 1e-6 ? st.zw / speed : vec2(0.0);
    f += g * (sp.y * dir + sp.z * vec2(-d.y, d.x) / sp.x);
  }
  return f;
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 vel = texelFetch(uVelocity, c, 0).rg;
  vec2 xu = (vec2(c) + vec2(0.0, 0.5)) * uH;
  vec2 xv = (vec2(c) + vec2(0.5, 0.0)) * uH;
  vec2 lap = vec2(
    fetchU(c + ivec2(1, 0)) + fetchU(c - ivec2(1, 0)) + fetchU(c + ivec2(0, 1)) + fetchU(c - ivec2(0, 1)) - 4.0 * vel.x,
    fetchV(c + ivec2(1, 0)) + fetchV(c - ivec2(1, 0)) + fetchV(c + ivec2(0, 1)) + fetchV(c - ivec2(0, 1)) - 4.0 * vel.y);
  vec2 confinement = vec2(0.5 * (conf(c).x + conf(c - ivec2(1, 0)).x), 0.5 * (conf(c).y + conf(c - ivec2(0, 1)).y));
  vel.x += uDt * (externalForce(xu).x + confinement.x);
  vel.y += uDt * (externalForce(xv).y + confinement.y);
  vel += min(uViscosity * uDt, 0.2) * lap;
  vel *= exp(-uDrag * uDt);
  if (c.x == 0) vel.x = 0.0;
  if (c.y == 0) vel.y = 0.0;
  outColor = vec4(vel, 0.0, 1.0);
}`;

/** Divergence of the face velocities, per cell. */
export const DIVERGENCE = HEADER + /* glsl */ `
out vec4 outColor;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float div = (fetchU(c + ivec2(1, 0)) - fetchU(c) + fetchV(c + ivec2(0, 1)) - fetchV(c)) / uH;
  outColor = vec4(div, 0.0, 0.0, 1.0);
}`;

/**
 * One colour of red-black successive over-relaxation for the pressure
 * Poisson equation  lap(phi) = div  with Neumann walls (phi = dt * p / rho).
 */
export const PRESSURE_SOR = PRECISION + /* glsl */ `
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
uniform ivec2 uGrid;
uniform float uH;
uniform int uParity;
uniform float uOmega;
out vec4 outColor;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float p = texelFetch(uPressure, c, 0).r;
  if (((c.x + c.y) & 1) != uParity) { outColor = vec4(p, 0.0, 0.0, 1.0); return; }
  float sum = 0.0;
  float n = 0.0;
  if (c.x > 0)            { sum += texelFetch(uPressure, c - ivec2(1, 0), 0).r; n += 1.0; }
  if (c.x < uGrid.x - 1)  { sum += texelFetch(uPressure, c + ivec2(1, 0), 0).r; n += 1.0; }
  if (c.y > 0)            { sum += texelFetch(uPressure, c - ivec2(0, 1), 0).r; n += 1.0; }
  if (c.y < uGrid.y - 1)  { sum += texelFetch(uPressure, c + ivec2(0, 1), 0).r; n += 1.0; }
  float div = texelFetch(uDivergence, c, 0).r;
  float gs = (sum - uH * uH * div) / n;
  outColor = vec4(mix(p, gs, uOmega), 0.0, 0.0, 1.0);
}`;

/** Subtract the pressure gradient from the interior faces. */
export const GRADIENT_SUBTRACT = HEADER + /* glsl */ `
uniform sampler2D uPressure;
out vec4 outColor;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 vel = texelFetch(uVelocity, c, 0).rg;
  float p = texelFetch(uPressure, c, 0).r;
  vel.x = c.x == 0 ? 0.0 : vel.x - (p - texelFetch(uPressure, c - ivec2(1, 0), 0).r) / uH;
  vel.y = c.y == 0 ? 0.0 : vel.y - (p - texelFetch(uPressure, c - ivec2(0, 1), 0).r) / uH;
  outColor = vec4(vel, 0.0, 1.0);
}`;

/** Scale a texture (used to relax the pressure warm start). */
export const SCALE = PRECISION + /* glsl */ `
uniform sampler2D uSource;
uniform float uScale;
out vec4 outColor;
void main() { outColor = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0) * uScale; }`;

/**
 * Inject dye: each stirrer and the pointer deposit their colour with a
 * Gaussian footprint. Positions are in domain units.
 */
export const DYE_INJECT = PRECISION + HASH + /* glsl */ `
uniform sampler2D uSource;
uniform vec2 uFieldToDomain;   // domain units per dye texel
uniform vec4 uSources[${MAX_STIRRERS + 1}];  // x, y, radius, amount
uniform vec3 uSourceColors[${MAX_STIRRERS + 1}];
uniform int uSourceCount;
out vec4 outColor;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 dye = texelFetch(uSource, c, 0);
  vec2 x = gl_FragCoord.xy * uFieldToDomain;
  for (int s = 0; s < ${MAX_STIRRERS + 1}; s++) {
    if (s >= uSourceCount) break;
    vec4 src = uSources[s];
    vec2 d = x - src.xy;
    // Paint towards the source colour rather than adding, so concentration
    // stays bounded and long-running sources never burn out to white.
    float g = clamp(exp(-dot(d, d) / (src.z * src.z)) * src.w, 0.0, 1.0);
    dye = mix(dye, vec4(uSourceColors[s], 1.0), g);
  }
  outColor = dye;
}`;


/**
 * Buoyancy for the smoke plume (Boussinesq approximation): each vertical face
 * is pushed up by the temperature and pulled down by the smoke around it,
 *   dv/dt = buoyancy * T - weight * s,
 * with T and s read from the heat field (R temperature, G smoke), which may
 * have a different resolution than the velocity grid. The source adds a
 * Gaussian jet, and a band under the top edge damps the flow so the plume
 * thins out there instead of slamming into the ceiling.
 */
export const BUOYANCY = HEADER + SAMPLING + /* glsl */ `
uniform sampler2D uHeat;
uniform ivec2 uFieldSize;
uniform vec2 uFieldToCell;
uniform float uDt;
uniform float uBuoyancy;   // domain units / s^2 per unit temperature
uniform float uWeight;     // domain units / s^2 per unit smoke
uniform vec4 uSource;      // x, y, radius (domain units), unused
uniform vec2 uJet;         // jet acceleration at the source centre
uniform vec2 uVent;        // start height (domain units), rate per second
out vec4 outColor;

vec2 heatAt(vec2 p) { return bilinear(uHeat, p / uFieldToCell, uFieldSize).rg; }

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 vel = texelFetch(uVelocity, c, 0).rg;
  vec2 pu = vec2(c) + vec2(0.0, 0.5);
  vec2 pv = vec2(c) + vec2(0.5, 0.0);
  vec2 hs = heatAt(pv);
  vel.y += uDt * (uBuoyancy * hs.r - uWeight * hs.g);
  vec2 du = pu * uH - uSource.xy;
  vec2 dv = pv * uH - uSource.xy;
  float r2 = uSource.z * uSource.z;
  vel.x += uDt * uJet.x * exp(-dot(du, du) / r2);
  vel.y += uDt * uJet.y * exp(-dot(dv, dv) / r2);
  // Damp the flow gently in the vent band: enough to calm the ceiling, not
  // so much that the still fluid acts as a lid.
  float top = float(uGrid.y) * uH;
  if (uVent.y > 0.0 && uVent.x < top) {
    float calm = 0.25 * uVent.y * uDt;
    vel.x *= exp(-calm * smoothstep(uVent.x, top, pu.y * uH));
    vel.y *= exp(-calm * smoothstep(uVent.x, top, pv.y * uH));
  }
  if (c.x == 0) vel.x = 0.0;
  if (c.y == 0) vel.y = 0.0;
  outColor = vec4(vel, 0.0, 1.0);
}`;

/**
 * Feed the plume: add heat (R) and smoke (G) with a Gaussian footprint,
 *   T += heat * dt * exp(-|x - c|^2 / r^2) * (1 + depth * sin(k dx / r + phase)),
 * so the total added per second is heat * pi r^2 (and likewise for smoke):
 * the streaks are fine enough (k >= 6) that they integrate to nothing over
 * the Gaussian, but they make the hot fluid leave the source as filaments.
 * B is a colour tag carried with the heat (its share of the heat, 0..1), so
 * neighbouring filaments can take different hot colours.
 */
export const HEAT_INJECT = PRECISION + /* glsl */ `
uniform sampler2D uSource;
uniform vec2 uFieldToDomain;   // domain units per texel
uniform vec4 uPlume;           // x, y, radius (domain units), unused
uniform vec2 uAmount;          // heat and smoke added this step at the peak
uniform vec4 uStreaks;         // k, heat phase, depth, tag phase
out vec4 outColor;

void main() {
  vec4 f = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0);
  vec2 d = gl_FragCoord.xy * uFieldToDomain - uPlume.xy;
  float g = exp(-dot(d, d) / (uPlume.z * uPlume.z));
  float u = d.x / uPlume.z;
  float heat = uAmount.x * g * (1.0 + uStreaks.z * sin(uStreaks.x * u + uStreaks.y));
  float tag = 0.5 + 0.5 * sin(0.8 * uStreaks.x * u + uStreaks.w);
  f.r += heat;
  f.g += uAmount.y * g;
  f.b += heat * tag;
  outColor = f;
}`;

/** Fade a field inside the band under the top edge, so smoke leaves through the top. */
export const VENT = PRECISION + /* glsl */ `
uniform sampler2D uSource;
uniform vec2 uFieldToDomain;
uniform vec3 uVent;   // start height, top height (domain units), loss this step
out vec4 outColor;

void main() {
  vec4 f = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0);
  float y = gl_FragCoord.y * uFieldToDomain.y;
  outColor = f * exp(-uVent.z * smoothstep(uVent.x, uVent.y, y));
}`;
