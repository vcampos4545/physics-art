import { describe, expect, test } from 'vitest';
import { ParticleSystem, type ParticleUpdate } from '../../src/pieces/fluid/particles';
import { makeSolver, setFaceVelocity } from './helpers';

function updateParams(dt: number): ParticleUpdate {
  return {
    dt, time: 0, lifetime: 1e6, lifeJitter: 0, spawnBias: 0,
    spawnPoints: new Float32Array(32), spawnCount: 0,
    colorMode: 'populations', palette: new Float32Array(12).fill(1), paletteSize: 1,
    brightnessJitter: 0, vortScale: 1,
  };
}

describe('particle advection', () => {
  test('particles in a uniform flow move by u * t', () => {
    const { gl, caps, solver } = makeSolver(64, 64);
    setFaceVelocity(solver, () => 0.2, () => -0.1);
    const ps = new ParticleSystem(gl, caps, 3);
    ps.setPositions(new Float32Array([0.3, 0.6, 0.5, 0.5, 0.4, 0.7]));
    for (let s = 0; s < 100; s++) ps.step(solver, updateParams(0.01));
    const p = ps.readPositions();
    expect(p[0]).toBeCloseTo(0.5, 4);
    expect(p[1]).toBeCloseTo(0.5, 4);
    expect(p[4]).toBeCloseTo(0.7, 4);
    expect(p[5]).toBeCloseTo(0.4, 4);
  });

  function revolutionError(steps: number) {
    const { gl, caps, solver } = makeSolver(64, 64);
    const Omega = 2;
    setFaceVelocity(solver, (_x, y) => -Omega * (y - 0.5), (x) => Omega * (x - 0.5));
    const ps = new ParticleSystem(gl, caps, 4);
    const start = new Float32Array([0.8, 0.5, 0.5, 0.25, 0.6, 0.6, 0.35, 0.45]);
    ps.setPositions(start);
    const T = (2 * Math.PI) / Omega;
    for (let s = 0; s < steps; s++) ps.step(solver, updateParams(T / steps));
    const p = ps.readPositions();
    let err = 0;
    for (let k = 0; k < 4; k++) err = Math.max(err, Math.hypot(p[k * 4] - start[k * 2], p[k * 4 + 1] - start[k * 2 + 1]));
    return err;
  }

  test('a solid-body rotation brings particles back after one revolution, at third order in dt', () => {
    const coarse = revolutionError(24);
    const fine = revolutionError(48);
    console.log('revolution error', coarse, fine, 'order', Math.log2(coarse / fine));
    expect(fine).toBeLessThan(1e-3);
    expect(Math.log2(coarse / fine)).toBeGreaterThan(2.5);
  });

  test('particles respawn when their lifetime ends, inside the domain, spread over the canvas', () => {
    const { gl, caps, solver } = makeSolver(32, 16);
    const ps = new ParticleSystem(gl, caps, 4096);
    const params = { ...updateParams(0.05), lifetime: 0.5 };
    ps.step(solver, params); // first spawn
    const first = ps.readPositions().slice();
    for (let s = 0; s < 40; s++) ps.step(solver, params); // 2 s: everyone has died at least once
    const p = ps.readPositions();
    let moved = 0, left = 0;
    for (let k = 0; k < 4096; k++) {
      const x = p[k * 4], y = p[k * 4 + 1];
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(solver.width);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(1);
      if (x !== first[k * 4] || y !== first[k * 4 + 1]) moved++;
      if (x < solver.width / 2) left++;
    }
    // the fluid is at rest, so any change of position is a respawn
    expect(moved).toBe(4096);
    expect(left / 4096).toBeGreaterThan(0.45);
    expect(left / 4096).toBeLessThan(0.55);
  });

  test('particles spawned near the stirrers start inside their spawn radius', () => {
    const { gl, caps, solver } = makeSolver(64, 32);
    const ps = new ParticleSystem(gl, caps, 2048);
    const spawnPoints = new Float32Array(32);
    spawnPoints.set([0.5, 0.5, 0.02, 0, 1.5, 0.3, 0.02, 0]);
    ps.step(solver, { ...updateParams(0.01), lifetime: 10, spawnBias: 1, spawnPoints, spawnCount: 2 });
    const p = ps.readPositions();
    for (let k = 0; k < 2048; k++) {
      const d = Math.min(Math.hypot(p[k * 4] - 0.5, p[k * 4 + 1] - 0.5), Math.hypot(p[k * 4] - 1.5, p[k * 4 + 1] - 0.3));
      expect(d).toBeLessThan(0.02 * 6);
    }
  });
});
