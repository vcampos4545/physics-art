import { describe, expect, test } from 'vitest';
import { luminance } from '../../src/lib/color';
import { leafPaths } from '../../src/lib/settings';
import {
  B_CRIT,
  type Vec3,
  cameraPose,
  closestApproach,
  exactDeflection,
  impactParameter,
  launchVelocity,
  rayDirection,
  shadowAngle,
  traceRay,
} from '../../src/pieces/horizon/geodesic';
import { PALETTES, PALETTE_IDS } from '../../src/pieces/horizon/palettes';
import { advanceMotion, bodyPosition, initialMotion } from '../../src/pieces/horizon/piece';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from '../../src/pieces/horizon/presets';
import { DEFAULT_SETTINGS, FINISHES, SCHEMA, mergeSettings, validateSettings } from '../../src/pieces/horizon/settings';

const deflection = (dir: Vec3) => Math.atan2(-dir[1], dir[0]);
const incoming = (b: number, far = 2000): [Vec3, Vec3] => [[-far, b * Math.sqrt(1 - 1 / far), 0], [1, 0, 0]];

describe('light around the hole (TypeScript copy of the integrator)', () => {
  test('the exact deflection grows without bound towards the critical impact parameter and falls as 2 rs / b far out', () => {
    expect(exactDeflection(B_CRIT * 1.001)).toBeGreaterThan(5);
    expect(exactDeflection(B_CRIT * 1.01)).toBeGreaterThan(exactDeflection(B_CRIT * 1.1));
    for (const b of [100, 1000, 10000]) expect(Math.abs((exactDeflection(b) * b) / 2 - 1)).toBeLessThan(1.6 / b);
    // closest approach: 1.5 rs for the critical ray, b for a wide one
    expect(closestApproach(B_CRIT * (1 + 1e-9))).toBeCloseTo(1.5, 3);
    expect(closestApproach(1000)).toBeCloseTo(999.5, 0);
  });

  test('a static observer’s launch gives the ray b = r sin α / √(1 − rs/r)', () => {
    const pos: Vec3 = [7, 2, -3];
    const r = Math.hypot(...pos);
    for (const dir of [[1, 0, 0], [0, 1, 0.2], [-0.3, 0.1, 1]] as Vec3[]) {
      const d = Math.hypot(...dir);
      const cosA = (dir[0] * pos[0] + dir[1] * pos[1] + dir[2] * pos[2]) / (d * r);
      const v = launchVelocity(pos, dir);
      const h = Math.hypot(
        pos[1] * v[2] - pos[2] * v[1],
        pos[2] * v[0] - pos[0] * v[2],
        pos[0] * v[1] - pos[1] * v[0],
      );
      expect(h).toBeCloseTo((r * Math.sqrt(1 - cosA * cosA)) / Math.sqrt(1 - 1 / r), 10);
    }
  });

  test('the capture threshold sits at the critical impact parameter', () => {
    const opts = { step: DEFAULT_SETTINGS.quality.step, maxSteps: 2000, escape: 60 };
    for (const eps of [1e-2, 1e-3]) {
      expect(traceRay(...incoming(B_CRIT * (1 - eps)), opts).status).toBe('captured');
      expect(traceRay(...incoming(B_CRIT * (1 + eps)), opts).status).toBe('escaped');
    }
  });

  test('it matches the exact deflection and converges at fourth order', () => {
    for (const b of [2.7, 3.5, 5]) {
      const exact = exactDeflection(b);
      const errs = [0.4, 0.2, 0.1].map((step) => Math.abs(deflection(traceRay(...incoming(b), { step, maxSteps: 9999, escape: 60 }).dir) - exact));
      // halving the step cuts the error by about 2⁴
      expect(errs[0] / errs[1], `b = ${b}`).toBeGreaterThan(10);
      expect(errs[1] / errs[2], `b = ${b}`).toBeGreaterThan(10);
      expect(errs[2], `b = ${b}`).toBeLessThan(5e-5);
    }
  });

  test('the shadow seen from r has sin θ = (3√3/2) √(1 − rs/r) / r, at the edge of capture', () => {
    for (const r of [6, 20, 60]) {
      const theta = shadowAngle(r);
      const pos: Vec3 = [r, 0, 0];
      const at = (a: number) => traceRay(pos, [-Math.cos(a), Math.sin(a), 0], { step: 0.05, maxSteps: 4000, escape: 2 * r + 60 }).status;
      expect(at(theta * 0.995)).toBe('captured');
      expect(at(theta * 1.005)).toBe('escaped');
    }
    // from far away it tends to B_CRIT / r
    expect(shadowAngle(1e6) * 1e6).toBeCloseTo(B_CRIT, 4);
  });

  test('a ray keeps its impact parameter on its way out', () => {
    const [pos, dir] = incoming(6);
    const v = launchVelocity(pos, dir);
    expect(impactParameter(pos, v)).toBeCloseTo(6, 3);
  });

  test('the camera looks at the hole from its elevation and azimuth, with an orthonormal frame', () => {
    const cam = cameraPose(30, 20, 40, 10, 36);
    expect(Math.hypot(...cam.eye)).toBeCloseTo(30, 10);
    expect(Math.asin(cam.eye[2] / 30) * (180 / Math.PI)).toBeCloseTo(20, 10);
    const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    for (const [a, b] of [[cam.right, cam.up], [cam.up, cam.forward], [cam.right, cam.forward]] as Array<[Vec3, Vec3]>) expect(dot(a, b)).toBeCloseTo(0, 10);
    expect(dot(rayDirection(cam, 0, 0), cam.eye) / 30).toBeCloseTo(-1, 10);
    expect(dot(rayDirection(cam, 0, 1), cam.forward)).toBeCloseTo(Math.cos((18 * Math.PI) / 180), 10);
  });
});

