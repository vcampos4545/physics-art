// The flock: Reynolds boids on the CPU with a uniform spatial grid for
// neighbour lookup, plus predators, obstacles and environmental forces.
//
// Each agent sums weighted steering forces. A steering force is Reynolds'
// "desired velocity minus current velocity", capped at the species' max
// force:
//   separation  away from neighbours closer than the separation radius,
//               weighted by how close they are (seen all round)
//   alignment   toward the mean velocity of neighbours within the
//               alignment radius and the field of view
//   cohesion    toward the centroid of neighbours within the cohesion
//               radius and the field of view
// Other species count toward alignment and cohesion in proportion to the
// species' kinship (1 = as if their own), and a negative kinship turns them
// into something to flee. In a crowd each agent reads an even sample of about
// `maxNeighbors` of its neighbours, which bounds the work per agent.

import { createNoise3D } from '../../lib/noise';
import { mulberry32 } from '../../lib/random';
import { type Obstacle, FlowField, attractorsAt, layoutObstacles, windAt } from './environment';
import { SpatialGrid } from './grid';
import { type FlockSettings, MAX_OBSTACLES, MAX_PREDATORS, MAX_SPECIES, activeSpecies } from './settings';

export interface PointerInput {
  active: boolean;
  x: number;
  y: number;
}

/** Per-species parameters unpacked into flat arrays for the hot loop. */
interface SpeciesTable {
  count: number;
  sepW: Float64Array;
  sepR: Float64Array;
  aliW: Float64Array;
  aliR2: Float64Array;
  cohW: Float64Array;
  cohR: Float64Array;
  cohR2: Float64Array;
  /** Squared reach of the widest of the three radii. */
  reach2: Float64Array;
  cosView: Float64Array;
  maxSpeed: Float64Array;
  maxForce: Float64Array;
  kin: Float64Array;
}

const table = (): SpeciesTable => {
  const f = () => new Float64Array(MAX_SPECIES);
  return { count: 1, sepW: f(), sepR: f(), aliW: f(), aliR2: f(), cohW: f(), cohR: f(), cohR2: f(), reach2: f(), cosView: f(), maxSpeed: f(), maxForce: f(), kin: f() };
};

/** Flow-field speed to acceleration: how hard the current steers an agent. */
export const FLOW_GAIN = 4;
/** Strength of the turn back at the very edge, in max forces (steer edges). */
const EDGE_GAIN = 6;

/** Share of a 3x3 block of reach-sized cells that lies within reach of its centre (pi / 9). */
const BLOCK_REACH_SHARE = Math.PI / 9;

const BLOCK_DX = new Int32Array([-1, 0, 1, -1, 0, 1, -1, 0, 1]);
const BLOCK_DY = new Int32Array([-1, -1, -1, 0, 0, 0, 1, 1, 1]);

/** Index of cell q (0..8) of the 3x3 block around (cx, cy), or -1 off a non-wrapping edge. */
function blockCell(q: number, cx: number, cy: number, cols: number, rows: number, wrap: boolean): number {
  let rx = cx + BLOCK_DX[q];
  let ry = cy + BLOCK_DY[q];
  if (wrap) {
    rx = rx < 0 ? rx + cols : rx >= cols ? rx - cols : rx;
    ry = ry < 0 ? ry + rows : ry >= rows ? ry - rows : ry;
  } else if (rx < 0 || rx >= cols || ry < 0 || ry >= rows) {
    return -1;
  }
  return ry * cols + rx;
}

// Scratch for turnAndThrottle(): the new velocity.
export let turnX = 0;
export let turnY = 0;

// Scratch for steer(): the force it returns.
let steerX = 0;
let steerY = 0;

/**
 * Reynolds steering toward direction (dx, dy): desired velocity at max speed
 * minus the current velocity, capped at maxForce, then scaled by `scale`.
 * Result in steerX, steerY.
 */
function steer(dx: number, dy: number, vx: number, vy: number, maxSpeed: number, maxForce: number, scale: number): void {
  const m = Math.sqrt(dx * dx + dy * dy);
  if (m < 1e-12 || scale === 0) {
    steerX = steerY = 0;
    return;
  }
  let sx = (dx / m) * maxSpeed - vx;
  let sy = (dy / m) * maxSpeed - vy;
  const s = Math.sqrt(sx * sx + sy * sy);
  if (s > maxForce) {
    sx *= maxForce / s;
    sy *= maxForce / s;
  }
  steerX = sx * scale;
  steerY = sy * scale;
}

