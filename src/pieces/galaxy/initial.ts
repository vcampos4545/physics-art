// Initial conditions: galaxies in near-equilibrium and the orbits that bring
// them together. Everything here is plain TypeScript and deterministic for a
// given seed, so the tests can check the balance of the disks directly.

import { mulberry32 } from '../../lib/random';
import { type HaloBody, MAX_GALAXIES, type Vec3, haloEnclosed, haloFactor } from './model';

export const SCENARIOS = ['spiral', 'barred', 'flyby', 'merger', 'ring', 'group'] as const;
export type Scenario = (typeof SCENARIOS)[number];

/** Star populations, stored in attr.x. */
export const POP = { bulge: 0, disk: 1, young: 2, gas: 3 } as const;

/** Galaxy structure knobs shared by every galaxy of a scenario (scenarios scale some of them). */
export interface Structure {
  /** Dark halo mass per unit disk mass. */
  halo: number;
  /** Bulge mass per unit disk mass. */
  bulge: number;
  /** Toomre Q of the old (massive) disk. */
  toomreQ: number;
  /** Share of a disk's tracers that are young, cold, blue stars. */
  young: number;
  /** Share of a disk's tracers that are gas (glow and dust, not drawn as stars). */
  gas: number;
  /** Disk scale height over scale length. */
  thickness: number;
}

export interface GalaxySpec {
  /** Disk mass; 0 makes a disk-less elliptical (bulge stars only). */
  diskMass: number;
  diskScale: number;
  haloMass: number;
  haloScale: number;
  bulgeMass: number;
  bulgeScale: number;
  toomreQ: number;
  thickness: number;
  young: number;
  gas: number;
  /** Disk orientation: inclination about x, then node angle about z (radians). */
  inclination: number;
  node: number;
  /** +1 counter-clockwise about the disk normal, -1 clockwise. */
  spin: number;
  pos: Vec3;
  vel: Vec3;
  /** Relative share of the tracer stars. */
  light: number;
}

export interface GenerateOptions {
  scenario: Scenario;
  seed: number;
  stars: number;
  sources: number;
  softening: number;
  structure: Structure;
}

/** Rotation curve of one disk at t = 0 (in the disk's own frame). */
export interface RotationTable {
  radius: Float64Array;
  /** v_c^2 = R * a_R from halo, bulge and the actual softened sources. */
  vc2: Float64Array;
  kappa2: Float64Array;
}

export interface GalaxyInfo {
  spec: GalaxySpec;
  /** Index range of its sources, and of its tracers. */
  sourceRange: [number, number];
  tracerRange: [number, number];
  /** Rotation matrix (row-major 3x3) from the disk frame to the world. */
  basis: number[];
  table: RotationTable;
}

export interface InitialState {
  /** RGBA per star: xyz, glow (0). */
  pos: Float32Array;
  /** RGBA per star: velocity xyz, smoothed log-density (sentinel until first step). */
  vel: Float32Array;
  /** RGBA per star: population, random 0-1, galaxy index, brightness. */
  attr: Float32Array;
  count: number;
  sources: number;
  sourceMass: number;
  halos: HaloBody[];
  galaxies: GalaxyInfo[];
}

/** Marks a log-density that has not been measured yet. */
export const UNSET_DENSITY = -1e6;

// ---- scenarios ----------------------------------------------------------

type Rand = () => number;

function disk(st: Structure, scale: number, extra: Partial<GalaxySpec> = {}): GalaxySpec {
  const md = scale;
  const rd = Math.sqrt(scale);
  return {
    diskMass: md,
    diskScale: rd,
    haloMass: md * st.halo,
    haloScale: 5 * rd,
    bulgeMass: md * st.bulge,
    bulgeScale: 0.2 * rd,
    toomreQ: st.toomreQ,
    thickness: st.thickness,
    young: st.young,
    gas: st.gas,
    inclination: 0,
    node: 0,
    spin: 1,
    pos: [0, 0, 0],
    vel: [0, 0, 0],
    light: md + md * st.bulge,
    ...extra,
  };
}

function elliptical(st: Structure, scale: number, extra: Partial<GalaxySpec> = {}): GalaxySpec {
  const rd = Math.sqrt(scale);
  return {
    ...disk(st, scale),
    diskMass: 0,
    haloMass: scale * st.halo,
    bulgeMass: scale * 0.9,
    bulgeScale: 0.45 * rd,
    young: 0,
    gas: 0,
    light: scale * 0.9,
    ...extra,
  };
}

