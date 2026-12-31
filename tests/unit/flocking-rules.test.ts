import { describe, expect, test } from 'vitest';
import { mulberry32 } from '../../src/lib/random';
import { FlowField, layoutObstacles } from '../../src/pieces/flocking/environment';
import { Flock, turnAndThrottle, turnX, turnY } from '../../src/pieces/flocking/flock';
import { SpatialGrid } from '../../src/pieces/flocking/grid';
import { DEFAULT_SETTINGS, type FlockSettings, cloneSettings } from '../../src/pieces/flocking/settings';

const DT = 1 / 60;

/** One species, every force and experiment off, on an open torus: rules can be tested one at a time. */
function bare(patch: (s: FlockSettings) => void = () => {}): FlockSettings {
  const s = cloneSettings(DEFAULT_SETTINGS);
  s.flock.species = 1;
  s.flock.edges = 'wrap';
  s.flock.minSpeed = 0;
  s.flock.maxNeighbors = 64;
  s.predators.enabled = false;
  s.obstacles.enabled = false;
  s.wind.enabled = false;
  s.flow.enabled = false;
  s.attractors.enabled = false;
  Object.assign(s.speciesA, { separation: 0, alignment: 0, cohesion: 0, viewAngle: 360 });
  patch(s);
  return s;
}

/** A flock of n agents placed by `place` (positions and velocities). */
function flockOf(s: FlockSettings, n: number, place: (i: number) => [number, number, number, number], width = 1): Flock {
  const f = new Flock(s, width, n);
  for (let i = 0; i < n; i++) {
    const [x, y, vx, vy] = place(i);
    f.x[i] = f.px[i] = x;
    f.y[i] = f.py[i] = y;
    f.vx[i] = vx;
    f.vy[i] = vy;
  }
  return f;
}

/** |mean unit heading|: 1 when everyone flies the same way, near 0 when headings are random. */
function order(f: Flock): number {
  let sx = 0, sy = 0;
  for (let i = 0; i < f.n; i++) {
    const m = Math.hypot(f.vx[i], f.vy[i]);
    sx += f.vx[i] / m;
    sy += f.vy[i] / m;
  }
  return Math.hypot(sx, sy) / f.n;
}

function centroid(f: Flock): [number, number] {
  let cx = 0, cy = 0;
  for (let i = 0; i < f.n; i++) (cx += f.x[i]), (cy += f.y[i]);
  return [cx / f.n, cy / f.n];
}

function meanRadius(f: Flock): number {
  const [cx, cy] = centroid(f);
  let r = 0;
  for (let i = 0; i < f.n; i++) r += Math.hypot(f.x[i] - cx, f.y[i] - cy);
  return r / f.n;
}

describe('separation', () => {
  test('pushes two close agents apart', () => {
    const s = bare((s) => (s.speciesA.separation = 2));
    const f = flockOf(s, 2, (i) => [0.5, 0.5 + i * 0.006, 0.2, 0]);
    f.step(1e-6, s);
    // The lower one is pushed down, the upper one up.
    expect(f.ay[0]).toBeLessThan(0);
    expect(f.ay[1]).toBeGreaterThan(0);
    for (let k = 0; k < 30; k++) f.step(DT, s);
    expect(f.y[1] - f.y[0]).toBeGreaterThan(0.006 * 1.5);
  });

  test('leaves agents beyond the separation radius alone', () => {
    const s = bare((s) => (s.speciesA.separation = 2));
    const f = flockOf(s, 2, (i) => [0.5, 0.5 + i * 0.03, 0.2, 0]);
    f.step(1e-6, s);
    expect(f.ay[0]).toBe(0);
    expect(f.ay[1]).toBe(0);
  });
});