/**
 * Apply acceleration (ax, ay) to velocity (vx, vy) over dt, keeping the
 * speed within [lo, hi]. The part of the acceleration along the heading
 * changes speed and the rest turns. Deceleration that the speed floor
 * blocks is turned into a turn instead (toward the side the sideways force
 * already points, or `side` when there is none), so an agent meeting a head-on
 * force banks away rather than flying straight into it. Result in turnX, turnY.
 */
export function turnAndThrottle(vx: number, vy: number, ax: number, ay: number, dt: number, lo: number, hi: number, side: number): void {
  let s = Math.sqrt(vx * vx + vy * vy);
  let hx = 1, hy = 0;
  if (s > 1e-9) {
    hx = vx / s;
    hy = vy / s;
  } else {
    s = 0;
    const m = Math.sqrt(ax * ax + ay * ay);
    if (m > 1e-12) (hx = ax / m), (hy = ay / m);
  }
  const at = ax * hx + ay * hy;
  let nx = ax - at * hx, ny = ay - at * hy;
  let ns = s + at * dt;
  if (ns < lo) {
    if (at < 0) {
      const blocked = Math.min(-at, (lo - ns) / dt);
      const lateral = nx * -hy + ny * hx;
      const dir = lateral > 1e-12 ? 1 : lateral < -1e-12 ? -1 : side;
      nx += -hy * dir * blocked;
      ny += hx * dir * blocked;
    }
    ns = lo;
  } else if (ns > hi) {
    ns = hi;
  }
  const base = Math.max(s, lo);
  const dx = hx * base + nx * dt, dy = hy * base + ny * dt;
  const m = Math.sqrt(dx * dx + dy * dy) || 1;
  turnX = (dx / m) * ns;
  turnY = (dy / m) * ns;
}

export class Flock {
  readonly n: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  /** Positions at the start of the last step: each trail segment runs prev -> current. */
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly species: Uint8Array;
  /** Per-agent brightness weight for the trails, in (0, 1]. */
  readonly weight: Float32Array;
  /** Acceleration from the last step (exposed for tests). */
  readonly ax: Float32Array;
  readonly ay: Float32Array;
  readonly grid = new SpatialGrid();

  readonly predators = {
    count: 0,
    x: new Float32Array(MAX_PREDATORS),
    y: new Float32Array(MAX_PREDATORS),
    vx: new Float32Array(MAX_PREDATORS),
    vy: new Float32Array(MAX_PREDATORS),
    px: new Float32Array(MAX_PREDATORS),
    py: new Float32Array(MAX_PREDATORS),
    /** Seconds left coasting after a strike before the next hunt. */
    rest: new Float32Array(MAX_PREDATORS),
    target: new Int32Array(MAX_PREDATORS).fill(-1),
  };

  /** Obstacles from the preset layout. */
  layoutObstacles: Obstacle[] = [];
  /** Obstacles placed with the pointer; kept across layout changes until cleared. */
  placedObstacles: Obstacle[] = [];
  readonly flow: FlowField;
  time = 0;
  /** Number of neighbour pairs examined in the last step (a cost measure). */
  pairChecks = 0;

  private readonly spec = table();
  private readonly noise: (x: number, y: number, z: number) => number;
  private readonly rand: () => number;
  private readonly query: number[] = [];
  /** Cell indices of the 3x3 block around the agent being processed. */
  private readonly block = new Int32Array(9);
  private wind: [number, number] = [0, 0];
  private attractors: Array<[number, number]> = [];

  constructor(
    s: FlockSettings,
    /** World width (canvas aspect); the world is one unit tall. */
    readonly width: number,
    count: number = s.flock.count,
  ) {
    this.n = count;
    this.x = new Float32Array(count);
    this.y = new Float32Array(count);
    this.vx = new Float32Array(count);
    this.vy = new Float32Array(count);
    this.px = new Float32Array(count);
    this.py = new Float32Array(count);
    this.ax = new Float32Array(count);
    this.ay = new Float32Array(count);
    this.species = new Uint8Array(count);
    this.weight = new Float32Array(count);
    this.rand = mulberry32(s.seed);
    this.noise = createNoise3D(s.seed);
    this.flow = new FlowField(width, s.seed);
    this.assignSpecies(s);
    this.scatter(s);
    this.spawnPredators(s);
    this.relayout(s);
  }

