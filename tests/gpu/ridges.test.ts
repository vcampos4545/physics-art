import { afterAll, describe, expect, test } from 'vitest';
import { PRESETS, resolvePreset } from '../../src/pieces/ridges/presets';
import { Renderer, type RidgeFrame } from '../../src/pieces/ridges/renderer';
import { DEFAULT_SETTINGS, type RidgeSettings, mergeSettings } from '../../src/pieces/ridges/settings';
import { GUARD } from '../../src/pieces/ridges/shaders';
import {
  type MotionState,
  advanceMotion,
  buildCamera,
  buildRows,
  buildTerrain,
  createTerrainNoise,
  initialMotion,
  sampleTerrain,
  screenY,
} from '../../src/pieces/ridges/terrain';
import { makeGL } from './helpers';

const W = 320, H = 200;
let shared: Renderer | null = null;
function renderer(): Renderer {
  if (!shared) {
    const { gl, caps } = makeGL();
    if (!caps.floatRender) throw new Error('tests need EXT_color_buffer_float');
    shared = new Renderer(gl, caps);
    shared.resize(W, H);
  }
  return shared;
}
afterAll(() => shared?.dispose());

function frame(s: RidgeSettings, st: MotionState): RidgeFrame {
  const terrain = buildTerrain(s, st);
  const camera = buildCamera(s, st, terrain, createTerrainNoise(s.seed));
  return { settings: s, rows: buildRows(s, st, H), terrain, camera, pixelScale: 1, time: 0 };
}

/** Linear colour of the scene before the finish, bottom row first. `heights` replaces the terrain. */
function draw(f: RidgeFrame, heights?: (x: number, row: number) => number): Float32Array {
  const r = renderer();
  r.allocate(f.settings.lines.detail, f.rows.length);
  r.uploadRows(f.rows);
  if (heights) {
    const { width, height } = r.heights!;
    const data = new Float32Array(width * height * 4);
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) data.set([heights((i - GUARD) / (width - 1 - 2 * GUARD), j), 0.6, 0, 0.5], (j * width + i) * 4);
    }
    r.heights!.upload(data);
  } else r.computeHeights(f, W / H);
  r.drawScene(f);
  return r.post.target.readRGBA(0);
}
const pixel = (img: Float32Array, x: number, y: number) => img.subarray((y * W + x) * 4, (y * W + x) * 4 + 3);
/** How many pixels differ visibly. */
function changed(a: Float32Array, b: Float32Array): number {
  let n = 0;
  for (let i = 0; i < W * H; i++) if ([0, 1, 2].some((c) => Math.abs(a[i * 4 + c] - b[i * 4 + c]) > 0.02)) n++;
  return n;
}
const toPixel = (sy: number) => (sy + 0.5) * H;

describe('ridge heights', () => {
  test('the shader matches the CPU terrain in every preset', () => {
    for (const preset of PRESETS) {
      const s = resolvePreset(preset);
      s.lines.detail = 480;
      const st = initialMotion(s);
      for (let i = 0; i < 40; i++) advanceMotion(st, s, 0.5);
      const f = frame(s, st);
      const r = renderer();
      r.allocate(s.lines.detail, f.rows.length);
      r.uploadRows(f.rows);
      r.computeHeights(f, W / H);
      const got = r.heights!.readRGBA();
      const cols = r.heights!.width;
      const noise = createTerrainNoise(s.seed);
      let worst = 0, peak = 0;
      for (let j = 0; j < f.rows.length; j += 5) {
        const row = f.rows[j];
        const dx = ((W / H / (cols - 1 - 2 * GUARD)) * row.z) / f.camera.lens;
        for (let i = 0; i < cols; i += 13) {
          const want = sampleTerrain(noise, f.terrain, f.camera.x + (i - 0.5 * (cols - 1)) * dx, row, dx);
          const k = (j * cols + i) * 4;
          [want.height, want.tone, want.pulse, want.drift].forEach((v, c) => (worst = Math.max(worst, Math.abs(got[k + c] - v))));
          peak = Math.max(peak, want.height);
        }
      }
      expect(peak, preset.id).toBeGreaterThan(0.1);
      expect(worst, preset.id).toBeLessThan(2e-3);
    }
  });
});

describe('hidden lines', () => {
  // three lines, nothing in the sky, no haze: the front one is a block in the middle of the screen
  const s = mergeSettings(DEFAULT_SETTINGS, {
    lines: { count: 3, spacing: 0.5, detail: 480, variation: 0, crest: 0, rim: 0, fill: 0, minGap: 0, width: 2 },
    view: { near: 1.5, height: 1, tilt: 0, lens: 1, sway: 0 },
    sky: { body: 'none', glow: 0, stars: 0, haze: 0, mist: 0 },
  });
  const st = initialMotion(s);
  const f = frame(s, st);
  for (const r of f.rows) Object.assign(r, { rise: 1, exit: 1, density: 1 });
  const block = (back: number) => (x: number, row: number) => (row === 0 ? (x > 0.3 && x < 0.7 ? 1.1 : 0) : row === 1 ? back : 0.05);

  test('a line behind a taller one is hidden by it and seen beside it', () => {
    const img = draw(f, block(0.6));
    const y = Math.floor(toPixel(screenY(f.camera, 0.6, f.rows[1].z)));
    const lum = (x: number) => Math.max(...[-1, 0, 1].map((d) => pixel(img, x, y + d)[2]));
    const [beside, behind] = [lum(Math.round(0.1 * W)), lum(Math.round(0.5 * W))];
    expect(beside).toBeGreaterThan(0.1);
    expect(behind).toBeLessThan(0.01);
    // and the front line itself is drawn, over the open sky
    const top = Math.floor(toPixel(screenY(f.camera, 1.1, f.rows[0].z)));
    expect(Math.max(...[-1, 0, 1].map((d) => pixel(img, W / 2, top + d)[2]))).toBeGreaterThan(0.1);
  });

  test('whatever a hidden line does leaves no trace in front of it', () => {
    const a = draw(f, block(0.2)), b = draw(f, block(0.8));
    const top = Math.floor(toPixel(screenY(f.camera, 1.1, f.rows[0].z))) - 3;
    let inside = 0, outside = 0;
    for (let y = 0; y < top; y++) {
      for (let x = 0; x < W; x++) {
        const d = Math.abs(pixel(a, x, y)[2] - pixel(b, x, y)[2]);
        if (x > 0.32 * W && x < 0.68 * W) inside = Math.max(inside, d);
        else outside = Math.max(outside, d);
      }
    }
    expect(inside).toBe(0);
    expect(outside).toBeGreaterThan(0.1);
  });
});

describe('fly-over', () => {
  test('the picture does not jump when a line leaves in front and another rises on the horizon', () => {
    for (const preset of PRESETS) {
      const s = resolvePreset(preset);
      s.lines.detail = 480;
      const at = (phase: number, index: number) => {
        const noiseZ = (index + phase) * s.lines.spacing * s.terrain.scale;
        return draw(frame(s, { ...initialMotion(s), rowPhase: phase, rowIndex: index, noiseZ, clock: 1 }));
      };
      const e = 1e-5;
      // a real move changes the picture, so the comparison can see one
      expect(changed(at(0.2, 36), at(0.8, 36)), preset.id).toBeGreaterThan(200);
      // Between the instants around a handover only the odd pixel on a
      // needle-sharp peak may flip, as it does in any step this small.
      expect(changed(at(1 - e, 36), at(e, 37)), preset.id).toBeLessThanOrEqual(6);
    }
  });
});