describe('alignment', () => {
  test('converges the headings of a group', () => {
    const s = bare((s) => Object.assign(s.speciesA, { alignment: 2, alignmentRadius: 0.08 }));
    const rand = mulberry32(5);
    const f = flockOf(s, 60, () => {
      const a = rand() * Math.PI * 2;
      return [0.5 + (rand() - 0.5) * 0.04, 0.5 + (rand() - 0.5) * 0.04, 0.2 * Math.cos(a), 0.2 * Math.sin(a)];
    });
    const before = order(f);
    for (let k = 0; k < 240; k++) f.step(DT, s);
    expect(before).toBeLessThan(0.4);
    expect(order(f)).toBeGreaterThan(0.95);
  });

  test('does nothing for agents already flying together', () => {
    const s = bare((s) => (s.speciesA.alignment = 2));
    // Alignment steers toward the neighbours' heading at max speed.
    const v = s.speciesA.maxSpeed / Math.SQRT2;
    const f = flockOf(s, 10, (i) => [0.5 + (i % 5) * 0.004, 0.5 + Math.floor(i / 5) * 0.004, v, v]);
    f.step(1e-6, s);
    for (let i = 0; i < f.n; i++) expect(Math.hypot(f.ax[i], f.ay[i])).toBeLessThan(1e-4);
  });
});

describe('cohesion', () => {
  test('pulls every agent toward the centroid of its neighbours', () => {
    const s = bare((s) => Object.assign(s.speciesA, { cohesion: 2, cohesionRadius: 0.1 }));
    const f = flockOf(s, 12, (i) => {
      const a = (i / 12) * Math.PI * 2;
      return [0.5 + 0.04 * Math.cos(a), 0.5 + 0.04 * Math.sin(a), 0, 0];
    });
    f.step(1e-6, s);
    const [cx, cy] = centroid(f);
    for (let i = 0; i < f.n; i++) {
      const toward = f.ax[i] * (cx - f.x[i]) + f.ay[i] * (cy - f.y[i]);
      expect(toward, `agent ${i}`).toBeGreaterThan(0);
    }
  });

  test('contracts a spread group', () => {
    const s = bare((s) => Object.assign(s.speciesA, { cohesion: 2, cohesionRadius: 0.1 }));
    const rand = mulberry32(9);
    const f = flockOf(s, 40, () => [0.5 + (rand() - 0.5) * 0.08, 0.5 + (rand() - 0.5) * 0.08, 0, 0]);
    const before = meanRadius(f);
    for (let k = 0; k < 20; k++) f.step(DT, s);
    expect(meanRadius(f)).toBeLessThan(before * 0.8);
  });

  test('respects the view angle: a neighbour straight behind is ignored', () => {
    const s = bare((s) => Object.assign(s.speciesA, { cohesion: 2, cohesionRadius: 0.1, viewAngle: 180 }));
    // Agent 0 flies +x; agent 1 is behind it.
    const f = flockOf(s, 2, (i) => (i === 0 ? [0.5, 0.5, 0.2, 0] : [0.45, 0.5, 0.2, 0]));
    f.step(1e-6, s);
    expect(f.ax[0]).toBe(0);
    // ...but agent 1 sees agent 0 ahead and is pulled forward.
    expect(f.ax[1]).toBeGreaterThan(0);
  });
});

describe('species', () => {
  test('negative kinship makes an agent flee other species, positive treats them as kin', () => {
    const run = (kinship: number) => {
      const s = bare((s) => {
        s.flock.species = 2;
        Object.assign(s.speciesA, { cohesion: 2, cohesionRadius: 0.1, kinship, share: 1 });
        Object.assign(s.speciesB, { cohesion: 2, cohesionRadius: 0.1, kinship, share: 1, separation: 0, alignment: 0, viewAngle: 360 });
      });
      const f = flockOf(s, 2, (i) => [0.5 + i * 0.05, 0.5, 0, 0.2]);
      expect([f.species[0], f.species[1]]).toEqual([0, 1]);
      f.step(1e-6, s);
      return f.ax[0];
    };
    expect(run(-1)).toBeLessThan(0); // away from the other species (which is to its right)
    expect(run(1)).toBeGreaterThan(0); // toward it
    expect(run(0)).toBe(0); // ignores it
  });

  test('the population is split by share', () => {
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.flock.species = 3;
    Object.assign(s.speciesA, { share: 1 });
    Object.assign(s.speciesB, { share: 0.5 });
    Object.assign(s.speciesC, { share: 0.5 });
    const f = new Flock(s, 1.6, 2000);
    const counts = [0, 0, 0];
    for (let i = 0; i < f.n; i++) counts[f.species[i]]++;
    expect(counts).toEqual([1000, 500, 500]);
  });
});