const bodyMass = (g: GalaxySpec) => g.diskMass + g.haloMass + g.bulgeMass;

/**
 * Place two galaxies on a Kepler orbit of eccentricity e (1 = parabolic)
 * with pericentre rp, starting at separation r0 on the way in. The orbit lies
 * in the xy plane and the centre of mass sits at rest at the origin.
 */
export function encounter(a: GalaxySpec, b: GalaxySpec, rp: number, r0: number, e = 1): void {
  const mu = bodyMass(a) + bodyMass(b);
  const p = rp * (1 + e);
  const cosf = Math.max(-1, Math.min(1, (p / r0 - 1) / e));
  const f = -Math.acos(cosf);
  const r = p / (1 + e * Math.cos(f));
  const rel: Vec3 = [r * Math.cos(f), r * Math.sin(f), 0];
  const k = Math.sqrt(mu / p);
  const vrel: Vec3 = [-k * Math.sin(f), k * (e + Math.cos(f)), 0];
  const wa = bodyMass(b) / mu, wb = bodyMass(a) / mu;
  a.pos = [-rel[0] * wa, -rel[1] * wa, 0];
  b.pos = [rel[0] * wb, rel[1] * wb, 0];
  a.vel = [-vrel[0] * wa, -vrel[1] * wa, 0];
  b.vel = [vrel[0] * wb, vrel[1] * wb, 0];
}

/** Shift positions and velocities so the centre of mass is at rest at the origin. */
function centre(gs: GalaxySpec[]): void {
  const M = gs.reduce((s, g) => s + bodyMass(g), 0);
  for (let c = 0; c < 3; c++) {
    const x = gs.reduce((s, g) => s + bodyMass(g) * g.pos[c], 0) / M;
    const v = gs.reduce((s, g) => s + bodyMass(g) * g.vel[c], 0) / M;
    for (const g of gs) {
      g.pos[c] -= x;
      g.vel[c] -= v;
    }
  }
}

export function scenarioGalaxies(scenario: Scenario, st: Structure, rand: Rand): GalaxySpec[] {
  const jitter = (x: number, amount: number) => x + (rand() * 2 - 1) * amount;
  switch (scenario) {
    case 'spiral':
      return [disk(st, 1)];
    case 'barred':
      // A heavy, cold disk in a light halo is unstable to a bar within a few turns.
      return [disk(st, 1, { haloMass: st.halo * 0.3, haloScale: 5, toomreQ: st.toomreQ * 0.8, bulgeMass: st.bulge * 0.4 })];
    case 'flyby': {
      // A small companion on a prograde, nearly in-plane parabolic pass
      // raises two grand-design arms and a bridge.
      const main = disk(st, 1.3);
      const comp = elliptical(st, 0.32, { haloScale: 1.2 });
      encounter(main, comp, jitter(6.5, 0.5), 15);
      main.inclination = jitter(0.25, 0.1);
      main.node = jitter(0.3, 0.3);
      const gs = [main, comp];
      centre(gs);
      return gs;
    }
    case 'merger': {
      // Two equal spirals on a parabolic orbit, both prograde and tilted
      // differently: long tidal tails, a bridge, then coalescence.
      const a = disk(st, 1);
      const b = disk(st, 1);
      encounter(a, b, jitter(3.5, 0.4), 22);
      a.inclination = jitter(0.35, 0.12);
      a.node = jitter(-0.6, 0.3);
      b.inclination = jitter(1.0, 0.15);
      b.node = jitter(0.9, 0.3);
      const gs = [a, b];
      centre(gs);
      return gs;
    }
    case 'ring': {
      // A compact galaxy plunging through a face-on disk near its centre
      // sends an expanding ring of compressed stars and gas outwards.
      const target = disk(st, 1.2, { gas: Math.max(st.gas, 0.12) });
      const bullet = elliptical(st, 0.45, { haloScale: 0.8, bulgeScale: 0.2 });
      const off = 0.35 + rand() * 0.3, ang = rand() * Math.PI * 2;
      bullet.pos = [off * Math.cos(ang), off * Math.sin(ang), 16];
      bullet.vel = [0.05 * (rand() - 0.5), 0.05 * (rand() - 0.5), -1.25];
      const gs = [target, bullet];
      centre(gs);
      return gs;
    }
    case 'group': {
      // Four galaxies of different sizes, slightly sub-virial, falling together.
      const gs = [
        disk(st, 1.1),
        disk(st, 0.6, { spin: -1 }),
        elliptical(st, 0.5),
        disk(st, 0.35),
      ];
      const R = 18;
      gs.forEach((g, i) => {
        const ang = (i / gs.length) * Math.PI * 2 + rand() * 0.8;
        const r = R * (0.65 + rand() * 0.45);
        g.pos = [r * Math.cos(ang), r * Math.sin(ang), (rand() - 0.5) * 6];
        // a slow swirl so they do not fall straight in
        const v = 0.22 + rand() * 0.08;
        g.vel = [-v * Math.sin(ang), v * Math.cos(ang), (rand() - 0.5) * 0.1];
        g.inclination = rand() * 1.4;
        g.node = rand() * Math.PI * 2;
      });
      centre(gs);
      return gs;
    }
  }
}

