// Light around a Schwarzschild black hole, in units of its Schwarzschild
// radius rs (so the horizon is at r = 1 and the photon sphere at r = 1.5).
//
// A light ray keeps to a plane through the hole. In that plane its orbit
// u(φ) = 1/r obeys u'' + u = 1.5 rs u², and the same curves come out of the
// Cartesian equation
//
//     d²x/dλ² = -1.5 rs h² x / r⁵,   h = |x × dx/dλ| (constant),
//
// which has no coordinate singularity anywhere. The shader integrates this
// with RK4 at a step proportional to r. This file holds a TypeScript copy of
// that integrator, the exact deflection by quadrature, the shadow's size and
// the camera.

export type Vec3 = [number, number, number];

/** Critical impact parameter: rays aimed closer than this fall in. */
export const B_CRIT = (3 * Math.sqrt(3)) / 2;
export const PHOTON_SPHERE = 1.5;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => scale(a, 1 / (len(a) || 1));

/**
 * The coordinate velocity a static observer at `pos` sends along the unit
 * direction `dir`: its sideways part grows by 1/√(1 − rs/r), which gives the
 * ray the impact parameter b = r sin α / √(1 − rs/r) that observer measures.
 */
export function launchVelocity(pos: Vec3, dir: Vec3): Vec3 {
  const r = len(pos);
  const rh = scale(pos, 1 / r);
  const d = normalize(dir);
  const radial = dot(d, rh);
  const side = add(d, scale(rh, -radial));
  return add(scale(rh, radial), scale(side, 1 / Math.sqrt(1 - 1 / r)));
}

export interface TraceOptions {
  /** Step as a share of r. */
  step: number;
  maxSteps: number;
  /** Rays leaving past this radius are followed to infinity analytically. */
  escape: number;
  /** Strength of the bending, 1 for general relativity. */
  lensing?: number;
}

export interface TraceResult {
  status: 'captured' | 'escaped' | 'unfinished';
  /** Direction at infinity (escaped) or where the ray stopped. */
  dir: Vec3;
  steps: number;
  /** Closest approach. */
  rMin: number;
}

/** The ray's own straight-line impact parameter, |x × v̂|. */
export function impactParameter(pos: Vec3, vel: Vec3): number {
  return len(cross(pos, normalize(vel)));
}

/**
 * Turn an outgoing direction by the deflection still to come beyond radius r.
 * In these coordinates the sideways pull on a nearly straight ray is
 * 1.5 k b³ / r⁵, so what is left past distance s from its closest approach
 * (b its impact parameter) is k/b · (1 − s (2s² + 3b²) / 2r³).
 */
export function tailCorrection(pos: Vec3, vel: Vec3, lensing = 1): Vec3 {
  const v = normalize(vel);
  const s = dot(pos, v);
  const off = add(pos, scale(v, -s));
  const b = len(off);
  if (b < 1e-9) return v;
  const r = len(pos);
  const delta = (lensing / b) * (1 - (s * (2 * s * s + 3 * b * b)) / (2 * r * r * r));
  const nrm = scale(off, 1 / b);
  return add(scale(v, Math.cos(delta)), scale(nrm, -Math.sin(delta)));
}

/** The same integration as the shader, in double precision. */
export function traceRay(pos: Vec3, dir: Vec3, opts: TraceOptions): TraceResult {
  const k = opts.lensing ?? 1;
  let x: Vec3 = [...pos];
  let v = launchVelocity(pos, dir);
  const L = cross(x, v);
  const h2 = dot(L, L);
  const accel = (p: Vec3): Vec3 => {
    const r2 = dot(p, p);
    return scale(p, (-1.5 * k * h2) / (r2 * r2 * Math.sqrt(r2)));
  };
  let rMin = len(x);
  for (let i = 0; i < opts.maxSteps; i++) {
    const r = len(x);
    const dl = (opts.step * r) / len(v);
    const a1 = accel(x);
    const x2 = add(x, scale(v, 0.5 * dl)), v2 = add(v, scale(a1, 0.5 * dl));
    const a2 = accel(x2);
    const x3 = add(x, scale(v2, 0.5 * dl)), v3 = add(v, scale(a2, 0.5 * dl));
    const a3 = accel(x3);
    const x4 = add(x, scale(v3, dl)), v4 = add(v, scale(a3, dl));
    const a4 = accel(x4);
    x = add(x, scale(add(add(v, scale(add(v2, v3), 2)), v4), dl / 6));
    v = add(v, scale(add(add(a1, scale(add(a2, a3), 2)), a4), dl / 6));
    const r1 = len(x);
    rMin = Math.min(rMin, r1);
    const out = dot(x, v);
    if (r1 < 1 || (r1 < PHOTON_SPHERE * k && out < 0)) return { status: 'captured', dir: normalize(v), steps: i + 1, rMin };
    if (r1 > opts.escape && out > 0) return { status: 'escaped', dir: tailCorrection(x, v, k), steps: i + 1, rMin };
  }
  return { status: 'unfinished', dir: normalize(v), steps: opts.maxSteps, rMin };
}

