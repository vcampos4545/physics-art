import { fluidPiece } from './fluid';
import type { PieceDefinition } from './types';

/** Every piece in the series. The first one is shown when no ?piece= is given. */
export const PIECES: readonly PieceDefinition[] = [fluidPiece];

export function findPiece(id: string | null): PieceDefinition {
  return PIECES.find((p) => p.id === id) ?? PIECES[0];
}