// ---- sampling -----------------------------------------------------------

function gaussian(rand: Rand): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Radius from an exponential disk of scale rd, truncated at rmax. */
function sampleDiskRadius(rand: Rand, rd: number, rmax: number): number {
  for (;;) {
    const r = -rd * Math.log(Math.max(rand(), 1e-12) * Math.max(rand(), 1e-12));
    if (r < rmax) return r;
  }
}

/** Height from a sech^2(z / z0) layer. */
function sampleHeight(rand: Rand, z0: number): number {
  const u = Math.min(Math.max(rand(), 1e-6), 1 - 1e-6);
  return z0 * Math.atanh(2 * u - 1);
}

function basisOf(g: GalaxySpec): number[] {
  const ci = Math.cos(g.inclination), si = Math.sin(g.inclination);
  const cn = Math.cos(g.node), sn = Math.sin(g.node);
  // Rz(node) * Rx(inclination)
  return [cn, -sn * ci, sn * si, sn, cn * ci, -cn * si, 0, si, ci];
}

function rotate(b: number[], v: Vec3): Vec3 {
  return [b[0] * v[0] + b[1] * v[1] + b[2] * v[2], b[3] * v[0] + b[4] * v[1] + b[5] * v[2], b[6] * v[0] + b[7] * v[1] + b[8] * v[2]];
}

const TABLE_SIZE = 96;

/**
 * Rotation curve of a disk from its halo and bulge plus the actual sources
 * (azimuthally averaged, with the same softening as the simulation).
 */
export function rotationTable(
  g: GalaxySpec,
  local: Float64Array,
  count: number,
  sourceMass: number,
  softening: number,
): RotationTable {
  const rmax = 7.5 * g.diskScale;
  const radius = new Float64Array(TABLE_SIZE);
  const vc2 = new Float64Array(TABLE_SIZE);
  const e2 = softening * softening;
  const AZ = 12;
  const halo = { haloMass: g.haloMass, haloScale: g.haloScale, bulgeMass: g.bulgeMass, bulgeScale: g.bulgeScale };
  for (let k = 0; k < TABLE_SIZE; k++) {
    const R = (rmax * (k + 0.5)) / TABLE_SIZE;
    radius[k] = R;
    let aR = haloFactor(R, halo) * R;
    if (count > 0) {
      let sum = 0;
      for (let q = 0; q < AZ; q++) {
        const phi = ((q + 0.5) / AZ) * Math.PI * 2;
        const cx = Math.cos(phi), cy = Math.sin(phi);
        const x = R * cx, y = R * cy;
        for (let j = 0; j < count; j++) {
          const dx = local[j * 3] - x, dy = local[j * 3 + 1] - y, dz = local[j * 3 + 2];
          const r2 = dx * dx + dy * dy + dz * dz + e2;
          // inward radial component
          sum -= ((dx * cx + dy * cy) * sourceMass) / (r2 * Math.sqrt(r2));
        }
      }
      aR += sum / AZ;
    }
    vc2[k] = Math.max(0, R * aR);
  }
  // Light smoothing removes source shot noise before differentiating.
  const sm = vc2.slice();
  for (let k = 1; k < TABLE_SIZE - 1; k++) sm[k] = 0.25 * vc2[k - 1] + 0.5 * vc2[k] + 0.25 * vc2[k + 1];
  const kappa2 = new Float64Array(TABLE_SIZE);
  for (let k = 0; k < TABLE_SIZE; k++) {
    const a = Math.max(0, k - 1), b = Math.min(TABLE_SIZE - 1, k + 1);
    const d = (sm[b] - sm[a]) / (radius[b] - radius[a]);
    const R = radius[k];
    kappa2[k] = Math.max(1e-6, d / R + (2 * sm[k]) / (R * R));
  }
  return { radius, vc2: sm, kappa2 };
}