describe('neighbour lookup', () => {
  const brute = (x: Float32Array, y: Float32Array, n: number, px: number, py: number, r: number, W: number, wrap: boolean) => {
    const out: number[] = [];
    for (let j = 0; j < n; j++) {
      let dx = x[j] - px, dy = y[j] - py;
      if (wrap) {
        dx -= W * Math.round(dx / W);
        dy -= Math.round(dy);
      }
      if (dx * dx + dy * dy <= r * r) out.push(j);
    }
    return out;
  };

  test.each([false, true])('grid queries match brute force (wrap %s)', (wrap) => {
    const rand = mulberry32(wrap ? 2 : 1);
    const n = 3000, W = 1.7;
    const x = new Float32Array(n), y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // clumpy, like a flock, plus some agents right on the edges
      const c = i % 7 === 0 ? 0 : 1;
      x[i] = c ? (0.3 + 0.2 * Math.sin(i) + rand() * 0.2) * W : rand() < 0.5 ? 0 : W * 0.999;
      y[i] = c ? 0.3 + rand() * 0.4 : rand();
    }
    const g = new SpatialGrid();
    for (const cell of [0.01, 0.05, 0.13]) {
      g.build(x, y, n, W, 1, cell, wrap);
      for (let q = 0; q < 200; q++) {
        const px = rand() * W, py = rand();
        const r = [0.005, cell, 0.3, 1.2][q % 4];
        const got = g.query(x, y, px, py, r).sort((a, b) => a - b);
        expect(got).toEqual(brute(x, y, n, px, py, r, W, wrap));
      }
    }
  });

  test.each([false, true])('the 3x3 block around an agent holds every neighbour within reach (wrap %s)', (wrap) => {
    const rand = mulberry32(4);
    const n = 2000, W = 1.3, reach = 0.06;
    const x = new Float32Array(n), y = new Float32Array(n);
    for (let i = 0; i < n; i++) (x[i] = rand() * W), (y[i] = rand());
    const g = new SpatialGrid();
    g.build(x, y, n, W, 1, reach, wrap);
    expect(g.cellW).toBeGreaterThanOrEqual(reach);
    expect(g.cellH).toBeGreaterThanOrEqual(reach);
    for (let i = 0; i < n; i += 7) {
      const cx = g.col(x[i]), cy = g.row(y[i]);
      const cells = new Set<number>();
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          let rx = cx + ox, ry = cy + oy;
          if (wrap) (rx = (rx + g.cols) % g.cols), (ry = (ry + g.rows) % g.rows);
          if (rx >= 0 && rx < g.cols && ry >= 0 && ry < g.rows) cells.add(ry * g.cols + rx);
        }
      for (const j of brute(x, y, n, x[i], y[i], reach, W, wrap)) expect(cells.has(g.cellOfAgent(j)), `${i}->${j}`).toBe(true);
    }
  });

  test('sampling a crowd is unbiased: forces do not depend on where an agent sits in its cell', () => {
    // A dense, uniform crowd on a torus, separation only, and few neighbours
    // read: every agent sees a sample. If the sample favoured the agent's own
    // cell, agents near a cell's right edge would be pushed right (and so on),
    // drawing the grid into the flock.
    const s = bare((s) => {
      s.flock.maxNeighbors = 6;
      Object.assign(s.speciesA, { separation: 2, separationRadius: 0.04, alignmentRadius: 0.04, cohesionRadius: 0.04 });
    });
    const rand = mulberry32(12);
    const f = flockOf(s, 12000, () => [rand(), rand(), 0.2, 0]);
    f.step(1e-6, s);
    const cell = f.grid.cellW;
    let bias = 0, mag = 0;
    for (let i = 0; i < f.n; i++) {
      const off = (f.x[i] % cell) / cell - 0.5; // -0.5 at a cell's left edge, +0.5 at its right
      bias += f.ax[i] * Math.sign(off);
      mag += Math.hypot(f.ax[i], f.ay[i]);
    }
    expect(mag / f.n).toBeGreaterThan(0.1);
    expect(Math.abs(bias) / mag).toBeLessThan(0.05);
  });
});