  get obstacles(): Obstacle[] {
    return this.layoutObstacles.length + this.placedObstacles.length > MAX_OBSTACLES
      ? [...this.layoutObstacles, ...this.placedObstacles].slice(-MAX_OBSTACLES)
      : [...this.layoutObstacles, ...this.placedObstacles];
  }

  /** Share the population between the active species in proportion to their shares. */
  private assignSpecies(s: FlockSettings): void {
    const sp = activeSpecies(s);
    const total = sp.reduce((a, r) => a + r.share, 0);
    let i = 0;
    let acc = 0;
    sp.forEach((r, k) => {
      acc += r.share / total;
      const end = k === sp.length - 1 ? this.n : Math.round(acc * this.n);
      for (; i < end; i++) this.species[i] = k;
    });
    const jitter = s.trails.brightnessJitter;
    for (let k = 0; k < this.n; k++) {
      const r = this.rand();
      this.weight[k] = 1 - jitter + jitter * (0.08 + 0.92 * r * r);
    }
  }

  /** Start in a few loose groups, each already heading somewhere, so flocks form quickly. */
  private scatter(s: FlockSettings): void {
    const groups = 3 + Math.floor(this.rand() * 4);
    const centers = Array.from({ length: groups }, () => ({
      x: this.width * (0.15 + 0.7 * this.rand()),
      y: 0.15 + 0.7 * this.rand(),
      a: this.rand() * Math.PI * 2,
      r: 0.06 + 0.1 * this.rand(),
    }));
    const sp = activeSpecies(s);
    for (let i = 0; i < this.n; i++) {
      const c = centers[Math.floor(this.rand() * groups)];
      const u = Math.max(this.rand(), 1e-6), v = this.rand();
      const rad = c.r * Math.sqrt(-2 * Math.log(u)) * 0.6;
      this.x[i] = Math.min(Math.max(c.x + rad * Math.cos(6.2831853 * v), 0.001), this.width - 0.001);
      this.y[i] = Math.min(Math.max(c.y + rad * Math.sin(6.2831853 * v), 0.001), 0.999);
      const a = c.a + (this.rand() - 0.5) * 1.2;
      const speed = sp[this.species[i]].maxSpeed * 0.8;
      this.vx[i] = Math.cos(a) * speed;
      this.vy[i] = Math.sin(a) * speed;
      this.px[i] = this.x[i];
      this.py[i] = this.y[i];
    }
  }

  private spawnPredators(s: FlockSettings): void {
    const p = this.predators;
    p.count = Math.min(Math.round(s.predators.count), MAX_PREDATORS);
    for (let k = 0; k < MAX_PREDATORS; k++) {
      const a = this.rand() * Math.PI * 2;
      p.x[k] = p.px[k] = this.width * (0.1 + 0.8 * this.rand());
      p.y[k] = p.py[k] = 0.1 + 0.8 * this.rand();
      p.vx[k] = Math.cos(a) * s.predators.speed * 0.7;
      p.vy[k] = Math.sin(a) * s.predators.speed * 0.7;
      p.rest[k] = 1 + this.rand() * 2;
      p.target[k] = -1;
    }
  }

  /** Re-create the preset obstacles (keeps pointer-placed ones). */
  relayout(s: FlockSettings): void {
    const o = s.obstacles;
    this.layoutObstacles = layoutObstacles(o.layout, o.count, o.size, this.width, s.seed);
    this.predators.count = Math.min(Math.round(s.predators.count), MAX_PREDATORS);
  }

  addObstacle(x: number, y: number, r: number): void {
    this.placedObstacles.push({ x, y, r });
    if (this.placedObstacles.length > MAX_OBSTACLES) this.placedObstacles.shift();
  }

  clearPlacedObstacles(): void {
    this.placedObstacles = [];
  }

  /** The attractor positions used by the last step. */
  get attractorPositions(): ReadonlyArray<[number, number]> {
    return this.attractors;
  }

