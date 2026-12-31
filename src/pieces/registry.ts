import { brainPiece } from './brain';
import { cyclicPiece } from './cyclic';
import { elementaryPiece } from './elementary';
import { flockingPiece } from './flocking';
import { fluidPiece } from './fluid';
import { fractalPiece } from './fractal';
import { galaxyPiece } from './galaxy';
import { horizonPiece } from './horizon';
import { interferencePiece } from './interference';
import { lifePiece } from './life';
import { morphogenesisPiece } from './morphogenesis';
import { ridgesPiece } from './ridges';
import type { PieceDefinition } from './types';

/**
 * Every piece in the series, in the order the landing page shows them. Each
 * one also needs a thumbnail at public/thumbnails/<id>.jpg.
 */
export const PIECES: readonly PieceDefinition[] = [fluidPiece, flockingPiece, galaxyPiece, horizonPiece, interferencePiece, ridgesPiece, fractalPiece, morphogenesisPiece, lifePiece, cyclicPiece, brainPiece, elementaryPiece];

/** The piece with this id, or null (the landing page) for none or an unknown id. */
export function findPiece(id: string | null): PieceDefinition | null {
  return PIECES.find((p) => p.id === id) ?? null;
}