describe('predators', () => {
  test('prey flees a predator that comes close', () => {
    const s = bare((s) => {
      s.predators.enabled = true;
      s.predators.count = 1;
      s.predators.fearRadius = 0.15;
      s.predators.fear = 4;
    });
    const f = flockOf(s, 1, () => [0.5, 0.5, 0.2, 0]);
    f.predators.count = 1;
    f.predators.x[0] = 0.45; // just behind and below
    f.predators.y[0] = 0.48;
    f.step(1e-6, s);
    const away = f.ax[0] * (0.5 - 0.45) + f.ay[0] * (0.5 - 0.48);
    expect(away).toBeGreaterThan(0);
  });

  test('prey ignores a predator outside its fear radius', () => {
    const s = bare((s) => {
      s.predators.enabled = true;
      s.predators.count = 1;
      s.predators.fearRadius = 0.05;
    });
    const f = flockOf(s, 1, () => [0.5, 0.5, 0.2, 0]);
    f.predators.x[0] = 0.2;
    f.predators.y[0] = 0.2;
    f.step(1e-6, s);
    expect(f.ax[0]).toBe(0);
    expect(f.ay[0]).toBe(0);
  });

  test('a predator closes on the prey it sees', () => {
    const s = bare((s) => {
      s.predators.enabled = true;
      s.predators.count = 1;
      s.predators.sight = 0.5;
      s.predators.fear = 0;
      s.speciesA.maxSpeed = 0.05;
    });
    const f = flockOf(s, 1, () => [0.7, 0.5, 0.05, 0]);
    f.predators.x[0] = 0.4;
    f.predators.y[0] = 0.3;
    f.predators.vx[0] = 0;
    f.predators.vy[0] = 0.2;
    f.predators.rest[0] = 0;
    const dist = () => Math.hypot(f.x[0] - f.predators.x[0], f.y[0] - f.predators.y[0]);
    const before = dist();
    for (let k = 0; k < 150; k++) f.step(DT, s);
    expect(dist()).toBeLessThan(before * 0.3);
  });
});

describe('obstacles', () => {
  const approach = (avoidance: number) => {
    const s = bare((s) => {
      s.flock.edges = 'steer';
      s.flock.minSpeed = 0.6;
      s.obstacles.enabled = true;
      s.obstacles.layout = 'none';
      s.obstacles.avoidance = avoidance;
    });
    // Heading straight at the obstacle's centre.
    const f = flockOf(s, 1, () => [0.2, 0.5, 0.25, 0], 1.2);
    f.addObstacle(0.6, 0.5, 0.08);
    let closest = Infinity;
    for (let k = 0; k < 240; k++) {
      f.step(DT, s);
      closest = Math.min(closest, Math.hypot(f.x[0] - 0.6, f.y[0] - 0.5) - 0.08);
    }
    return { closest, x: f.x[0] };
  };

  test('an agent flying straight at an obstacle steers around it without touching', () => {
    const { closest } = approach(3);
    expect(closest).toBeGreaterThan(0.005);
  });

  test('without avoidance it would hit it, and is still never let inside', () => {
    const { closest } = approach(0);
    expect(closest).toBeLessThan(0.002);
    expect(closest).toBeGreaterThanOrEqual(-1e-6);
  });

  test.each(['scatter', 'ring', 'columns', 'reef'] as const)('the %s layout keeps obstacles apart and on the canvas', (layout) => {
    const obs = layoutObstacles(layout, 12, 0.05, 1.6, 7);
    expect(obs.length).toBeGreaterThan(3);
    for (const [i, o] of obs.entries()) {
      expect(o.x - o.r).toBeGreaterThan(0);
      expect(o.x + o.r).toBeLessThan(1.6);
      expect(o.y - o.r).toBeGreaterThan(0);
      expect(o.y + o.r).toBeLessThan(1);
      for (const q of obs.slice(i + 1)) expect(Math.hypot(q.x - o.x, q.y - o.y)).toBeGreaterThan(q.r + o.r);
    }
  });
});

