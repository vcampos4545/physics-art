// The fractals of the piece and what each one needs from the engine.
//
// Two engines draw them (see README, "How the fractal dive works"):
//  - 'reference': escape-time sets in the parameter plane (Mandelbrot and its
//    relatives). Deep zoom by perturbation against one high-precision
//    reference orbit computed on the CPU.
//  - 'cycle': dynamical-plane fractals (Julia, Newton). The dive heads into a
//    repelling periodic point, where the set is exactly self-similar, and is
//    drawn relative to that cycle, so it needs no high precision at all.

export const FRACTAL_IDS = ['mandelbrot', 'burning-ship', 'tricorn', 'multibrot', 'julia', 'newton'] as const;
export type FractalId = (typeof FRACTAL_IDS)[number];

export type Engine = 'reference' | 'cycle';

export interface FractalInfo {
  id: FractalId;
  name: string;
  engine: Engine;
  /** Shader variant. */
  code: number;
  /** Degree of the map, for smooth colouring. */
  power: number;
  /** Where a new dive starts: centre and half-height of the view. */
  home: { x: number; y: number; halfHeight: number; rotation: number };
}

export const FRACTALS: Record<FractalId, FractalInfo> = {
  mandelbrot: { id: 'mandelbrot', name: 'Mandelbrot', engine: 'reference', code: 0, power: 2, home: { x: -0.6, y: 0, halfHeight: 1.25, rotation: 0 } },
  'burning-ship': { id: 'burning-ship', name: 'Burning Ship', engine: 'reference', code: 1, power: 2, home: { x: -1.7, y: -0.03, halfHeight: 0.16, rotation: Math.PI } },
  tricorn: { id: 'tricorn', name: 'Tricorn', engine: 'reference', code: 2, power: 2, home: { x: -1.76, y: 0, halfHeight: 0.08, rotation: 0 } },
  multibrot: { id: 'multibrot', name: 'Multibrot (z³)', engine: 'reference', code: 3, power: 3, home: { x: 0, y: 0, halfHeight: 1.25, rotation: Math.PI / 2 } },
  julia: { id: 'julia', name: 'Julia', engine: 'cycle', code: 4, power: 2, home: { x: 0, y: 0, halfHeight: 1.3, rotation: 0 } },
  newton: { id: 'newton', name: 'Newton', engine: 'cycle', code: 5, power: 2, home: { x: 0, y: 0, halfHeight: 1.4, rotation: 0 } },
};

/** Escape radius squared. Large, so the smooth iteration count is smooth. */
export const BAILOUT2 = 65536;
