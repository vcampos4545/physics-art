// A camera that orbits the centre of mass, z up. Column-major 4x4 matrices
// as WebGL expects them.

export type Mat4 = Float32Array;

export interface CameraPose {
  distance: number;
  /** Degrees above the xy plane. */
  elevation: number;
  /** Degrees around z. */
  azimuth: number;
  fov: number;
  aspect: number;
}

export interface CameraFrame {
  viewProj: Mat4;
  eye: [number, number, number];
  /** Unit vector from the eye towards the target. */
  forward: [number, number, number];
  /** Pixels per world unit at unit depth, for a viewport of the given height. */
  focal: number;
}

export function perspective(fovYDeg: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan((fovYDeg * Math.PI) / 360);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export function lookAt(eye: number[], target: number[], up: number[]): Mat4 {
  const f = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
  const s = norm(cross(f, up));
  const u = cross(s, f);
  const m = new Float32Array(16);
  m[0] = s[0]; m[4] = s[1]; m[8] = s[2];
  m[1] = u[0]; m[5] = u[1]; m[9] = u[2];
  m[2] = -f[0]; m[6] = -f[1]; m[10] = -f[2];
  m[12] = -(s[0] * eye[0] + s[1] * eye[1] + s[2] * eye[2]);
  m[13] = -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]);
  m[14] = f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2];
  m[15] = 1;
  return m;
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}

function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(v: number[]): number[] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** View-projection and eye of an orbiting camera looking at the origin. */
export function cameraFrame(p: CameraPose, viewportHeight: number): CameraFrame {
  const el = (Math.max(-89.5, Math.min(89.5, p.elevation)) * Math.PI) / 180;
  const az = (p.azimuth * Math.PI) / 180;
  const eye: [number, number, number] = [
    p.distance * Math.cos(el) * Math.cos(az),
    p.distance * Math.cos(el) * Math.sin(az),
    p.distance * Math.sin(el),
  ];
  const near = Math.max(0.05, p.distance * 0.01);
  const far = p.distance * 40 + 200;
  const view = lookAt(eye, [0, 0, 0], [0, 0, 1]);
  const proj = perspective(p.fov, p.aspect, near, far);
  const len = Math.hypot(eye[0], eye[1], eye[2]) || 1;
  return {
    viewProj: multiply(proj, view),
    eye,
    forward: [-eye[0] / len, -eye[1] / len, -eye[2] / len],
    focal: viewportHeight / (2 * Math.tan((p.fov * Math.PI) / 360)),
  };
}