  private loadSpecies(s: FlockSettings): number {
    const t = this.spec;
    const sp = activeSpecies(s);
    t.count = sp.length;
    let reach = 0;
    sp.forEach((r, k) => {
      t.sepW[k] = r.separation;
      t.sepR[k] = r.separationRadius;
      t.aliW[k] = r.alignment;
      t.aliR2[k] = r.alignmentRadius ** 2;
      t.cohW[k] = r.cohesion;
      t.cohR[k] = r.cohesionRadius;
      t.cohR2[k] = r.cohesionRadius ** 2;
      const rk = Math.max(r.separationRadius, r.alignmentRadius, r.cohesionRadius);
      t.reach2[k] = rk * rk;
      t.cosView[k] = r.viewAngle >= 360 ? -2 : Math.cos(((r.viewAngle / 2) * Math.PI) / 180);
      t.maxSpeed[k] = r.maxSpeed;
      t.maxForce[k] = r.maxForce;
      t.kin[k] = r.kinship;
      reach = Math.max(reach, rk);
    });
    return reach;
  }

  /** Advance the whole world by dt seconds. */
  step(dt: number, s: FlockSettings, pointer?: PointerInput): void {
    if (dt <= 0) return;
    this.time += dt;
    const reach = this.loadSpecies(s);
    const wrap = s.flock.edges === 'wrap';
    this.grid.build(this.x, this.y, this.n, this.width, 1, reach, wrap);
    if (s.flow.enabled) this.flow.update(this.time * s.flow.evolution, s.flow.scale, s.flow.strength);
    this.wind = s.wind.enabled ? windAt(s.wind, this.time, this.noise) : [0, 0];
    this.attractors = s.attractors.enabled ? attractorsAt(Math.round(s.attractors.count), s.attractors.speed, this.time, this.width, s.seed) : [];
    if (s.predators.enabled) this.stepPredators(dt, s);
    this.computeForces(s, pointer);
    this.integrate(dt, s);
  }

  private sortedCache: { sx: Float32Array; sy: Float32Array; svx: Float32Array; svy: Float32Array; ssp: Uint8Array } | null = null;

  /** Gather positions, velocities and species in grid order. */
  private sorted() {
    const n = this.n;
    const c = (this.sortedCache ??= {
      sx: new Float32Array(n),
      sy: new Float32Array(n),
      svx: new Float32Array(n),
      svy: new Float32Array(n),
      ssp: new Uint8Array(n),
    });
    const items = this.grid.items;
    for (let k = 0; k < n; k++) {
      const j = items[k];
      c.sx[k] = this.x[j];
      c.sy[k] = this.y[j];
      c.svx[k] = this.vx[j];
      c.svy[k] = this.vy[j];
      c.ssp[k] = this.species[j];
    }
    return c;
  }

