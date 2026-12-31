import { afterAll, describe, expect, test } from 'vitest';
import { FULLSCREEN_VS, Program, Target, drawFullscreen, makeTexture } from '../../src/gl/gl';
import { B_CRIT, exactDeflection, shadowAngle } from '../../src/pieces/horizon/geodesic';
import { buildFrame, initialMotion, advanceMotion } from '../../src/pieces/horizon/piece';
import { PRESETS, resolvePreset } from '../../src/pieces/horizon/presets';
import { Renderer, escapeRadius } from '../../src/pieces/horizon/renderer';
import { DEFAULT_SETTINGS, type HorizonSettings, mergeSettings } from '../../src/pieces/horizon/settings';
import { traceShader } from '../../src/pieces/horizon/shaders';
import { makeGL } from './helpers';

// ---- the integrator itself: the trace shader's own loop, run on given rays ----

let probe: Program | null = null;
afterAll(() => probe?.dispose());

interface ProbeResult {
  dir: [number, number, number];
  status: number; // 1 captured, 2 escaped, 0 unfinished
  steps: number;
  rMin: number;
}

/** Run the trace shader's PROBE build on rays given by position and direction. */
function trace(rays: Array<{ pos: number[]; dir: number[] }>, opts: { step: number; maxSteps: number; escape: number; lensing?: number }): ProbeResult[] {
  const { gl, caps } = makeGL();
  if (!caps.floatRender) throw new Error('tests need EXT_color_buffer_float');
  probe ??= new Program(gl, FULLSCREEN_VS, traceShader(true), 'horizon-probe');
  const n = rays.length;
  const fmt = { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST };
  const upload = (pick: (r: { pos: number[]; dir: number[] }) => number[]) => {
    const t = makeTexture(gl, n, 1, fmt);
    const data = new Float32Array(n * 4);
    rays.forEach((r, i) => data.set(pick(r), i * 4));
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, 1, gl.RGBA, gl.FLOAT, data);
    return t;
  };
  const posTex = upload((r) => r.pos), dirTex = upload((r) => r.dir);
  const outTex = [makeTexture(gl, n, 1, fmt), makeTexture(gl, n, 1, fmt)];
  const target = new Target(gl, n, 1, fmt, outTex);
  probe.use()
    .tex('uRayPos', posTex, 0)
    .tex('uRayDir', dirTex, 1)
    .float('uLensing', opts.lensing ?? 1)
    .float('uStep', opts.step)
    .int('uMaxSteps', opts.maxSteps)
    .float('uEscape', opts.escape);
  target.bind();
  drawFullscreen(gl);
  const end = target.readRGBA(0), info = target.readRGBA(1);
  gl.deleteFramebuffer(target.fbo);
  for (const t of [posTex, dirTex, ...outTex]) gl.deleteTexture(t);
  return rays.map((_, i) => ({
    dir: [end[i * 4], end[i * 4 + 1], end[i * 4 + 2]],
    status: end[i * 4 + 3],
    steps: info[i * 4],
    rMin: info[i * 4 + 1],
  }));
}

/**
 * A ray coming in along +x from `far` away with impact parameter b (the
 * launch scales its sideways part by 1/√(1 − 1/r)). It starts at 2000 rs, or
 * 250 b for wide rays, so that the bending it missed on the way in is
 * below 10⁻⁹ of the total.
 */
const incoming = (b: number) => {
  const far = Math.max(2000, 250 * b);
  return { pos: [-far, b * Math.sqrt(1 - 1 / far), 0, 0], dir: [1, 0, 0, 0] };
};
/** How far an escaped ray was turned from +x towards the hole. */
const deflection = (r: ProbeResult) => Math.atan2(-r.dir[1], r.dir[0]);
const PIECE = { step: DEFAULT_SETTINGS.quality.step, maxSteps: DEFAULT_SETTINGS.quality.maxSteps, escape: escapeRadius(30) };

describe('the geodesic integrator on the GPU', () => {
  test('rays just inside the critical impact parameter fall in, rays just outside escape', () => {
    for (const eps of [0.01, 0.002]) {
      const [inside, outside] = trace([incoming(B_CRIT * (1 - eps)), incoming(B_CRIT * (1 + eps))], PIECE);
      expect(inside.status, `b = bc(1 - ${eps})`).toBe(1);
      expect(outside.status, `b = bc(1 + ${eps})`).toBe(2);
      // the escaping one skims the photon sphere first
      expect(outside.rMin).toBeGreaterThan(1.5);
      expect(outside.rMin).toBeLessThan(1.65);
    }
    // closer still, with a finer step
    const [inside, outside] = trace([incoming(B_CRIT * 0.999), incoming(B_CRIT * 1.001)], { ...PIECE, step: 0.03, maxSteps: 1200 });
    expect([inside.status, outside.status]).toEqual([1, 2]);
  });

  test('the weak-field deflection approaches 2 rs / b', () => {
    const bs = [25, 50, 100, 200, 400];
    const res = trace(bs.map(incoming), PIECE);
    const ratio = res.map((r, i) => (deflection(r) * bs[i]) / 2);
    res.forEach((r) => expect(r.status).toBe(2));
    // the next order, 15π/16 (rs/b)², shrinks as 1/b
    ratio.forEach((q, i) => expect(Math.abs(q - 1), `b = ${bs[i]}`).toBeLessThan(2 / bs[i]));
    for (let i = 1; i < ratio.length; i++) expect(Math.abs(ratio[i] - 1)).toBeLessThan(Math.abs(ratio[i - 1] - 1));
    // and the full deflection matches the exact integral, strong field included
    const strong = [2.7, 3, 4, 6, 10, 50];
    trace(strong.map(incoming), PIECE).forEach((r, i) => {
      expect(r.status).toBe(2);
      expect(Math.abs(deflection(r) - exactDeflection(strong[i])), `b = ${strong[i]}`).toBeLessThan(1e-3);
    });
  });

  test('refining the step converges on the exact deflection at fourth order', () => {
    for (const b of [2.7, 3]) {
      const exact = exactDeflection(b);
      const errs = [0.4, 0.2, 0.1].map((step) => Math.abs(deflection(trace([incoming(b)], { step, maxSteps: 4000, escape: 60 })[0]) - exact));
      expect(errs[0] / errs[1], `b = ${b}`).toBeGreaterThan(8);
      expect(errs[1] / errs[2], `b = ${b}`).toBeGreaterThan(8);
      expect(errs[2]).toBeLessThan(1e-4);
    }
  });

  test('a ray that leaves past the escape radius gets the rest of its deflection analytically', () => {
    const bs = [8, 20];
    const near = trace(bs.map(incoming), { step: 0.05, maxSteps: 4000, escape: 40 });
    const far = trace(bs.map(incoming), { step: 0.05, maxSteps: 4000, escape: 1500 });
    near.forEach((r, i) => expect(Math.abs(deflection(r) - deflection(far[i]))).toBeLessThan(2e-5));
  });
});

