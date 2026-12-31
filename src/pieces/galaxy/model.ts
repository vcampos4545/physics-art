// The physical model of the galaxy piece, in plain TypeScript.
//
// Units: G = 1, a typical disk has mass 1 and scale length 1. One time unit
// is then about a sixth of an orbit at two scale lengths.
//
// Three kinds of body:
//  - Halos: one per galaxy, a dark-matter Hernquist sphere plus a Hernquist
//    bulge sharing its centre. A halo is a single massive body that moves.
//  - Sources: the first M stars. They carry the disk mass in equal shares
//    and pull on everything with Plummer-softened gravity, so the disks are
//    self-gravitating and can grow spiral arms and bars.
//  - Tracers: every other star. Massless test particles that feel halos and
//    sources and show the structure in fine detail.
//
// Every force is pairwise and antisymmetric (a tracer has no mass), so the
// leapfrog integrator conserves momentum, and energy too while the optional
// halo friction is off. The GPU shaders implement exactly these formulas;
// the functions here are the reference the tests compare them against.

export type Vec3 = [number, number, number];

export const MAX_GALAXIES = 4;

/**
 * Scale of the pairwise halo friction: the setting (about 0 to 3) times this
 * gives a drag rate of a few tenths per time unit when two halos overlap,
 * enough to merge equal galaxies within two or three passages.
 */
export const FRICTION_SCALE = 25;

/** A halo body: dark Hernquist halo plus Hernquist bulge, at a moving centre. */
export interface HaloBody {
  pos: Vec3;
  vel: Vec3;
  haloMass: number;
  haloScale: number;
  bulgeMass: number;
  bulgeScale: number;
}

/** Radial factor g(r) of a halo body: the acceleration it gives a star at offset d is -d * g(r). */
export function haloFactor(r: number, h: Pick<HaloBody, 'haloMass' | 'haloScale' | 'bulgeMass' | 'bulgeScale'>): number {
  // r is guarded away from 0 the same way the shader does it.
  const rs = Math.sqrt(r * r + 1e-8);
  return h.haloMass / ((rs + h.haloScale) ** 2 * rs) + h.bulgeMass / ((rs + h.bulgeScale) ** 2 * rs);
}

export function haloPotential(r: number, h: Pick<HaloBody, 'haloMass' | 'haloScale' | 'bulgeMass' | 'bulgeScale'>): number {
  return -h.haloMass / (r + h.haloScale) - h.bulgeMass / (r + h.bulgeScale);
}

/** Mass of a halo body inside radius r. */
export function haloEnclosed(r: number, h: Pick<HaloBody, 'haloMass' | 'haloScale' | 'bulgeMass' | 'bulgeScale'>): number {
  return (h.haloMass * r * r) / (r + h.haloScale) ** 2 + (h.bulgeMass * r * r) / (r + h.bulgeScale) ** 2;
}

export function totalMass(h: HaloBody): number {
  return h.haloMass + h.bulgeMass;
}

/** Softening between two halo bodies: overlapping spheres never pull harder than this allows. */
export function haloPairSoftening2(a: HaloBody, b: HaloBody): number {
  return a.haloScale * a.haloScale + b.haloScale * b.haloScale;
}

export interface SystemState {
  /** Star positions, xyz per star; the first `sources` are massive. */
  pos: Float32Array | Float64Array;
  vel: Float32Array | Float64Array;
  count: number;
  sources: number;
  sourceMass: number;
  softening: number;
  halos: HaloBody[];
}

/**
 * Brute-force acceleration on a point from every source and halo, the
 * formula the GPU evaluates. `skip` excludes one source index (the point itself).
 */
export function accelerationAt(s: SystemState, x: number, y: number, z: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const e2 = s.softening * s.softening;
  let ax = 0, ay = 0, az = 0;
  for (let j = 0; j < s.sources; j++) {
    const dx = s.pos[j * 3] - x, dy = s.pos[j * 3 + 1] - y, dz = s.pos[j * 3 + 2] - z;
    const r2 = dx * dx + dy * dy + dz * dz + e2;
    const inv = s.sourceMass / (r2 * Math.sqrt(r2));
    ax += dx * inv;
    ay += dy * inv;
    az += dz * inv;
  }
  for (const h of s.halos) {
    const dx = x - h.pos[0], dy = y - h.pos[1], dz = z - h.pos[2];
    const g = haloFactor(Math.hypot(dx, dy, dz), h);
    ax -= dx * g;
    ay -= dy * g;
    az -= dz * g;
  }
  out[0] = ax;
  out[1] = ay;
  out[2] = az;
  return out;
}

