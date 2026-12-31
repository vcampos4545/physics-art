import { describe, expect, test } from 'vitest';
import { mulberry32 } from '../../src/lib/random';
import { type Band, packEmitters } from '../../src/pieces/interference/arrays';
import { AnalyticField, EmitterBuffer, FieldTargets, WaveSolver } from '../../src/pieces/interference/gpu';
import { type MediumGrid, buildMedium } from '../../src/pieces/interference/medium';
import {
  CFL_LIMIT,
  type Emitter,
  TAU,
  type WaveGrid,
  fieldAt,
  numericalSpeed,
  spreading,
  waveStep,
} from '../../src/pieces/interference/physics';
import { DEFAULT_SETTINGS } from '../../src/pieces/interference/settings';
import { makeGL } from './helpers';

function gl() {
  const g = makeGL();
  if (!g.caps.floatRender) throw new Error('tests need EXT_color_buffer_float');
  return g;
}

let buffer: EmitterBuffer | null = null;
function emitters(list: Emitter[]): EmitterBuffer {
  buffer ??= new EmitterBuffer(gl().gl);
  buffer.upload(packEmitters(list));
  return buffer;
}

/** A medium of uniform speed with no damping (and optional walls). */
function plainMedium(nx: number, ny: number, wall?: (i: number, j: number) => boolean): MediumGrid {
  const data = new Float32Array(nx * ny * 4);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) data[(j * nx + i) * 4] = wall?.(i, j) ? 0 : 1;
  return { nx, ny, data };
}

const noBands: Band[] = [];
const stepParams = (courant: number) => ({ bands: noBands, theta: [0, 0, 0], alpha: 0, loss: 0, courant });

function readU(solver: WaveSolver): Float32Array {
  const s = solver.read().state;
  const u = new Float32Array(solver.nx * solver.ny);
  for (let i = 0; i < u.length; i++) u[i] = s[i * 4];
  return u;
}

describe('analytic field shader', () => {
  test('matches the CPU superposition at every texel, band by band', () => {
    const { gl: g, caps } = gl();
    const rand = mulberry32(5);
    const list: Emitter[] = Array.from({ length: 40 }, () => ({
      x: (rand() - 0.5) * 1.4, y: rand() - 0.5, phase: TAU * rand(), amp: 0.3 + 0.7 * rand(),
    }));
    const buf = emitters(list);
    const bands: Band[] = [
      { ratio: 1, k: TAU / 0.05, start: 0, count: 15 },
      { ratio: 1.25, k: (TAU * 1.25) / 0.05, start: 15, count: 13 },
      { ratio: 1.5, k: (TAU * 1.5) / 0.05, start: 28, count: 12 },
    ];
    const phases = [0.3, 2.1, 4.4];
    const norms = [1 / 7, 1 / 6, 1 / 5];
    const nx = 96, ny = 64, aspect = nx / ny;
    const field = new FieldTargets(g, caps, nx, ny);
    const analytic = new AnalyticField(g, buf);
    analytic.render(field, { aspect, bands, phases, norms, chirpBeta: [0, 0, 0], chirpK: 0, chirpPhase: 0 });
    const a = field.target.readRGBA(0), b = field.target.readRGBA(1);
    let worst = 0, scale = 0;
    for (let j = 0; j < ny; j += 3) {
      for (let i = 0; i < nx; i += 3) {
        const x = ((i + 0.5) / nx - 0.5) * aspect, y = (j + 0.5) / ny - 0.5;
        const k = (j * nx + i) * 4;
        const gpu = [[a[k], a[k + 1]], [a[k + 2], a[k + 3]], [b[k], b[k + 1]]];
        bands.forEach((band, n) => {
          const cpu = fieldAt(list.slice(band.start, band.start + band.count), x, y, band.k, phases[n]);
          worst = Math.max(worst, Math.hypot(gpu[n][0] - cpu[0] * norms[n], gpu[n][1] - cpu[1] * norms[n]));
          scale = Math.max(scale, Math.hypot(cpu[0], cpu[1]) * norms[n]);
        });
      }
    }
    console.log('analytic field: largest GPU − CPU difference', worst, 'of', scale);
    // half-float storage: about 3 significant digits
    expect(worst / scale).toBeLessThan(2e-3);
    field.dispose();
    analytic.dispose();
  });
});