describe('motion', () => {
  test('a head-on force turns an agent at its speed floor instead of flying it straight on', () => {
    // Flying +x at the floor speed, pushed straight back.
    turnAndThrottle(0.1, 0, -2, 0, DT, 0.1, 0.3, 1);
    expect(Math.hypot(turnX, turnY)).toBeCloseTo(0.1, 6);
    expect(Math.abs(turnY)).toBeGreaterThan(0.02);
  });

  test('speeds stay within [min, max] and steering edges keep the flock on the canvas', () => {
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.flock.edges = 'steer';
    s.wind.enabled = true;
    s.wind.strength = 0.6;
    const f = new Flock(s, 1.5, 1500);
    for (let k = 0; k < 600; k++) f.step(DT, s);
    for (let i = 0; i < f.n; i++) {
      expect(f.x[i]).toBeGreaterThanOrEqual(0);
      expect(f.x[i]).toBeLessThanOrEqual(1.5);
      expect(f.y[i]).toBeGreaterThanOrEqual(0);
      expect(f.y[i]).toBeLessThanOrEqual(1);
      const sp = Math.hypot(f.vx[i], f.vy[i]);
      const max = [s.speciesA, s.speciesB][f.species[i]].maxSpeed;
      expect(sp).toBeLessThanOrEqual(max * 1.0001);
      expect(sp).toBeGreaterThanOrEqual(max * s.flock.minSpeed * 0.9999);
    }
  });

  test('wrapping edges keep agents on the torus with continuous trails', () => {
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.flock.edges = 'wrap';
    s.wind.enabled = true;
    s.wind.strength = 0.8;
    const f = new Flock(s, 1.5, 800);
    for (let k = 0; k < 300; k++) {
      f.step(DT, s);
      for (let i = 0; i < f.n; i++) {
        expect(f.x[i] >= 0 && f.x[i] < 1.5 && f.y[i] >= 0 && f.y[i] < 1).toBe(true);
        // each frame's segment is one step long, never a jump across the canvas
        expect(Math.hypot(f.x[i] - f.px[i], f.y[i] - f.py[i])).toBeLessThan(0.05);
      }
    }
  });

  test('a step is deterministic for a given seed', () => {
    const run = () => {
      const s = cloneSettings(DEFAULT_SETTINGS);
      const f = new Flock(s, 1.6, 500);
      for (let k = 0; k < 50; k++) f.step(DT, s);
      return [f.x[17], f.y[17], f.predators.x[0]];
    };
    expect(run()).toEqual(run());
  });
});

describe('flow field', () => {
  test('is divergence free and has the requested strength', () => {
    const field = new FlowField(1.5, 3);
    field.update(0.7, 0.5, 0.2);
    const out = [0, 0];
    const at = (x: number, y: number) => (field.sample(x, y, out), [out[0], out[1]]);
    const h = 1e-3;
    let div = 0, curl = 0, peak = 0;
    for (let k = 0; k < 200; k++) {
      const x = 0.1 + (k % 20) * 0.065, y = 0.1 + Math.floor(k / 20) * 0.08;
      const dudx = (at(x + h, y)[0] - at(x - h, y)[0]) / (2 * h);
      const dvdy = (at(x, y + h)[1] - at(x, y - h)[1]) / (2 * h);
      const dvdx = (at(x + h, y)[1] - at(x - h, y)[1]) / (2 * h);
      const dudy = (at(x, y + h)[0] - at(x, y - h)[0]) / (2 * h);
      div += Math.abs(dudx + dvdy);
      curl += Math.abs(dvdx - dudy);
      peak = Math.max(peak, Math.hypot(...at(x, y)));
    }
    expect(div).toBeLessThan(curl * 0.15);
    expect(peak).toBeGreaterThan(0.2 * 0.3);
    expect(peak).toBeLessThan(0.2 * 3);
  });
});