/** Acceleration of each halo: sources pull it (reaction), other halos pull it, and optional pair friction. */
export function haloAccelerations(s: SystemState, friction = 0): Vec3[] {
  const out: Vec3[] = s.halos.map(() => [0, 0, 0]);
  s.halos.forEach((h, i) => {
    const m = totalMass(h);
    let ax = 0, ay = 0, az = 0;
    for (let j = 0; j < s.sources; j++) {
      const dx = s.pos[j * 3] - h.pos[0], dy = s.pos[j * 3 + 1] - h.pos[1], dz = s.pos[j * 3 + 2] - h.pos[2];
      const g = haloFactor(Math.hypot(dx, dy, dz), h) * (s.sourceMass / m);
      ax += dx * g;
      ay += dy * g;
      az += dz * g;
    }
    s.halos.forEach((o, k) => {
      if (k === i) return;
      const dx = o.pos[0] - h.pos[0], dy = o.pos[1] - h.pos[1], dz = o.pos[2] - h.pos[2];
      const r2 = dx * dx + dy * dy + dz * dz + haloPairSoftening2(h, o);
      const inv = totalMass(o) / (r2 * Math.sqrt(r2));
      ax += dx * inv;
      ay += dy * inv;
      az += dz * inv;
      if (friction > 0) {
        const k = friction * FRICTION_SCALE * inv;
        ax -= k * (h.vel[0] - o.vel[0]);
        ay -= k * (h.vel[1] - o.vel[1]);
        az -= k * (h.vel[2] - o.vel[2]);
      }
    });
    out[i] = [ax, ay, az];
  });
  return out;
}

/** Total energy of the massive bodies (sources and halos). Tracers carry no mass. */
export function totalEnergy(s: SystemState): number {
  const m = s.sourceMass;
  const e2 = s.softening * s.softening;
  let kin = 0, pot = 0;
  for (let i = 0; i < s.sources; i++) {
    const vx = s.vel[i * 3], vy = s.vel[i * 3 + 1], vz = s.vel[i * 3 + 2];
    kin += 0.5 * m * (vx * vx + vy * vy + vz * vz);
    const xi = s.pos[i * 3], yi = s.pos[i * 3 + 1], zi = s.pos[i * 3 + 2];
    for (let j = i + 1; j < s.sources; j++) {
      const dx = s.pos[j * 3] - xi, dy = s.pos[j * 3 + 1] - yi, dz = s.pos[j * 3 + 2] - zi;
      pot -= (m * m) / Math.sqrt(dx * dx + dy * dy + dz * dz + e2);
    }
    for (const h of s.halos) {
      pot += m * haloPotential(Math.hypot(xi - h.pos[0], yi - h.pos[1], zi - h.pos[2]), h);
    }
  }
  s.halos.forEach((h, i) => {
    const M = totalMass(h);
    kin += 0.5 * M * (h.vel[0] ** 2 + h.vel[1] ** 2 + h.vel[2] ** 2);
    for (let k = i + 1; k < s.halos.length; k++) {
      const o = s.halos[k];
      const r2 = (o.pos[0] - h.pos[0]) ** 2 + (o.pos[1] - h.pos[1]) ** 2 + (o.pos[2] - h.pos[2]) ** 2;
      pot -= (M * totalMass(o)) / Math.sqrt(r2 + haloPairSoftening2(h, o));
    }
  });
  return kin + pot;
}

/** Total linear momentum of the massive bodies. */
export function totalMomentum(s: SystemState): Vec3 {
  const p: Vec3 = [0, 0, 0];
  for (let i = 0; i < s.sources; i++) for (let c = 0; c < 3; c++) p[c] += s.sourceMass * s.vel[i * 3 + c];
  for (const h of s.halos) for (let c = 0; c < 3; c++) p[c] += totalMass(h) * h.vel[c];
  return p;
}

/**
 * One drift-kick-drift leapfrog step on the CPU, the same scheme as the GPU.
 * Used by the tests as a reference and for small systems.
 */
export function leapfrogStep(s: SystemState, dt: number, friction = 0): void {
  const n = s.count;
  for (let i = 0; i < n * 3; i++) s.pos[i] += s.vel[i] * dt * 0.5;
  for (const h of s.halos) for (let c = 0; c < 3; c++) h.pos[c] += h.vel[c] * dt * 0.5;
  const a: Vec3 = [0, 0, 0];
  const acc = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    accelerationAt(s, s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2], a);
    acc.set(a, i * 3);
  }
  const ha = haloAccelerations(s, friction);
  for (let i = 0; i < n * 3; i++) s.vel[i] += acc[i] * dt;
  s.halos.forEach((h, i) => {
    for (let c = 0; c < 3; c++) h.vel[c] += ha[i][c] * dt;
  });
  for (let i = 0; i < n * 3; i++) s.pos[i] += s.vel[i] * dt * 0.5;
  for (const h of s.halos) for (let c = 0; c < 3; c++) h.pos[c] += h.vel[c] * dt * 0.5;
}