describe('wave solver shader', () => {
  test('one step matches the CPU reference, with walls and sponge damping', () => {
    const { gl: g, caps } = gl();
    const nx = 64, ny = 48;
    const medium = buildMedium('slits', nx, ny, 0.06, { ...DEFAULT_SETTINGS.medium, slits: 2, slitWidth: 1.5, slitGap: 4 });
    const solver = new WaveSolver(g, caps, nx, ny, medium, emitters([]));
    const rand = mulberry32(11);
    const u = new Float32Array(nx * ny).map(() => rand() - 0.5);
    const prev = new Float32Array(nx * ny).map(() => rand() - 0.5);
    for (let k = 0; k < nx * ny; k++) if (medium.data[k * 4] <= 0) u[k] = prev[k] = 0;
    solver.setField(u, prev);
    // the CPU reference reads c² and damping back from half-float, as the GPU does
    const half = (v: number) => new Float32Array(new Float32Array([v]))[0];
    const cpu: WaveGrid = {
      nx, ny, u: u.slice(), prev: prev.slice(),
      c2: Float32Array.from({ length: nx * ny }, (_, k) => half(medium.data[k * 4])),
      damp: Float32Array.from({ length: nx * ny }, (_, k) => medium.data[k * 4 + 1]),
    };
    for (let s = 0; s < 5; s++) {
      solver.step(stepParams(0.5));
      waveStep(cpu, 0.5);
    }
    const gpu = readU(solver);
    let worst = 0;
    for (let k = 0; k < nx * ny; k++) worst = Math.max(worst, Math.abs(gpu[k] - cpu.u[k]));
    console.log('wave step: largest GPU − CPU difference after 5 steps', worst);
    // the sponge's damping is stored in half float, so allow its rounding
    expect(worst).toBeLessThan(2e-3);
    solver.dispose();
  });

  test('stable under the CFL limit for thousands of steps, unstable over it', () => {
    const { gl: g, caps } = gl();
    const nx = 96, ny = 96;
    const rand = mulberry32(3);
    const noise = () => new Float32Array(nx * ny).map(() => (rand() - 0.5) * 1e-3);
    const bump = new Float32Array(nx * ny).map((_, k) => Math.exp(-(((k % nx) - 48) ** 2 + (Math.floor(k / nx) - 48) ** 2) / 10));
    // a box with reflecting walls: no energy leaves, so any growth is the scheme's
    const box = plainMedium(nx, ny, (i, j) => i === 0 || j === 0 || i === nx - 1 || j === ny - 1);

    const stable = new WaveSolver(g, caps, nx, ny, box, emitters([]));
    const start = bump.map((v, k) => v + noise()[k]);
    stable.setField(start, start);
    let peak = 0;
    for (let s = 0; s < 4000; s++) {
      stable.step(stepParams(0.7));
      if (s % 500 === 499) peak = Math.max(peak, ...readU(stable).map(Math.abs));
    }
    console.log('CFL 0.7: peak |u| over 4000 steps', peak);
    expect(peak).toBeLessThan(1);

    const unstable = new WaveSolver(g, caps, nx, ny, box, emitters([]));
    unstable.setField(start, start);
    for (let s = 0; s < 800; s++) unstable.step(stepParams(CFL_LIMIT * 1.04));
    const blown = Math.max(...readU(unstable).map(Math.abs));
    console.log('CFL 1.04 × limit: |u| after 800 steps', blown);
    expect(blown < 1e3).toBe(false);
    stable.dispose();
    unstable.dispose();
  });

  test('a plane wave keeps its speed: within 1% of c, and as the dispersion relation predicts', () => {
    const { gl: g, caps } = gl();
    const nx = 512, ny = 8, cells = 16, courant = 0.5;
    const k = TAU / cells;
    const w = k * courant; // the continuum frequency per step
    const u = new Float32Array(nx * ny), prev = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        u[j * nx + i] = Math.sin(k * (i + 0.5));
        prev[j * nx + i] = Math.sin(k * (i + 0.5) + w);
      }
    }
    const solver = new WaveSolver(g, caps, nx, ny, plainMedium(nx, ny), emitters([]));
    solver.setField(u, prev);
    // phase of the wave over the middle half, far from the edges' influence
    const phase = () => {
      const f = readU(solver);
      let s = 0, c = 0;
      for (let i = 128; i < 384; i++) {
        s += f[4 * nx + i] * Math.sin(k * (i + 0.5));
        c += f[4 * nx + i] * Math.cos(k * (i + 0.5));
      }
      return Math.atan2(-c, s);
    };
    let total = 0, last = phase();
    const steps = 200;
    for (let s = 0; s < steps; s += 10) {
      for (let n = 0; n < 10; n++) solver.step(stepParams(courant));
      const p = phase();
      let d = p - last;
      d -= TAU * Math.round(d / TAU);
      total += d;
      last = p;
    }
    // u = sin(k x − φ) with φ = ω t growing by ω per step; speed = ω / (k C)
    const speed = total / steps / (k * courant);
    console.log('plane wave speed / c', speed, 'predicted', numericalSpeed(cells, courant));
    expect(Math.abs(speed - 1)).toBeLessThan(0.01);
    expect(Math.abs(speed - numericalSpeed(cells, courant))).toBeLessThan(1e-3);
    solver.dispose();
  });

  test('a driven source, demodulated by the lock-in, matches the analytic field in amplitude and wavelength', () => {
    const { gl: g, caps } = gl();
    const nx = 240, ny = 160, cells = 16, courant = 0.5;
    const medium = buildMedium('open', nx, ny, cells / ny, DEFAULT_SETTINGS.medium);
    const src: Emitter[] = [{ x: 0, y: 0, phase: 0, amp: 1 }];
    const solver = new WaveSolver(g, caps, nx, ny, medium, emitters(src));
    const bands: Band[] = [{ ratio: 1, k: (TAU * ny) / cells, start: 0, count: 1 }];
    const omega = (TAU / cells) * courant * numericalSpeed(cells, courant); // per step, on the grid
    const periods = TAU / omega;
    const alpha = 1 - Math.exp(-1 / (3 * periods));
    let theta = 0;
    for (let s = 0; s < 40 * periods; s++) {
      theta += omega;
      solver.step({ bands, theta: [theta, 0, 0], alpha, loss: 0, courant });
    }
    const st = solver.read().state;
    const amp = (i: number) => {
      const kk = ((ny / 2) * nx + i) * 4;
      return 2 * Math.hypot(st[kk + 2], st[kk + 3]);
    };
    const ph = (i: number) => {
      const kk = ((ny / 2) * nx + i) * 4;
      return Math.atan2(-st[kk + 3], st[kk + 2]);
    };
    // against the far-field falloff √(λ / r) that the analytic spreading tends to
    const ratios: number[] = [];
    for (const r of [24, 32, 40]) ratios.push(amp(nx / 2 + r) / Math.sqrt(cells / r));
    console.log('wave amplitude / √(λ / r) at 1.5, 2 and 2.5 wavelengths', ratios);
    for (const q of ratios) {
      expect(q).toBeGreaterThan(0.88);
      expect(q).toBeLessThan(1.12);
    }
    expect(spreading(40 / ny, bands[0].k)).toBeLessThan(Math.sqrt(cells / 40));
    // phase falls by 2π per wavelength going outwards
    let turn = 0;
    for (let i = nx / 2 + 16; i < nx / 2 + 48; i++) {
      let d = ph(i + 1) - ph(i);
      d -= TAU * Math.round(d / TAU);
      turn += d;
    }
    const measuredCells = (TAU * 32) / -turn;
    console.log('wavelength in cells', measuredCells);
    expect(Math.abs(measuredCells - cells) / cells).toBeLessThan(0.03);
    solver.dispose();
  });
});