export function interpTable(t: RotationTable, key: 'vc2' | 'kappa2', R: number): number {
  const n = t.radius.length;
  const dr = t.radius[1] - t.radius[0];
  const x = R / dr - 0.5;
  if (x <= 0) {
    // v_c^2 vanishes like R^2 near the centre; kappa^2 tends to a constant.
    return key === 'vc2' ? t.vc2[0] * (R / t.radius[0]) ** 2 : t.kappa2[0];
  }
  if (x >= n - 1) {
    const last = t[key][n - 1];
    // Beyond the table v_c^2 falls off like 1 / R (point-mass tail).
    return key === 'vc2' ? last * (t.radius[n - 1] / R) : last * (t.radius[n - 1] / R) ** 3;
  }
  const i = Math.floor(x), f = x - i;
  return t[key][i] * (1 - f) + t[key][i + 1] * f;
}

/** Isotropic Jeans dispersion of a Hernquist bulge in the total potential, tabulated in log r. */
function bulgeDispersion(g: GalaxySpec): (r: number) => number {
  const a = g.bulgeScale;
  const halo = { haloMass: g.haloMass, haloScale: g.haloScale, bulgeMass: g.bulgeMass, bulgeScale: g.bulgeScale };
  const rd = g.diskScale;
  const accel = (r: number) => {
    const diskIn = g.diskMass * (1 - (1 + r / rd) * Math.exp(-r / rd));
    return (haloEnclosed(r, halo) + diskIn) / (r * r);
  };
  const rho = (r: number) => 1 / (r * (r + a) ** 3);
  const n = 80;
  const lo = Math.log(0.005 * a), hi = Math.log(400 * a);
  const rs: number[] = [], s2: number[] = [];
  // integrate rho * a from the outside in
  let integral = 0;
  let prevR = Math.exp(hi), prevF = rho(prevR) * accel(prevR);
  const values: Array<[number, number]> = [];
  for (let k = n; k >= 0; k--) {
    const r = Math.exp(lo + ((hi - lo) * k) / n);
    const f = rho(r) * accel(r);
    integral += 0.5 * (f + prevF) * (prevR - r);
    prevR = r;
    prevF = f;
    values.push([r, integral / rho(r)]);
  }
  values.reverse();
  for (const [r, s] of values) {
    rs.push(Math.log(r));
    s2.push(s);
  }
  return (r: number) => {
    const x = Math.log(Math.max(r, 1e-6));
    const t = ((x - lo) / (hi - lo)) * n;
    const i = Math.max(0, Math.min(n - 1, Math.floor(t)));
    const f = Math.max(0, Math.min(1, t - i));
    return Math.sqrt(Math.max(0, s2[i] * (1 - f) + s2[i + 1] * f));
  };
}

interface PopulationShape {
  scale: number;
  rmax: number;
  /** Dispersion relative to the old disk. */
  coldness: number;
}

/** Disk velocity at a local position: mean rotation with asymmetric drift, plus Gaussian dispersions. */
function diskVelocity(
  rand: Rand,
  g: GalaxySpec,
  table: RotationTable,
  x: number,
  y: number,
  pop: PopulationShape,
  sigmaScale = 1,
): Vec3 {
  const R = Math.max(Math.hypot(x, y), 1e-4);
  const vc2 = interpTable(table, 'vc2', R);
  const k2 = interpTable(table, 'kappa2', R);
  const omega2 = Math.max(vc2 / (R * R), 1e-8);
  const rd = g.diskScale;
  const sigma0 = g.diskMass / (2 * Math.PI * rd * rd * (1 - 6 * Math.exp(-5)));
  const surface = sigma0 * Math.exp(-R / rd);
  const vc = Math.sqrt(vc2);
  let sR = (g.toomreQ * 3.36 * surface) / Math.sqrt(k2);
  sR = Math.min(sR, 0.35 * vc + 0.02) * pop.coldness * sigmaScale;
  const sPhi = sR * Math.min(1, Math.sqrt(k2 / (4 * omega2)));
  const sZ = Math.sqrt(Math.PI * surface * g.thickness * rd) * pop.coldness * sigmaScale;
  const drift = 1 - k2 / (4 * omega2) - (2 * R) / pop.scale;
  const vphi = Math.sqrt(Math.max(0, vc2 + sR * sR * drift));
  const vr = gaussian(rand) * sR;
  const vp = (vphi + gaussian(rand) * sPhi) * g.spin;
  const vz = gaussian(rand) * sZ;
  const cx = x / R, cy = y / R;
  return [vr * cx - vp * cy, vr * cy + vp * cx, vz];
}

