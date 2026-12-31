// High-precision orbits on BigInt fixed point: the reference orbit that the
// perturbation engine follows, and direct iteration of a single point (the
// ground truth the tests compare the engine against).

import { BAILOUT2, type FractalId } from './formulas';
import type { BigPoint } from './bigfixed';

/** Reference-engine fractals (parameter-plane maps with critical point 0). */
export type ReferenceFractal = 'mandelbrot' | 'burning-ship' | 'tricorn' | 'multibrot';

export function isReferenceFractal(id: FractalId): id is ReferenceFractal {
  return id === 'mandelbrot' || id === 'burning-ship' || id === 'tricorn' || id === 'multibrot';
}

export interface ReferenceOrbit {
  /** Z_0 .. Z_(length-1) as interleaved x, y doubles. Z_0 = 0. */
  orbit: Float64Array;
  length: number;
  /** True when the reference itself escaped (it then ends at its first point past the bailout). */
  escaped: boolean;
}

/** Top 60 bits of a fixed-point value as a double; for |v| below ~2^60. */
function fixedToNumber(v: bigint, bits: number, bigShift: bigint, scale: number): number {
  return bits > 60 ? Number(v >> bigShift) * scale : Number(v) / 2 ** bits;
}

/**
 * One step of the map at fixed point: returns [x', y'] for z = (x, y), c = (cx, cy),
 * all at the same precision; b = BigInt(bits).
 */
export function stepFixed(f: ReferenceFractal, x: bigint, y: bigint, cx: bigint, cy: bigint, b: bigint): [bigint, bigint] {
  switch (f) {
    case 'mandelbrot':
      return [((x * x - y * y) >> b) + cx, ((x * y) >> (b - 1n)) + cy];
    case 'tricorn':
      return [((x * x - y * y) >> b) + cx, -((x * y) >> (b - 1n)) + cy];
    case 'burning-ship': {
      const ax = x < 0n ? -x : x, ay = y < 0n ? -y : y;
      return [((x * x - y * y) >> b) + cx, ((ax * ay) >> (b - 1n)) + cy];
    }
    case 'multibrot': {
      const xx = x * x, yy = y * y;
      return [((x * (xx - 3n * yy)) >> (2n * b)) + cx, ((y * (3n * xx - yy)) >> (2n * b)) + cy];
    }
  }
}

/** The orbit of the critical point 0 under the map with parameter c, to at most maxLength points. */
export function referenceOrbit(f: ReferenceFractal, c: BigPoint, maxLength: number): ReferenceOrbit {
  const bits = c.bits;
  const b = BigInt(bits);
  const bigShift = BigInt(Math.max(0, bits - 60));
  const scale = 2 ** -60;
  const limit = BigInt(BAILOUT2) << (2n * b);
  const orbit = new Float64Array(maxLength * 2);
  let x = 0n, y = 0n;
  let n = 0;
  let escaped = false;
  for (; n < maxLength; n++) {
    orbit[n * 2] = fixedToNumber(x, bits, bigShift, scale);
    orbit[n * 2 + 1] = fixedToNumber(y, bits, bigShift, scale);
    if (x * x + y * y > limit) {
      escaped = true;
      n++;
      break;
    }
    [x, y] = stepFixed(f, x, y, c.x, c.y, b);
  }
  return { orbit: orbit.subarray(0, n * 2), length: n, escaped };
}

export interface DirectResult {
  escaped: boolean;
  /** Index of the first point past the bailout (or maxIter). */
  iter: number;
  /** That point, as doubles. */
  z: [number, number];
}

/** Iterate one parameter point directly at fixed point: the ground truth for the perturbation engine. */
export function directIterate(f: ReferenceFractal, c: BigPoint, maxIter: number): DirectResult {
  const bits = c.bits;
  const b = BigInt(bits);
  const bigShift = BigInt(Math.max(0, bits - 60));
  const limit = BigInt(BAILOUT2) << (2n * b);
  let x = 0n, y = 0n;
  for (let n = 0; n < maxIter; n++) {
    if (x * x + y * y > limit) {
      return { escaped: true, iter: n, z: [fixedToNumber(x, bits, bigShift, 2 ** -60), fixedToNumber(y, bits, bigShift, 2 ** -60)] };
    }
    [x, y] = stepFixed(f, x, y, c.x, c.y, b);
  }
  return { escaped: false, iter: maxIter, z: [fixedToNumber(x, bits, bigShift, 2 ** -60), fixedToNumber(y, bits, bigShift, 2 ** -60)] };
}

/** Bits a reference needs to stay exact for a view of half-height 2^logScale. */
export function bitsFor(logScale: number): number {
  return Math.max(64, Math.ceil(-logScale) + 72);
}
