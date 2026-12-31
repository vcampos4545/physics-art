import { describe, expect, test } from 'vitest';
import { Forcing } from '../../src/pieces/fluid/forcing';
import { DEFAULT_SETTINGS, cloneSettings } from '../../src/pieces/fluid/settings';

const still = { active: false, x: 0, y: 0, vx: 0, vy: 0 };

describe('forcing', () => {
  test('the same seed lays out the same forcing', () => {
    const a = new Forcing(3);
    const b = new Forcing(3);
    a.update(DEFAULT_SETTINGS, 12.5, 1 / 60, 1.6, still);
    b.update(DEFAULT_SETTINGS, 12.5, 1 / 60, 1.6, still);
    expect(Array.from(a.forces.modes)).toEqual(Array.from(b.forces.modes));
    expect(Array.from(a.forces.stirrers)).toEqual(Array.from(b.forces.stirrers));
  });

  test('different seeds differ', () => {
    const a = new Forcing(3);
    const b = new Forcing(4);
    a.update(DEFAULT_SETTINGS, 1, 1 / 60, 1.6, still);
    b.update(DEFAULT_SETTINGS, 1, 1 / 60, 1.6, still);
    expect(Array.from(a.forces.modes)).not.toEqual(Array.from(b.forces.modes));
  });

  test('gyre force strength is independent of the gyre size', () => {
    const f = new Forcing(1);
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.forcing.mediumStrength = 0;
    const peaks = (scale: number) => {
      s.forcing.largeScale = scale;
      f.update(s, 3, 1 / 60, 1.6, still);
      const out: number[] = [];
      for (let m = 0; m < f.forces.modeCount; m++) {
        const [, , r, a] = f.forces.modes.slice(m * 4, m * 4 + 4);
        out.push((0.858 * a) / r); // peak |curl psi| of the gyre
      }
      return out;
    };
    const small = peaks(0.5);
    const big = peaks(2);
    expect(small.length).toBeGreaterThan(0);
    small.forEach((v, i) => expect(v).toBeCloseTo(big[i], 10));
  });

  test('gyres evolve slowly and stay centred in the canvas', () => {
    const f = new Forcing(5);
    const width = 1.6;
    f.update(DEFAULT_SETTINGS, 10, 1 / 60, width, still);
    const a = Array.from(f.forces.modes.slice(0, f.forces.modeCount * 4));
    f.update(DEFAULT_SETTINGS, 10 + 1 / 60, 1 / 60, width, still);
    const b = Array.from(f.forces.modes.slice(0, f.forces.modeCount * 4));
    for (let m = 0; m < f.forces.modeCount; m++) {
      expect(a[m * 4]).toBeGreaterThan(-0.1 * width);
      expect(a[m * 4]).toBeLessThan(1.1 * width);
      expect(Math.abs(a[m * 4] - b[m * 4])).toBeLessThan(1e-3);
      expect(Math.abs(a[m * 4 + 3] - b[m * 4 + 3])).toBeLessThan(1e-2 * Math.abs(a[m * 4 + 3]) + 1e-6);
    }
  });

  test('stirrers stay inside the canvas and move smoothly', () => {
    const f = new Forcing(9);
    const width = 1.6;
    let prev: number[] | null = null;
    for (let t = 0; t < 300; t += 0.25) {
      f.update(DEFAULT_SETTINGS, t, 0.25, width, still);
      for (let i = 0; i < f.forces.stirrerCount; i++) {
        const [x, y] = f.forces.stirrers.slice(i * 4, i * 4 + 2);
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(width);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(1);
        if (prev) expect(Math.hypot(x - prev[i * 2], y - prev[i * 2 + 1])).toBeLessThan(0.25);
      }
      prev = Array.from({ length: f.forces.stirrerCount * 2 }, (_, k) => f.forces.stirrers[Math.floor(k / 2) * 4 + (k % 2)]);
    }
  });

  test('the stirrer count, pointer and dye sources follow the settings', () => {
    const f = new Forcing(2);
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.forcing.stirrers = 3;
    f.update(s, 0, 1 / 60, 1.6, still);
    expect(f.forces.stirrerCount).toBe(3);
    expect(f.dyeSources).toHaveLength(3);
    f.update(s, 0, 1 / 60, 1.6, { active: true, x: 0.5, y: 0.5, vx: 0.3, vy: 0 });
    expect(f.forces.stirrerCount).toBe(4);
    expect(f.dyeSources).toHaveLength(4);
    s.dye.injection = 0;
    f.update(s, 0, 1 / 60, 1.6, still);
    expect(f.dyeSources).toHaveLength(0);
  });

  test('the plume is off by default and adds nothing', () => {
    const f = new Forcing(2);
    f.update(DEFAULT_SETTINGS, 4, 1 / 60, 1.6, still);
    expect(f.plume).toBeNull();
    expect(f.dyeSources).toHaveLength(DEFAULT_SETTINGS.forcing.stirrers);
    expect(f.spawnCount).toBe(DEFAULT_SETTINGS.forcing.stirrers);
  });

  test('the plume source follows its settings and feeds smoke-coloured dye', () => {
    const f = new Forcing(2);
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.plume.enabled = true;
    s.forcing.stirrers = 0;
    f.update(s, 4, 1 / 60, 1.6, still);
    const p = f.plume!;
    expect(p).not.toBeNull();
    expect(p.buoyancy).toBeCloseTo(s.plume.buoyancy * 0.1, 10);
    expect(p.weight).toBeCloseTo(s.plume.weight * 0.1, 10);
    expect(p.y).toBe(s.plume.y);
    expect(p.radius).toBe(s.plume.radius);
    expect(p.smoke).toBe(s.plume.smoke);
    expect(p.heat).toBeGreaterThan(0);
    expect(p.jetY).toBeGreaterThan(0);
    expect(p.ventStart).toBeCloseTo(1 - s.plume.vent, 10);
    expect(f.dyeSources).toHaveLength(1);
    expect(f.dyeSources[0].amount).toBeCloseTo(s.plume.smoke / 60, 10);
    expect(f.spawnCount).toBe(1);
  });

  test('the plume source wobbles around its home, and holds still without wobble', () => {
    const f = new Forcing(6);
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.plume.enabled = true;
    const width = 1.6;
    const xs: number[] = [];
    for (let t = 0; t < 60; t += 0.5) {
      const p = f.plumeSource(s, t, width);
      xs.push(p.x);
      expect(Math.abs(p.x - s.plume.x * width)).toBeLessThanOrEqual(2 * s.plume.wobble * s.plume.radius + 1e-9);
      expect(Math.abs(Math.atan2(p.jetX, p.jetY))).toBeLessThan(0.5);
      expect(p.jetY).toBeGreaterThan(0);
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.5 * s.plume.wobble * s.plume.radius);
    s.plume.wobble = 0;
    const still0 = f.plumeSource(s, 1, width);
    const still1 = f.plumeSource(s, 9, width);
    expect(still0.x).toBe(still1.x);
    expect(still0.jetX).toBe(0);
    expect(still0.heat).toBe(still1.heat);
  });

  test('the stirrers, the pointer and the plume never overflow the dye sources', () => {
    const f = new Forcing(2);
    const s = cloneSettings(DEFAULT_SETTINGS);
    s.plume.enabled = true;
    s.forcing.stirrers = 8;
    f.update(s, 0, 1 / 60, 1.6, { active: true, x: 0.5, y: 0.5, vx: 0.3, vy: 0 });
    expect(f.dyeSources.length).toBeLessThanOrEqual(9);
    expect(f.forces.stirrerCount).toBeLessThanOrEqual(8);
  });
});
