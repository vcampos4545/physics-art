// The world the flock flies through: obstacle arrangements, a curl-noise flow
// field, wind with gusts, and wandering attractors. Everything here is in
// world units (one unit tall, `width` units wide) and is deterministic for a
// given seed.

import { createNoise3D } from '../../lib/noise';
import { mulberry32 } from '../../lib/random';
import { type FlockSettings, MAX_OBSTACLES, type OBSTACLE_LAYOUTS } from './settings';

export interface Obstacle {
  x: number;
  y: number;
  r: number;
}

/** Lay out obstacles for a preset arrangement. They never overlap each other. */
export function layoutObstacles(layout: (typeof OBSTACLE_LAYOUTS)[number], count: number, size: number, width: number, seed: number): Obstacle[] {
  const rand = mulberry32(seed ^ 0x0b57ac1e);
  const out: Obstacle[] = [];
  const n = Math.min(Math.round(count), MAX_OBSTACLES);
  const fits = (o: Obstacle, gap: number) =>
    o.x - o.r > 0 && o.x + o.r < width && o.y - o.r > 0 && o.y + o.r < 1 && out.every((q) => Math.hypot(q.x - o.x, q.y - o.y) > q.r + o.r + gap);
  switch (layout) {
    case 'none':
      break;
    case 'scatter':
      for (let tries = 0; out.length < n && tries < n * 200; tries++) {
        const r = size * (0.55 + 0.9 * rand());
        const o = { x: r + rand() * (width - 2 * r), y: r + rand() * (1 - 2 * r), r };
        if (fits(o, size * 0.9)) out.push(o);
      }
      break;
    case 'ring': {
      const rx = width * 0.32, ry = 0.32;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + 0.3;
        const o = { x: width / 2 + rx * Math.cos(a), y: 0.5 + ry * Math.sin(a), r: size };
        if (fits(o, 0)) out.push(o);
      }
      break;
    }
    case 'columns': {
      // Staggered rows, like pillars in a hall or stones in a stream.
      const rows = Math.max(1, Math.round(Math.sqrt(n / width)));
      const perRow = Math.ceil(n / rows);
      for (let r = 0; r < rows && out.length < n; r++) {
        const y = (r + 0.5) / rows;
        // Odd rows sit in the gaps of the even ones, one stone fewer.
        const odd = r % 2 === 1;
        for (let c = 0; c < perRow - (odd ? 1 : 0) && out.length < n; c++) {
          const x = ((c + (odd ? 1 : 0.5)) / perRow) * width;
          const o = { x, y, r: size };
          if (fits(o, 0)) out.push(o);
        }
      }
      break;
    }
    case 'reef': {
      // A few clusters: one large stone ringed by smaller ones.
      const clusters = Math.max(1, Math.round(n / 5));
      for (let c = 0; c < clusters && out.length < n; c++) {
        const cx = width * (0.18 + 0.64 * ((c + 0.5) / clusters)) + (rand() - 0.5) * 0.1;
        const cy = 0.3 + 0.4 * rand();
        const big = { x: cx, y: cy, r: size * 1.5 };
        if (fits(big, size * 0.3)) out.push(big);
        for (let k = 0; k < 12 && out.length < n && out.length < (c + 1) * Math.ceil(n / clusters); k++) {
          const a = rand() * Math.PI * 2;
          const d = size * (2.1 + 1.4 * rand());
          const o = { x: cx + d * Math.cos(a), y: cy + d * Math.sin(a), r: size * (0.35 + 0.45 * rand()) };
          if (fits(o, size * 0.35)) out.push(o);
        }
      }
      break;
    }
  }
  return out;
}

/**
 * A divergence-free flow field: the curl of a two-octave noise stream
 * function, evaluated on a coarse lattice each frame and sampled bilinearly
 * (the flock inlines the same lookup in its hot loop).
 */
export class FlowField {
  cols = 0;
  rows = 0;
  vx = new Float32Array(0);
  vy = new Float32Array(0);
  private psi = new Float32Array(0);
  private readonly noise: (x: number, y: number, z: number) => number;

  constructor(
    readonly width: number,
    seed: number,
  ) {
    this.noise = createNoise3D(seed ^ 0xf10e);
    this.resize(16);
  }