  /** Fill ax, ay with every agent's acceleration for the current state. */
  computeForces(s: FlockSettings, pointer?: PointerInput): void {
    const { x, y, vx, vy, species, ax, ay, grid, spec: t } = this;
    const W = this.width;
    const wrap = grid.wrap;
    const hw = W / 2;
    const cols = grid.cols, rows = grid.rows;
    const start = grid.cellStart;
    const block = this.block;
    // Cell-sorted copies, so a cell's agents are read from contiguous memory.
    // An agent skips itself through the d2 > 0 test (coincident agents are
    // ignored too, which separation could not resolve anyway).
    const { sx, sy, svx, svy, ssp } = this.sorted();
    // About a third of the 3x3 block lies within reach, so reading this many
    // candidates finds about maxNeighbors neighbours.
    const sampleTarget = Math.max(1, Math.round(s.flock.maxNeighbors / BLOCK_REACH_SHARE)) | 0;
    const obstacles = s.obstacles.enabled ? this.obstacles : this.placedObstacles;
    const avoidance = s.obstacles.avoidance;
    const pred = this.predators;
    const npred = s.predators.enabled ? pred.count : 0;
    const fearR = s.predators.fearRadius, fear = s.predators.fear;
    const margin = s.flock.edgeMargin;
    const [windX, windY] = this.wind;
    const flowOn = s.flow.enabled;
    const flow = this.flow;
    const flowVx = flow.vx, flowVy = flow.vy, flowCols = flow.cols;
    const flowSx = (flow.cols - 1) / W, flowSy = flow.rows - 1;
    const flowMaxX = flow.cols - 1.001, flowMaxY = flow.rows - 1.001;
    const attractors = this.attractors;
    const aStrength = s.attractors.strength, swirl = s.attractors.swirl, aRadial = 1 - Math.abs(swirl);
    const pointerOn = !!pointer?.active && s.pointer.mode !== 'obstacle';
    const pr = s.pointer.radius, pStrength = s.pointer.strength, pSign = s.pointer.mode === 'scatter' ? 1 : -1;
    let pairs = 0;

    for (let i = 0; i < this.n; i++) {
      const sp = species[i];
      const xi = x[i], yi = y[i], vxi = vx[i], vyi = vy[i];
      const maxSpeed = t.maxSpeed[sp], maxForce = t.maxForce[sp];
      const sepR = t.sepR[sp], sepR2 = sepR * sepR, aliR2 = t.aliR2[sp];
      const cohR = t.cohR[sp], cohR2 = t.cohR2[sp], reach2 = t.reach2[sp];
      const cosView = t.cosView[sp], kin = t.kin[sp];
      const speed = Math.sqrt(vxi * vxi + vyi * vyi) || 1e-9;
      const hx = vxi / speed, hy = vyi / speed;

      let sepX = 0, sepY = 0;
      let aliX = 0, aliY = 0, aliN = 0;
      let cohX = 0, cohY = 0, cohN = 0;
      let avX = 0, avY = 0;

      // The 3x3 block of cells around the agent holds every neighbour it can
      // reach. In a crowd it reads an even sample of them: every stride-th
      // candidate across the whole block, from a per-agent offset. Sampling
      // the whole block (rather than stopping after the first few) keeps the
      // forces free of any bias toward the agent's own cell, which would
      // otherwise draw the grid's cell edges into the flock.
      const cx = grid.col(xi), cy = grid.row(yi);
      let candidates = 0;
      for (let q = 0; q < 9; q++) {
        const c = blockCell(q, cx, cy, cols, rows, wrap);
        block[q] = c;
        if (c >= 0) candidates += start[c + 1] - start[c];
      }
      let stride = (candidates / sampleTarget) | 0;
      if (stride < 1) stride = 1;
      let skip = i % stride;
      for (let q = 0; q < 9; q++) {
        const c = block[q];
        if (c < 0) continue;
        const end = start[c + 1];
        let k = start[c] + skip;
        for (; k < end; k += stride) {
          let dx = sx[k] - xi, dy = sy[k] - yi;
          if (wrap) {
            if (dx > hw) dx -= W;
            else if (dx < -hw) dx += W;
            if (dy > 0.5) dy -= 1;
            else if (dy < -0.5) dy += 1;
          }
          const d2 = dx * dx + dy * dy;
          pairs++;
          if (d2 >= reach2 || d2 < 1e-14) continue;
          const dist = Math.sqrt(d2);
          if (d2 < sepR2) {
            // Push away, harder the closer the neighbour is.
            const f = (sepR - dist) / (sepR * dist);
            sepX -= dx * f;
            sepY -= dy * f;
          }
          if (dx * hx + dy * hy >= cosView * dist) {
            const w = ssp[k] === sp ? 1 : kin;
            if (w > 0) {
              if (d2 < aliR2) {
                aliX += svx[k] * w;
                aliY += svy[k] * w;
                aliN += w;
              }
              if (d2 < cohR2) {
                cohX += dx * w;
                cohY += dy * w;
                cohN += w;
              }
            } else if (w < 0 && d2 < cohR2) {
              const f = (-w * (cohR - dist)) / (cohR * dist);
              avX -= dx * f;
              avY -= dy * f;
            }
          }
        }
        skip = k - end;
      }
      // Sums over a sample stand for sums over everyone: scale them back up.
      sepX *= stride;
      sepY *= stride;
      avX *= stride;
      avY *= stride;

      let fx = 0, fy = 0;
      if (sepX !== 0 || sepY !== 0) {
        steer(sepX, sepY, vxi, vyi, maxSpeed, maxForce, t.sepW[sp] * Math.min(1, Math.sqrt(sepX * sepX + sepY * sepY)));
        fx += steerX;
        fy += steerY;
      }
      if (aliN > 0) {
        steer(aliX, aliY, vxi, vyi, maxSpeed, maxForce, t.aliW[sp]);
        fx += steerX;
        fy += steerY;
      }
      if (cohN > 0) {
        steer(cohX, cohY, vxi, vyi, maxSpeed, maxForce, t.cohW[sp] * Math.min(1, Math.sqrt(cohX * cohX + cohY * cohY) / cohN / (0.5 * cohR)));
        fx += steerX;
        fy += steerY;
      }
      if (avX !== 0 || avY !== 0) {
        steer(avX, avY, vxi, vyi, maxSpeed, maxForce, Math.max(t.sepW[sp], t.cohW[sp]) * Math.min(1, Math.sqrt(avX * avX + avY * avY)));
        fx += steerX;
        fy += steerY;
      }

      // Flee predators: the closer, the more urgent.
      if (npred > 0) {
        let flX = 0, flY = 0;
        for (let p = 0; p < npred; p++) {
          let dx = xi - pred.x[p], dy = yi - pred.y[p];
          if (wrap) {
            if (dx > hw) dx -= W;
            else if (dx < -hw) dx += W;
            if (dy > 0.5) dy -= 1;
            else if (dy < -0.5) dy += 1;
          }
          const d2 = dx * dx + dy * dy;
          if (d2 >= fearR * fearR || d2 < 1e-14) continue;
          const dist = Math.sqrt(d2);
          const f = (1 - dist / fearR) / dist;
          flX += dx * f;
          flY += dy * f;
        }
        if (flX !== 0 || flY !== 0) {
          steer(flX, flY, vxi, vyi, maxSpeed, maxForce, fear * Math.min(1, Math.sqrt(Math.sqrt(flX * flX + flY * flY))));
          fx += steerX;
          fy += steerY;
        }
      }

      // Obstacles: turn aside from one ahead, and push off when close.
      for (let o = 0; o < obstacles.length; o++) {
        const ob = obstacles[o];
        const dx = xi - ob.x, dy = yi - ob.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1e-9;
        const range = maxSpeed * 0.6 + ob.r * 0.3;
        const surf = dist - ob.r;
        if (surf > range) continue;
        const nx = dx / dist, ny = dy / dist;
        const close = Math.min(1, 1 - surf / range);
        const push = close * close * avoidance * maxForce;
        const approach = Math.max(0, -(hx * nx + hy * ny));
        // Slide past on whichever side the agent is already heading.
        const tside = hx * -ny + hy * nx >= 0 ? 1 : -1;
        fx += push * (nx * (0.35 + 0.65 * approach) - ny * tside * approach);
        fy += push * (ny * (0.35 + 0.65 * approach) + nx * tside * approach);
      }

      if (!wrap) {
        // Inside a band along the edges, wheel back toward the middle (a
        // push straight off the wall would let flocks ride along it).
        const depth = Math.max(margin - xi, xi - W + margin, margin - yi, yi - 1 + margin) / margin;
        if (depth > 0) {
          steer(W / 2 - xi, 0.5 - yi, vxi, vyi, maxSpeed, maxForce, EDGE_GAIN * Math.min(depth, 1.5) ** 2);
          fx += steerX;
          fy += steerY;
        }
      }

      fx += windX;
      fy += windY;
      if (flowOn) {
        // Bilinear lookup in the flow lattice (FlowField.sample, inlined).
        let gx = xi * flowSx, gy = yi * flowSy;
        gx = gx < 0 ? 0 : gx > flowMaxX ? flowMaxX : gx;
        gy = gy < 0 ? 0 : gy > flowMaxY ? flowMaxY : gy;
        const fi = gx | 0, fj = gy | 0;
        const tx = gx - fi, ty = gy - fj;
        const a = fj * flowCols + fi, b = a + 1, c = a + flowCols, d = c + 1;
        const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
        fx += (flowVx[a] * w00 + flowVx[b] * w10 + flowVx[c] * w01 + flowVx[d] * w11) * FLOW_GAIN;
        fy += (flowVy[a] * w00 + flowVy[b] * w10 + flowVy[c] * w01 + flowVy[d] * w11) * FLOW_GAIN;
      }
      for (let a = 0; a < attractors.length; a++) {
        const dx = attractors[a][0] - xi, dy = attractors[a][1] - yi;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1e-9;
        const fall = aStrength / (1 + (dist / 0.3) ** 2) / dist;
        fx += fall * (dx * aRadial - dy * swirl);
        fy += fall * (dy * aRadial + dx * swirl);
      }
      if (pointerOn) {
        const dx = xi - pointer!.x, dy = yi - pointer!.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1e-9;
        if (dist < pr) {
          const f = (pSign * pStrength * maxForce * (1 - dist / pr) ** 2) / dist;
          fx += dx * f;
          fy += dy * f;
        }
      }
      ax[i] = fx;
      ay[i] = fy;
    }
    this.pairChecks = pairs;
  }

