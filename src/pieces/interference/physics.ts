// The wave physics of the piece in plain TypeScript: phased-array beam
// steering and focusing, the far-field array factor and its lobes, the
// superposition of point sources the analytic shader evaluates, and a CPU
// reference of the time-domain wave step the GPU solver runs.
//
// Units: lengths in screen heights, angles in radians, phases in radians.

export const TAU = Math.PI * 2;

/** One coherent point source: position, drive phase and amplitude. */
export interface Emitter {
  x: number;
  y: number;
  phase: number;
  amp: number;
}

export type Vec2 = [number, number];

// ---- linear arrays and the array factor -------------------------------------

/**
 * Normalised array factor of a linear array of equally spaced elements with
 * a progressive phase lag Δφ from one element to the next (element n is
 * driven with phase −nΔφ):
 *
 *   AF(θ) = |Σ wₙ exp(i n (k d sin θ − Δφ))| / Σ wₙ
 *
 * θ is measured from broadside. The main lobe is where every term is in
 * phase: k d sin θ = Δφ, so sin θ = Δφ / (k d).
 */
export function arrayFactor(theta: number, kd: number, dphi: number, weights: readonly number[]): number {
  const psi = kd * Math.sin(theta) - dphi;
  let re = 0, im = 0, total = 0;
  for (let n = 0; n < weights.length; n++) {
    re += weights[n] * Math.cos(n * psi);
    im += weights[n] * Math.sin(n * psi);
    total += weights[n];
  }
  return Math.hypot(re, im) / total;
}

/** The steering angle a phase lag gives (null when |Δφ| > kd: no beam in real space). */
export function steeringAngle(kd: number, dphi: number): number | null {
  const s = dphi / kd;
  return Math.abs(s) <= 1 ? Math.asin(s) : null;
}

/** Phase lag between neighbours that steers a beam to θ. */
export function steeringLag(kd: number, theta: number): number {
  return kd * Math.sin(theta);
}

export interface Lobe {
  theta: number;
  /** Peak level relative to the strongest lobe, dB. */
  db: number;
}

/**
 * Every lobe (local maximum) of a pattern over the visible region
 * θ ∈ [−π/2, π/2], sampled finely, strongest first.
 */
export function lobes(pattern: (theta: number) => number, samples = 40001): Lobe[] {
  const v = new Float64Array(samples);
  const th = (i: number) => -Math.PI / 2 + (Math.PI * i) / (samples - 1);
  for (let i = 0; i < samples; i++) v[i] = pattern(th(i));
  const peaks: { theta: number; value: number }[] = [];
  for (let i = 0; i < samples; i++) {
    const left = i > 0 ? v[i - 1] : -Infinity;
    const right = i < samples - 1 ? v[i + 1] : -Infinity;
    if (v[i] > left && v[i] >= right && v[i] > 1e-9) peaks.push({ theta: th(i), value: v[i] });
  }
  const top = Math.max(...peaks.map((p) => p.value));
  return peaks
    .map((p) => ({ theta: p.theta, db: 20 * Math.log10(p.value / top) }))
    .sort((a, b) => b.db - a.db);
}

/**
 * Element weights for an array of `count` elements (count may be fractional
 * while it animates: the last element fades in). taper 0 is uniform, 1 a
 * full Hann window over the array.
 */
export function elementWeights(count: number, taper: number): number[] {
  const m = Math.max(1, Math.ceil(count - 1e-9));
  const w: number[] = [];
  for (let i = 0; i < m; i++) {
    const s = (i - (count - 1) / 2) / (count + 1); // in (-0.5, 0.5)
    const hann = 0.5 + 0.5 * Math.cos(TAU * s);
    const edge = i === m - 1 ? Math.min(1, count - (m - 1)) : 1;
    w.push(edge * (1 - taper + taper * hann));
  }
  return w;
}

// ---- driving phases ----------------------------------------------------------

/**
 * Phases that steer a far-field beam along the unit vector `dir`: each
 * element is advanced by its path difference so the wavefronts leave in
 * step. With elements on a line this is the progressive lag of steeringLag.
 */
export function steerPhases(elements: readonly Vec2[], center: Vec2, dir: Vec2, k: number): number[] {
  return elements.map(([x, y]) => -k * ((x - center[0]) * dir[0] + (y - center[1]) * dir[1]));
}

/** Phases that focus on a point: every element's wave arrives there in phase. */
export function focusPhases(elements: readonly Vec2[], center: Vec2, focus: Vec2, k: number): number[] {
  const ref = Math.hypot(center[0] - focus[0], center[1] - focus[1]);
  return elements.map(([x, y]) => k * (Math.hypot(x - focus[0], y - focus[1]) - ref));
}