/** A star's brightness: log-normal with a sprinkling of giants. */
function brightness(rand: Rand, boost = 1): number {
  const b = Math.exp(0.55 * gaussian(rand) - 0.15);
  return (rand() < 0.015 ? b * 4 : b) * boost;
}

export interface GenerateDebug {
  /** Skip the dispersions entirely: a cold disk on circular orbits. */
  cold?: boolean;
}

/**
 * Build the full initial state for a scenario. Sources come first (in
 * galaxy order), then every galaxy's tracers.
 */
export function generate(opts: GenerateOptions, debug: GenerateDebug = {}): InitialState {
  const rand = mulberry32(opts.seed * 7919 + 17);
  const specs = scenarioGalaxies(opts.scenario, opts.structure, rand).slice(0, MAX_GALAXIES);
  const N = Math.max(1, Math.floor(opts.stars));
  const diskTotal = specs.reduce((s, g) => s + g.diskMass, 0);
  const M = diskTotal > 0 ? Math.min(Math.max(0, Math.floor(opts.sources)), N) : 0;
  const sourceMass = M > 0 ? diskTotal / M : 0;
  const sigmaScale = debug.cold ? 0 : 1;

  // Share out sources by disk mass and tracers by light (largest remainder).
  const share = (total: number, weights: number[]) => {
    const sum = weights.reduce((a, b) => a + b, 0);
    if (sum <= 0) return weights.map(() => 0);
    const raw = weights.map((w) => (total * w) / sum);
    const out = raw.map(Math.floor);
    let left = total - out.reduce((a, b) => a + b, 0);
    raw.map((r, i) => [r - Math.floor(r), i] as const).sort((p, q) => q[0] - p[0]).forEach(([, i]) => {
      if (left > 0) {
        out[i]++;
        left--;
      }
    });
    return out;
  };
  const sourceCounts = share(M, specs.map((g) => g.diskMass));
  const tracerCounts = share(N - M, specs.map((g) => g.light));

  const pos = new Float32Array(N * 4);
  const vel = new Float32Array(N * 4);
  const attr = new Float32Array(N * 4);
  const galaxies: GalaxyInfo[] = [];
  let sourceCursor = 0;
  let tracerCursor = M;

  specs.forEach((g, gi) => {
    const basis = basisOf(g);
    const rd = g.diskScale;
    const z0 = g.thickness * rd;
    const old: PopulationShape = { scale: rd, rmax: 5 * rd, coldness: 1 };
    const young: PopulationShape = { scale: 1.15 * rd, rmax: 5.5 * rd, coldness: 0.3 };
    const gas: PopulationShape = { scale: 1.6 * rd, rmax: 6.5 * rd, coldness: 0.15 };

    // 1. source positions in the disk frame
    const ns = sourceCounts[gi];
    const local = new Float64Array(ns * 3);
    for (let j = 0; j < ns; j++) {
      const R = sampleDiskRadius(rand, rd, old.rmax);
      const phi = rand() * Math.PI * 2;
      local[j * 3] = R * Math.cos(phi);
      local[j * 3 + 1] = R * Math.sin(phi);
      local[j * 3 + 2] = sampleHeight(rand, z0);
    }
    // 2. the rotation curve they and the halo make
    const table = rotationTable(g, local, ns, sourceMass, opts.softening);
    const bulgeSigma = g.bulgeMass > 0 ? bulgeDispersion(g) : () => 0;
    const halo = { haloMass: g.haloMass, haloScale: g.haloScale, bulgeMass: g.bulgeMass, bulgeScale: g.bulgeScale };

    const place = (i: number, p: Vec3, v: Vec3, population: number, bright: number) => {
      const wp = rotate(basis, p), wv = rotate(basis, v);
      pos.set([wp[0] + g.pos[0], wp[1] + g.pos[1], wp[2] + g.pos[2], 0], i * 4);
      vel.set([wv[0] + g.vel[0], wv[1] + g.vel[1], wv[2] + g.vel[2], UNSET_DENSITY], i * 4);
      attr.set([population, rand(), gi, bright], i * 4);
    };

    // 3. sources
    const s0 = sourceCursor;
    for (let j = 0; j < ns; j++) {
      const x = local[j * 3], y = local[j * 3 + 1], z = local[j * 3 + 2];
      place(sourceCursor++, [x, y, z], diskVelocity(rand, g, table, x, y, old, sigmaScale), POP.disk, brightness(rand));
    }

    // 4. tracers: bulge, old disk, young disk, gas
    const nt = tracerCounts[gi];
    const t0 = tracerCursor;
    const bulgeShare = g.bulgeMass > 0 ? Math.min(0.85, Math.max(0.04, (0.7 * g.bulgeMass) / (g.bulgeMass + g.diskMass))) : 0;
    const diskShare = g.diskMass > 0 ? 1 - bulgeShare : 0;
    const nb = g.diskMass > 0 ? Math.round(nt * bulgeShare) : nt;
    const ng = Math.round(nt * diskShare * g.gas);
    const ny = Math.round(nt * diskShare * g.young);
    for (let k = 0; k < nt; k++) {
      const i = tracerCursor++;
      if (k < nb) {
        // Hernquist bulge: r = a s / (1 - s) with s = sqrt(u), truncated
        const a = g.bulgeScale;
        let r = 0;
        do {
          const s = Math.sqrt(rand());
          r = (a * s) / (1 - s + 1e-9);
        } while (r > 12 * a);
        const ct = 2 * rand() - 1, st = Math.sqrt(1 - ct * ct), ph = rand() * Math.PI * 2;
        const p: Vec3 = [r * st * Math.cos(ph), r * st * Math.sin(ph), r * ct];
        const sig = bulgeSigma(r) * sigmaScale;
        const vesc = Math.sqrt(2 * Math.max(0, g.haloMass / (r + g.haloScale) + g.bulgeMass / (r + g.bulgeScale)));
        let v: Vec3;
        do v = [gaussian(rand) * sig, gaussian(rand) * sig, gaussian(rand) * sig];
        while (Math.hypot(v[0], v[1], v[2]) > 0.9 * vesc && sig > 0);
        if (sig === 0 && debug.cold) {
          // a cold bulge star: circular orbit in the halo-body field only
          const vcirc = Math.sqrt(haloFactor(r, halo) * r * r);
          const t: Vec3 = [-p[1], p[0], 0];
          const tl = Math.hypot(t[0], t[1]) || 1;
          v = [(t[0] / tl) * vcirc, (t[1] / tl) * vcirc, 0];
        }
        // a little net rotation in the disk's sense
        const R = Math.hypot(p[0], p[1]);
        if (R > 1e-6) {
          const vrot = 0.25 * sig * g.spin * Math.min(1, R / a);
          v[0] -= (vrot * p[1]) / R;
          v[1] += (vrot * p[0]) / R;
        }
        place(i, p, v, POP.bulge, brightness(rand, 0.9));
        continue;
      }
      const kind = k < nb + ng ? POP.gas : k < nb + ng + ny ? POP.young : POP.disk;
      const shape = kind === POP.gas ? gas : kind === POP.young ? young : old;
      const zScale = kind === POP.gas ? 0.15 : kind === POP.young ? 0.35 : 1;
      const R = sampleDiskRadius(rand, shape.scale, shape.rmax);
      const phi = rand() * Math.PI * 2;
      const x = R * Math.cos(phi), y = R * Math.sin(phi), z = sampleHeight(rand, z0 * zScale);
      const v = diskVelocity(rand, g, table, x, y, shape, sigmaScale);
      place(i, [x, y, z], v, kind, brightness(rand, kind === POP.young ? 1.25 : 1));
    }

    galaxies.push({ spec: g, sourceRange: [s0, s0 + ns], tracerRange: [t0, t0 + nt], basis, table });
  });

  const halos: HaloBody[] = specs.map((g) => ({
    pos: [...g.pos] as Vec3,
    vel: [...g.vel] as Vec3,
    haloMass: g.haloMass,
    haloScale: g.haloScale,
    bulgeMass: g.bulgeMass,
    bulgeScale: g.bulgeScale,
  }));

  return { pos, vel, attr, count: N, sources: M, sourceMass, halos, galaxies };
}