  /** The lattice resolves the finer noise octave with about four nodes per wavelength. */
  private resize(rows: number): void {
    if (rows === this.rows) return;
    this.rows = rows;
    this.cols = Math.max(2, Math.round((rows - 1) * this.width) + 1);
    const size = this.cols * this.rows;
    this.vx = new Float32Array(size);
    this.vy = new Float32Array(size);
    this.psi = new Float32Array(size);
  }

  /** Re-evaluate the field at time t for eddies of size `scale`, peak speed about `strength`. */
  update(t: number, scale: number, strength: number): void {
    this.resize(Math.min(96, Math.max(12, Math.round(8 / Math.max(scale, 0.05)) + 1)));
    const { cols, rows, psi, vx, vy, noise } = this;
    const hx = this.width / (cols - 1), hy = 1 / (rows - 1);
    const f = 1 / Math.max(scale, 1e-3);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = i * hx * f, y = j * hy * f;
        psi[j * cols + i] = noise(x, y, t) + 0.45 * noise(2.03 * x + 17.1, 2.03 * y - 3.7, 1.7 * t + 5.3);
      }
    }
    // v = (dpsi/dy, -dpsi/dx); the stream function's slope is ~1/scale, so
    // multiplying by scale keeps the speed independent of eddy size.
    const k = strength * scale * 0.9;
    for (let j = 0; j < rows; j++) {
      const j0 = Math.max(0, j - 1), j1 = Math.min(rows - 1, j + 1);
      for (let i = 0; i < cols; i++) {
        const i0 = Math.max(0, i - 1), i1 = Math.min(cols - 1, i + 1);
        const dpdx = (psi[j * cols + i1] - psi[j * cols + i0]) / ((i1 - i0) * hx);
        const dpdy = (psi[j1 * cols + i] - psi[j0 * cols + i]) / ((j1 - j0) * hy);
        vx[j * cols + i] = dpdy * k;
        vy[j * cols + i] = -dpdx * k;
      }
    }
  }

  /** Bilinear sample at (x, y); writes into out[0], out[1]. */
  sample(x: number, y: number, out: Float32Array | number[]): void {
    const fx = Math.min(Math.max((x / this.width) * (this.cols - 1), 0), this.cols - 1.001);
    const fy = Math.min(Math.max(y * (this.rows - 1), 0), this.rows - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy);
    const tx = fx - i, ty = fy - j;
    const a = j * this.cols + i, b = a + 1, c = a + this.cols, d = c + 1;
    const { vx, vy } = this;
    out[0] = (vx[a] * (1 - tx) + vx[b] * tx) * (1 - ty) + (vx[c] * (1 - tx) + vx[d] * tx) * ty;
    out[1] = (vy[a] * (1 - tx) + vy[b] * tx) * (1 - ty) + (vy[c] * (1 - tx) + vy[d] * tx) * ty;
  }
}

/** Wind direction and strength at time t, veering and gusting with `gusts`. */
export function windAt(s: FlockSettings['wind'], t: number, noise: (x: number, y: number, z: number) => number): [number, number] {
  const veer = s.gusts * 0.9 * noise(t * 0.11, 3.1, 0.5);
  const gust = 1 + s.gusts * 1.3 * noise(t * 0.37, 7.7, 1.9);
  const a = (s.angle * Math.PI) / 180 + veer;
  const m = s.strength * Math.max(0, gust);
  return [Math.cos(a) * m, Math.sin(a) * m];
}

/** Attractor positions at time t: slow Lissajous loops spread over the canvas. */
export function attractorsAt(count: number, speed: number, t: number, width: number, seed: number): Array<[number, number]> {
  const rand = mulberry32(seed ^ 0xa77ac7);
  const out: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const fx = 0.6 + rand() * 0.8, fy = 0.6 + rand() * 0.8;
    const px = rand() * Math.PI * 2, py = rand() * Math.PI * 2;
    const ax = 0.22 + rand() * 0.16, ay = 0.18 + rand() * 0.14;
    const cx = count === 1 ? 0.5 : 0.25 + (0.5 * i) / Math.max(1, count - 1);
    const w = t * speed * 2;
    out.push([width * (cx + ax * Math.sin(fx * w + px) * (count === 1 ? 1 : 0.6)), 0.5 + ay * 1.4 * Math.sin(fy * w + py)]);
  }
  return out;
}
