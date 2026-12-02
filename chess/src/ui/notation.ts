// UI-side helpers for turning moves into human-readable text.
// (You don't need to touch this: it only reads the Move objects your engine produces.)

import type { GameStatus, Move, Square } from '../types';

export const FILES = 'abcdefgh';

export function squareName(sq: Square): string {
  return FILES[sq % 8] + String(Math.floor(sq / 8) + 1);
}

/**
 * Standard Algebraic Notation, e.g. "Nf3", "exd5", "O-O", "e8=Q+", "Rad1#".
 * @param move         the move being played
 * @param legalBefore  all legal moves in the position BEFORE the move (for disambiguation)
 * @param statusAfter  the game status AFTER the move (for + and #)
 */
export function toSan(move: Move, legalBefore: Move[], statusAfter: GameStatus | null): string {
  let san: string;

  if (move.flag === 'castle') {
    san = move.to % 8 === 6 ? 'O-O' : 'O-O-O';
  } else if (move.piece === 'p') {
    san = '';
    if (move.captured) san += FILES[move.from % 8] + 'x';
    san += squareName(move.to);
    if (move.promotion) san += '=' + move.promotion.toUpperCase();
  } else {
    san = move.piece.toUpperCase();
    // Other pieces of the same type that could also reach the same square.
    const rivals = legalBefore.filter(
      (m) => m.piece === move.piece && m.to === move.to && m.from !== move.from,
    );
    if (rivals.length > 0) {
      const sameFile = rivals.some((m) => m.from % 8 === move.from % 8);
      const sameRank = rivals.some((m) => Math.floor(m.from / 8) === Math.floor(move.from / 8));
      if (!sameFile) san += FILES[move.from % 8];
      else if (!sameRank) san += String(Math.floor(move.from / 8) + 1);
      else san += squareName(move.from);
    }
    if (move.captured) san += 'x';
    san += squareName(move.to);
  }

  if (statusAfter?.kind === 'checkmate') san += '#';
  else if (statusAfter?.kind === 'playing' && statusAfter.inCheck) san += '+';
  return san;
}