// ---- superposition -------------------------------------------------------------

/**
 * Amplitude falloff of a 2D (cylindrical) wave: 1 at the source and
 * √(λ / r) far from it, the far-field decay of the 2D Green's function.
 */
export function spreading(r: number, k: number): number {
  return 1 / Math.sqrt(1 + (r * k) / TAU);
}

/**
 * Complex field (the analytic signal) of a set of emitters at a point, at
 * the moment the sources' common phase is `phase0`:
 *
 *   A = Σ aₙ s(rₙ) exp(i(phase0 − k rₙ + φₙ))
 *
 * Its real part is the instantaneous field and |A|² the time-averaged
 * intensity. This is what the analytic field shader evaluates per pixel.
 */
export function fieldAt(emitters: readonly Emitter[], x: number, y: number, k: number, phase0 = 0): Vec2 {
  let re = 0, im = 0;
  for (const e of emitters) {
    const r = Math.hypot(x - e.x, y - e.y);
    const a = e.amp * spreading(r, k);
    const ph = phase0 - k * r + e.phase;
    re += a * Math.cos(ph);
    im += a * Math.sin(ph);
  }
  return [re, im];
}

/** Far-field pattern (plane-wave limit of fieldAt) along the unit vector `dir`, normalised to Σ aₙ. */
export function farField(emitters: readonly Emitter[], dir: Vec2, k: number): number {
  let re = 0, im = 0, total = 0;
  for (const e of emitters) {
    const ph = e.phase + k * (e.x * dir[0] + e.y * dir[1]);
    re += e.amp * Math.cos(ph);
    im += e.amp * Math.sin(ph);
    total += e.amp;
  }
  return Math.hypot(re, im) / total;
}

// ---- time-domain wave equation -----------------------------------------------

/**
 * The 2D scalar wave equation u_tt = c² ∇²u, leapfrog in time with the
 * five-point Laplacian. The scheme is stable when the Courant number
 * C = c Δt / h is at most 1/√2.
 */
export const CFL_LIMIT = Math.SQRT1_2;

/** Courant number the piece runs at, comfortably inside the limit. */
export const COURANT = 0.5;

export interface WaveGrid {
  nx: number;
  ny: number;
  /** Current and previous field. */
  u: Float32Array;
  prev: Float32Array;
  /** Squared wave speed relative to the fastest medium (0 = wall). */
  c2: Float32Array;
  /** Damping per step (sponge layers and loss). */
  damp: Float32Array;
}

/**
 * One leapfrog step on the CPU, the same update the GPU solver makes:
 *
 *   u⁺ = (2u − (1 − σ) u⁻ + C² c² ∇²u) / (1 + σ)
 *
 * Wall cells (c² = 0) stay at zero, which reflects waves with a sign flip.
 * Edges mirror their neighbour (zero gradient).
 */
export function waveStep(g: WaveGrid, courant: number): void {
  const { nx, ny, u, prev, c2, damp } = g;
  const next = new Float32Array(nx * ny);
  const c = courant * courant;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (c2[k] <= 0) continue;
      const l = u[j * nx + Math.max(i - 1, 0)];
      const r = u[j * nx + Math.min(i + 1, nx - 1)];
      const d = u[Math.max(j - 1, 0) * nx + i];
      const t = u[Math.min(j + 1, ny - 1) * nx + i];
      const lap = l + r + d + t - 4 * u[k];
      const s = damp[k];
      next[k] = (2 * u[k] - (1 - s) * prev[k] + c * c2[k] * lap) / (1 + s);
    }
  }
  g.prev = u;
  g.u = next;
}

/** Discrete energy of the leapfrog scheme (kinetic plus potential), conserved without damping. */
export function waveEnergy(g: WaveGrid, courant: number): number {
  const { nx, ny, u, prev } = g;
  let e = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const v = u[k] - prev[k];
      e += v * v;
      if (i + 1 < nx) e += courant * courant * (u[k + 1] - u[k]) * (prev[k + 1] - prev[k]);
      if (j + 1 < ny) e += courant * courant * (u[k + nx] - u[k]) * (prev[k + nx] - prev[k]);
    }
  }
  return e;
}

/**
 * Phase speed of a plane wave in the leapfrog scheme, relative to c, for a
 * wave of `cells` grid cells per wavelength travelling along a grid axis.
 * From the dispersion relation sin(ωΔt/2) = C sin(kh/2).
 */
export function numericalSpeed(cells: number, courant: number): number {
  const kh = TAU / cells;
  const w = 2 * Math.asin(courant * Math.sin(kh / 2));
  return w / (courant * kh);
}