  /** Move every agent by its acceleration, keeping speeds in range and agents out of obstacles. */
  integrate(dt: number, s: FlockSettings): void {
    const { x, y, vx, vy, px, py, ax, ay, species, spec: t } = this;
    const W = this.width;
    const wrap = s.flock.edges === 'wrap';
    const minRatio = s.flock.minSpeed;
    const obstacles = s.obstacles.enabled ? this.obstacles : this.placedObstacles;
    for (let i = 0; i < this.n; i++) {
      const maxSpeed = t.maxSpeed[species[i]];
      px[i] = x[i];
      py[i] = y[i];
      turnAndThrottle(vx[i], vy[i], ax[i], ay[i], dt, minRatio * maxSpeed, maxSpeed, i & 1 ? 1 : -1);
      let nvx = turnX, nvy = turnY;
      let nx = x[i] + nvx * dt;
      let ny = y[i] + nvy * dt;
      for (let o = 0; o < obstacles.length; o++) {
        const ob = obstacles[o];
        const dx = nx - ob.x, dy = ny - ob.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= ob.r * ob.r) continue;
        // Never inside: back onto the surface, with the inward motion removed.
        const d = Math.sqrt(d2) || 1e-9;
        const ux = dx / d, uy = dy / d;
        nx = ob.x + ux * ob.r;
        ny = ob.y + uy * ob.r;
        const vn = nvx * ux + nvy * uy;
        if (vn < 0) {
          nvx -= vn * ux;
          nvy -= vn * uy;
        }
      }
      if (wrap) {
        let moved = false;
        if (nx < 0) (nx += W), (moved = true);
        else if (nx >= W) (nx -= W), (moved = true);
        if (ny < 0) (ny += 1), (moved = true);
        else if (ny >= 1) (ny -= 1), (moved = true);
        // Continue the trail from just outside the opposite edge.
        if (moved) {
          px[i] = nx - nvx * dt;
          py[i] = ny - nvy * dt;
        }
      } else {
        if (nx < 0) (nx = -nx), (nvx = Math.abs(nvx));
        else if (nx > W) (nx = 2 * W - nx), (nvx = -Math.abs(nvx));
        if (ny < 0) (ny = -ny), (nvy = Math.abs(nvy));
        else if (ny > 1) (ny = 2 - ny), (nvy = -Math.abs(nvy));
      }
      x[i] = nx;
      y[i] = ny;
      vx[i] = nvx;
      vy[i] = nvy;
    }
  }

  /** Predators hunt the nearest prey they can see, strike through, coast, then hunt again. */
  private stepPredators(dt: number, s: FlockSettings): void {
    const p = this.predators;
    const ps = s.predators;
    const W = this.width;
    const wrap = s.flock.edges === 'wrap';
    const obstacles = s.obstacles.enabled ? this.obstacles : this.placedObstacles;
    for (let k = 0; k < p.count; k++) {
      const xk = p.x[k], yk = p.y[k], vxk = p.vx[k], vyk = p.vy[k];
      let fx = 0, fy = 0;
      p.rest[k] -= dt;
      let hunting = false;
      if (p.rest[k] <= 0) {
        const near = this.grid.query(this.x, this.y, xk, yk, ps.sight, this.query);
        let best = -1, bestD = Infinity;
        for (const j of near) {
          const d = this.wrappedDist2(this.x[j] - xk, this.y[j] - yk, wrap);
          if (d < bestD) (bestD = d), (best = j);
        }
        if (best >= 0) {
          hunting = true;
          const lead = 0.25;
          let dx = this.x[best] + this.vx[best] * lead - xk, dy = this.y[best] + this.vy[best] * lead - yk;
          if (wrap) [dx, dy] = this.wrapDelta(dx, dy);
          steer(dx, dy, vxk, vyk, ps.speed, ps.maxForce, 1);
          fx += steerX;
          fy += steerY;
          // A strike: carry straight on through the flock, then rest.
          if (bestD < 0.012 * 0.012) p.rest[k] = 0.9 + this.rand() * 1.4;
        }
      }
      if (!hunting) {
        // Wander on a slowly turning heading, drawn gently back toward the middle.
        const a = this.noise(this.time * 0.15, k * 7.3, 2.2) * Math.PI * 2;
        steer(Math.cos(a) + (W / 2 - xk) * 0.8, Math.sin(a) + (0.5 - yk) * 0.8, vxk, vyk, ps.speed * 0.85, ps.maxForce * 0.5, 1);
        fx += steerX;
        fy += steerY;
      }
      for (let m = 0; m < p.count; m++) {
        if (m === k) continue;
        const dx = xk - p.x[m], dy = yk - p.y[m];
        const d = Math.hypot(dx, dy);
        if (d < 0.12 && d > 1e-9) {
          steer(dx, dy, vxk, vyk, ps.speed, ps.maxForce, 1 - d / 0.12);
          fx += steerX;
          fy += steerY;
        }
      }
      for (const ob of obstacles) {
        const dx = xk - ob.x, dy = yk - ob.y;
        const d = Math.hypot(dx, dy) || 1e-9;
        const range = ps.speed * 0.6 + ob.r * 0.3;
        if (d - ob.r < range) {
          const c = Math.min(1, 1 - (d - ob.r) / range);
          fx += (dx / d) * c * c * ps.maxForce * 3;
          fy += (dy / d) * c * c * ps.maxForce * 3;
        }
      }
      if (!wrap) {
        const m = s.flock.edgeMargin;
        const depth = Math.max(m - xk, xk - W + m, m - yk, yk - 1 + m) / m;
        if (depth > 0) {
          steer(W / 2 - xk, 0.5 - yk, vxk, vyk, ps.speed, ps.maxForce, EDGE_GAIN * Math.min(depth, 1.5) ** 2);
          fx += steerX;
          fy += steerY;
        }
      }
      fx += this.wind[0] * 0.5;
      fy += this.wind[1] * 0.5;

      turnAndThrottle(vxk, vyk, fx, fy, dt, ps.speed * 0.45, ps.speed, k & 1 ? 1 : -1);
      const nvx = turnX, nvy = turnY;
      p.px[k] = xk;
      p.py[k] = yk;
      let nx = xk + nvx * dt, ny = yk + nvy * dt;
      for (const ob of obstacles) {
        const dx = nx - ob.x, dy = ny - ob.y;
        const d = Math.hypot(dx, dy);
        if (d < ob.r) {
          const u = d > 1e-9 ? 1 / d : 0;
          nx = ob.x + dx * u * ob.r;
          ny = ob.y + dy * u * ob.r;
        }
      }
      if (wrap) {
        const ox = nx, oy = ny;
        nx = ((nx % W) + W) % W;
        ny = ((ny % 1) + 1) % 1;
        if (nx !== ox || ny !== oy) {
          p.px[k] = nx - nvx * dt;
          p.py[k] = ny - nvy * dt;
        }
      } else {
        nx = Math.min(Math.max(nx, 0), W);
        ny = Math.min(Math.max(ny, 0), 1);
      }
      p.x[k] = nx;
      p.y[k] = ny;
      p.vx[k] = nvx;
      p.vy[k] = nvy;
    }
  }

  private wrapDelta(dx: number, dy: number): [number, number] {
    const W = this.width;
    if (dx > W / 2) dx -= W;
    else if (dx < -W / 2) dx += W;
    if (dy > 0.5) dy -= 1;
    else if (dy < -0.5) dy += 1;
    return [dx, dy];
  }

  private wrappedDist2(dx: number, dy: number, wrap: boolean): number {
    if (wrap) [dx, dy] = this.wrapDelta(dx, dy);
    return dx * dx + dy * dy;
  }
}
