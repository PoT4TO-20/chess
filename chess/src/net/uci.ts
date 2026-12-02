// Moves travel over the network as UCI strings ("e2e4", "a7a8q"): short, and
// independent of how the engine represents a Move internally.

import type { ChessGame, Move } from '../types';

const FILES = 'abcdefgh';

const squareName = (sq: number) => FILES[sq % 8] + String(Math.floor(sq / 8) + 1);

/** Move → "e2e4" / "a7a8q" */
export function moveToUci(m: Move): string {
  return squareName(m.from) + squareName(m.to) + (m.promotion ?? '');
}

/** The legal move matching a UCI string, or undefined if it isn't legal here. */
export function findMove(game: ChessGame, uci: string): Move | undefined {
  return game.legalMoves().find((m) => moveToUci(m) === uci);
}