// ---- the piece's own render ----------------------------------------------------

const W = 240, H = 160;
let shared: Renderer | null = null;
function renderer(): Renderer {
  if (!shared) {
    const { gl, caps } = makeGL();
    shared = new Renderer(gl, caps);
    shared.resize(W, H, W, H);
  }
  return shared;
}
afterAll(() => shared?.dispose());

function render(s: HorizonSettings, seconds = 5): Float32Array {
  const m = initialMotion();
  for (let i = 0; i < seconds * 10; i++) advanceMotion(m, s, 0.1);
  return renderer().renderTrace(buildFrame(s, m, W / H)).readRGBA(0);
}
const lum = (img: Float32Array, x: number, y: number) => {
  const k = (y * W + x) * 4;
  return 0.2126 * img[k] + 0.7152 * img[k + 1] + 0.0722 * img[k + 2];
};

/** Nothing but an evenly lit sky: the shadow is whatever is black. */
const bare = (camera: Partial<HorizonSettings['camera']>, lensing = 1) =>
  mergeSettings(DEFAULT_SETTINGS, {
    camera: { orbit: 0, sway: 0, roll: 0, shiftX: 0, shiftY: 0, azimuth: 0, ...camera },
    disk: { density: 0 },
    light: { lensing },
    sky: { ambient: 1, stars: 0, nebula: 0 },
    extras: { body: 0, grid: 0 },
  });

describe('the rendered black hole', () => {
  test('the shadow has the size a static observer sees, b = 3√3/2 rs', () => {
    for (const distance of [12, 30]) {
      const s = bare({ distance, elevation: 20, fov: 40 });
      const img = render(s);
      const y = H / 2;
      // walk out from the centre to the first lit pixel, on both sides
      const edge = (dx: number) => {
        let x = W / 2;
        while (lum(img, Math.round(x), y) < 1e-4) x += dx;
        return Math.abs(x - W / 2);
      };
      const tanHalf = Math.tan((s.camera.fov * Math.PI) / 360);
      const want = (Math.tan(shadowAngle(distance)) / tanHalf) * (H / 2);
      expect(Math.abs(edge(1) - want), `right edge at r = ${distance}`).toBeLessThan(1.5);
      expect(Math.abs(edge(-1) - want), `left edge at r = ${distance}`).toBeLessThan(1.5);
    }
  });

  test('the far side of the disk is lifted over the shadow, and only because light bends', () => {
    const disk = (lensing: number) =>
      mergeSettings(bare({ distance: 30, elevation: 3, fov: 30 }, lensing), {
        disk: { density: 2, brightness: 2, gaps: 0, filaments: 0, inner: 3, outer: 14, thickness: 0.01 },
        sky: { ambient: 0 },
      });
    const tanHalf = Math.tan((30 * Math.PI) / 360);
    const pxPerRad = H / 2 / tanHalf;
    // a little way above the top of the shadow, straight over the hole
    const y = Math.round(H / 2 + (shadowAngle(30) + 0.04) * pxPerRad);
    const column = (img: Float32Array) => Math.max(...[-1, 0, 1].map((dy) => lum(img, W / 2, y + dy)));
    const bent = column(render(disk(1)));
    const straight = column(render(disk(0)));
    expect(bent).toBeGreaterThan(0.05);
    expect(straight).toBeLessThan(bent * 0.05);
  });

  test('the picture is the same for the same seed and moment, and changes with either', () => {
    for (const preset of PRESETS) {
      const s = resolvePreset(preset);
      s.camera.orbit = 0;
      const a = render(s, 7), b = render(s, 7);
      expect(a.every((v, i) => v === b[i]), preset.id).toBe(true);
      let peak = 0;
      for (let i = 0; i < a.length; i += 4) peak = Math.max(peak, a[i] + a[i + 1] + a[i + 2]);
      expect(peak, `${preset.id} draws something`).toBeGreaterThan(0.05);
      const later = render(s, 9);
      const reseeded = render({ ...s, seed: s.seed + 1 }, 7);
      const diff = (x: Float32Array) => x.some((v, i) => Math.abs(v - a[i]) > 1e-3);
      expect(diff(later), `${preset.id} moves`).toBe(true);
      expect(diff(reseeded), `${preset.id} depends on the seed`).toBe(true);
    }
  });
});