/** Closest approach of a ray with impact parameter b > B_CRIT, rs. */
export function closestApproach(b: number): number {
  // smallest positive root of 1/b² − u² + u³ = 0, u = 1/r
  const g = (u: number) => 1 / (b * b) - u * u + u * u * u;
  let lo = 0, hi = 2 / 3;
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    if (g(mid) > 0) lo = mid;
    else hi = mid;
  }
  return 1 / (0.5 * (lo + hi));
}

/**
 * Exact total deflection of a ray from infinity with impact parameter b, by
 * quadrature of dφ = du / √(1/b² − u² + u³) with u = u₀(1 − t²) to remove the
 * turning point's singularity.
 */
export function exactDeflection(b: number, intervals = 4000): number {
  const u0 = 1 / closestApproach(b);
  const g = (u: number) => 1 / (b * b) - u * u + u * u * u;
  const f = (t: number) => {
    if (t === 0) {
      const dg = -2 * u0 + 3 * u0 * u0; // g'(u0) < 0
      return (2 * u0) / Math.sqrt(-dg * u0);
    }
    return (2 * u0 * t) / Math.sqrt(Math.max(g(u0 * (1 - t * t)), 1e-300));
  };
  // Simpson on [0, 1]
  let s = f(0) + f(1);
  for (let i = 1; i < intervals; i++) s += f(i / intervals) * (i % 2 ? 4 : 2);
  const half = (s / (3 * intervals));
  return 2 * half - Math.PI;
}

/** Angular radius of the shadow seen by a static observer at r (radians). */
export function shadowAngle(r: number): number {
  return Math.asin(Math.min(1, (B_CRIT * Math.sqrt(1 - 1 / r)) / r));
}

export interface CameraPose {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  /** tan of half the vertical field of view. */
  tanHalf: number;
}

/**
 * A camera at `distance` looking at the hole, `elevation` degrees above the
 * disk (z = 0), turned `roll` degrees about its view axis.
 */
export function cameraPose(distance: number, elevationDeg: number, azimuthDeg: number, rollDeg: number, fovDeg: number): CameraPose {
  const el = (Math.max(-89.5, Math.min(89.5, elevationDeg)) * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  const eye: Vec3 = [distance * Math.cos(el) * Math.cos(az), distance * Math.cos(el) * Math.sin(az), distance * Math.sin(el)];
  const forward = normalize(scale(eye, -1));
  let right = normalize(cross(forward, [0, 0, 1]));
  let up = cross(right, forward);
  const ro = (rollDeg * Math.PI) / 180;
  const c = Math.cos(ro), s = Math.sin(ro);
  [right, up] = [add(scale(right, c), scale(up, s)), add(scale(up, c), scale(right, -s))];
  return { eye, right, up, forward, tanHalf: Math.tan((fovDeg * Math.PI) / 360) };
}

/** Direction through a point of the image plane (x across, y up, in units of tan(fov/2)·height/2). */
export function rayDirection(cam: CameraPose, sx: number, sy: number): Vec3 {
  return normalize(add(add(cam.forward, scale(cam.right, sx * cam.tanHalf)), scale(cam.up, sy * cam.tanHalf)));
}

/** Keplerian angular speed of a circular orbit at r, per rs/c. */
export function keplerOmega(r: number): number {
  return Math.sqrt(0.5 / (r * r * r));
}
