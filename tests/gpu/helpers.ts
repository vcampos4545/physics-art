import { createContext, formats, PingPong, Target } from '../../src/gl/gl';
import { FluidSolver } from '../../src/pieces/fluid/solver';

let shared: ReturnType<typeof createContext> | null = null;

/** One WebGL2 context for the whole test file (browsers cap live contexts). */
export function makeGL() {
  if (!shared) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4;
    shared = createContext(canvas);
  }
  return shared;
}

/** Inputs for applyForces with every term switched off. */
export function noForces(dt: number) {
  return {
    dt, drag: 0, confinement: 0, viscosity: 0,
    modes: new Float32Array(64), modeCount: 0,
    stirrers: new Float32Array(32), stirrerParams: new Float32Array(32), stirrerCount: 0,
  };
}

export function makeSolver(nx: number, ny: number, dyeScale = 1) {
  const { gl, caps } = makeGL();
  if (!caps.floatRender) throw new Error('tests need EXT_color_buffer_float');
  return { gl, caps, solver: new FluidSolver(gl, caps, { nx, ny, dyeScale }) };
}

/** Upload face velocities given as functions of domain position. */
export function setFaceVelocity(
  solver: FluidSolver,
  u: (x: number, y: number) => number,
  v: (x: number, y: number) => number,
) {
  const { nx, ny, h } = solver;
  const data = new Float32Array(nx * ny * 2);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = (j * nx + i) * 2;
      data[k] = i === 0 ? 0 : u(i * h, (j + 0.5) * h);
      data[k + 1] = j === 0 ? 0 : v((i + 0.5) * h, j * h);
    }
  }
  solver.velocity.read.upload(data);
}

/** Read channel `c` of a target into an nx*ny array. */
export function readChannel(t: Target, c = 0): Float32Array {
  const rgba = t.readRGBA();
  const out = new Float32Array(t.width * t.height);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4 + c];
  return out;
}

export function maxAbs(a: ArrayLike<number>, pick?: (i: number) => boolean): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) if (!pick || pick(i)) m = Math.max(m, Math.abs(a[i]));
  return m;
}

export function fieldPair(gl: WebGL2RenderingContext, caps: ReturnType<typeof makeGL>['caps'], w: number, h: number) {
  const f = formats(gl, caps);
  return { field: new PingPong(gl, w, h, f.rgba32), fwd: new Target(gl, w, h, f.rgba32), back: new Target(gl, w, h, f.rgba32) };
}