describe('motion', () => {
  test('the flow, the drift and the body advance smoothly with the settings at the time', () => {
    const s = resolvePreset(findPreset('lantern'));
    const a = initialMotion(), b = initialMotion();
    for (let i = 0; i < 60; i++) advanceMotion(a, s, 1 / 60);
    for (let i = 0; i < 120; i++) advanceMotion(b, s, 1 / 120);
    expect(a.flowTime).toBeCloseTo(s.disk.flow, 6);
    expect(b.flowTime).toBeCloseTo(a.flowTime, 6);
    expect(Math.hypot(...bodyPosition(a, s).map((v, i) => v - bodyPosition(b, s)[i]))).toBeLessThan(1e-6);
    // the body stays on its orbit
    expect(Math.hypot(...bodyPosition(a, s))).toBeCloseTo(s.extras.bodyOrbit, 6);
    // a change of speed bends the motion from here on, without a jump
    const before = a.flowTime;
    advanceMotion(a, { ...s, disk: { ...s.disk, flow: 30 } }, 1 / 60);
    expect(a.flowTime - before).toBeCloseTo(0.5, 6);
  });
});

describe('settings and presets', () => {
  test('the schema covers every leaf and the defaults are valid', () => {
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual([]);
    expect(new Set(leafPaths(DEFAULT_SETTINGS))).toEqual(new Set(Object.keys(SCHEMA)));
  });

  test('bad settings are reported', () => {
    expect(validateSettings(mergeSettings(DEFAULT_SETTINGS, { disk: { inner: 8, outer: 6 } }))).not.toEqual([]);
    expect(validateSettings(mergeSettings(DEFAULT_SETTINGS, { light: { lensing: 3 } }))).not.toEqual([]);
    expect(validateSettings(mergeSettings(DEFAULT_SETTINGS, { look: { palette: 'nope' as 'veil' } }))).not.toEqual([]);
    expect(validateSettings(mergeSettings(DEFAULT_SETTINGS, { quality: { maxSteps: 100.5 } }))).not.toEqual([]);
  });

  test('every preset is valid, with a unique id, a name and a description', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(PRESETS.length).toBeLessThanOrEqual(9);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    for (const p of PRESETS) {
      expect(validateSettings(resolvePreset(p)), p.id).toEqual([]);
      expect(p.name.length).toBeGreaterThan(0);
      expect(p.description.length).toBeGreaterThan(20);
    }
    expect(PRESETS[0].id).toBe(DEFAULT_PRESET_ID);
    expect(resolvePreset(PRESETS[0])).toEqual(DEFAULT_SETTINGS);
    expect(findPreset('no-such')).toBe(PRESETS[0]);
  });

  test('the presets differ: palettes, finishes, views, and one without a disk', () => {
    const all = PRESETS.map(resolvePreset);
    expect(new Set(all.map((s) => s.look.palette)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(all.map((s) => s.look.finish))).toEqual(new Set(FINISHES));
    expect(all.some((s) => s.disk.density === 0)).toBe(true);
    expect(all.some((s) => s.extras.body > 0)).toBe(true);
    expect(all.some((s) => s.extras.grid > 0)).toBe(true);
    expect(all.some((s) => s.camera.elevation > 45)).toBe(true);
    expect(all.some((s) => Math.abs(s.camera.elevation) < 5)).toBe(true);
    // the default keeps moving, and is not the familiar orange
    const d = all[0];
    expect(d.disk.flow).toBeGreaterThan(0);
    expect(d.disk.evolve).toBeGreaterThan(0);
    expect(d.look.palette).not.toBe('furnace');
    // every preset renders at the default quality
    for (const s of all) expect(s.quality).toEqual(DEFAULT_SETTINGS.quality);
  });

  test('every palette is complete, its sky dark and its disk ramp brightening', () => {
    expect(PALETTE_IDS.length).toBeGreaterThanOrEqual(6);
    for (const id of PALETTE_IDS) {
      const p = PALETTES[id];
      expect(luminance(p.sky), id).toBeLessThan(0.005);
      for (const c of [...p.disk, ...p.nebula, p.stars, p.body, p.grid, p.paper, p.ink]) expect(c, id).toMatch(/^#[0-9a-f]{6}$/i);
      const lum = p.disk.map(luminance);
      for (let i = 1; i < lum.length; i++) expect(lum[i], `${id} stop ${i}`).toBeGreaterThan(lum[i - 1]);
      expect(luminance(p.paper)).toBeGreaterThan(luminance(p.ink) + 0.5);
    }
  });
});
