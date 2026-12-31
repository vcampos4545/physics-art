// The medium the wave solver runs in, as a grid of (c², damping) pairs:
// absorbing sponge layers at open edges, hard walls with slits, a reflecting
// stadium, a slow glass lens and a crystal of rods.

import type { InterferenceSettings, Medium } from './settings';

/** Refractive index of the lens (its wave speed is c / n). */
export const LENS_INDEX = 1.55;
/** Width of the absorbing layer at open edges, screen heights. */
export const SPONGE_WIDTH = 0.09;
/** Damping per step at the outer edge of the sponge. */
export const SPONGE_MAX = 0.12;

export interface MediumGrid {
  nx: number;
  ny: number;
  /** RGBA per cell: c² (0 = wall), damping per step, unused, unused. Row 0 is the bottom. */
  data: Float32Array;
}

/** World position (screen heights, origin at the centre) of a cell centre. */
export function cellCenter(i: number, j: number, nx: number, ny: number): [number, number] {
  return [(i + 0.5 - nx / 2) / ny, (j + 0.5 - ny / 2) / ny];
}

/** Where the slit wall stands, for a canvas of this aspect. */
export function slitWallX(aspect: number): number {
  return -aspect / 2 + 0.5;
}

export function buildMedium(kind: Medium, nx: number, ny: number, wavelength: number, m: InterferenceSettings['medium']): MediumGrid {
  const data = new Float32Array(nx * ny * 4);
  const h = 1 / ny;
  const aspect = nx / ny;
  const halfW = aspect / 2;
  const sponge = kind !== 'cavity';
  // a smooth 0..1 inside test from a signed distance (negative inside)
  const inside = (sd: number) => Math.min(1, Math.max(0, 0.5 - sd / (1.5 * h)));

  // stadium
  const sr = 0.45;
  const sx = Math.max(0, halfW - 0.035 - sr);
  // lens: intersection of two discs
  const lensR = 0.75, lensT = 0.17;
  const lensOff = lensR - lensT / 2;
  // crystal: hexagonal lattice of rods in a disc
  const lattice = 1.7 * wavelength;
  const rod = 0.28 * lattice;
  const crystalC: [number, number] = [0.12, 0], crystalR = 0.33;
  // slits
  const wallX = slitWallX(aspect);
  const wallHalf = Math.max(1.2 * h, 0.006);
  const slitW = m.slitWidth * wavelength;
  const gap = m.slitGap * wavelength;

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [x, y] = cellCenter(i, j, nx, ny);
      let c2 = 1;
      let damp = 0;
      if (sponge) {
        const edge = Math.min(halfW - Math.abs(x), 0.5 - Math.abs(y));
        if (edge < SPONGE_WIDTH) damp = SPONGE_MAX * ((SPONGE_WIDTH - edge) / SPONGE_WIDTH) ** 2;
      }
      switch (kind) {
        case 'slits': {
          if (Math.abs(x - wallX) < wallHalf) {
            let open = false;
            for (let s = 0; s < m.slits; s++) {
              const yc = (s - (m.slits - 1) / 2) * gap;
              if (Math.abs(y - yc) < slitW / 2) open = true;
            }
            if (!open) c2 = 0;
          }
          break;
        }
        case 'cavity': {
          const dx = Math.max(0, Math.abs(x) - sx);
          const sd = Math.hypot(dx, y) - sr;
          c2 = inside(sd);
          break;
        }
        case 'lens': {
          const sd = Math.max(Math.hypot(x - lensOff, y) - lensR, Math.hypot(x + lensOff, y) - lensR);
          const glass = inside(sd);
          c2 = 1 + glass * (1 / (LENS_INDEX * LENS_INDEX) - 1);
          break;
        }
        case 'crystal': {
          if (Math.hypot(x - crystalC[0], y - crystalC[1]) < crystalR) {
            // nearest lattice point of a hexagonal lattice
            const row = lattice * (Math.sqrt(3) / 2);
            const jr = Math.round((y - crystalC[1]) / row);
            const shift = (jr & 1) * 0.5 * lattice;
            const ir = Math.round((x - crystalC[0] - shift) / lattice);
            const px = crystalC[0] + ir * lattice + shift, py = crystalC[1] + jr * row;
            let best = Math.hypot(x - px, y - py);
            for (const [ox, oy] of [[lattice, 0], [-lattice, 0], [lattice / 2, row], [-lattice / 2, row], [lattice / 2, -row], [-lattice / 2, -row]]) {
              best = Math.min(best, Math.hypot(x - px - ox, y - py - oy));
            }
            if (best < rod) c2 = 0;
          }
          break;
        }
        case 'open':
          break;
      }
      const k = (j * nx + i) * 4;
      data[k] = c2;
      data[k + 1] = damp;
    }
  }
  return { nx, ny, data };
}
