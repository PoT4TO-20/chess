// ─────────────────────────────────────────────────────────────────────────────
//  Premoves: moves queued while it's the opponent's turn. These helpers are pure
//  (board in, board/squares out) so they're easy to test and don't touch the engine.
//
//  Premove targets follow the piece's movement pattern only (blockers ignored,
//  own pieces excluded), because the position will change before the move plays.
//  Legality is checked for real against the engine when the premove fires.
// ─────────────────────────────────────────────────────────────────────────────

import type { Piece, PieceType, Square } from '../types';

export interface Premove {
  from: Square;
  to: Square;
  promotion?: PieceType;
}

const KNIGHT_DELTAS: [number, number][] = [
  [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
];
const KING_DELTAS: [number, number][] = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];
const ROOK_DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

/** The square `df` files and `dr` ranks away from `sq`, or -1 if that's off the board. */
function offset(sq: Square, df: number, dr: number): Square {
  const f = (sq % 8) + df;
  const r = Math.floor(sq / 8) + dr;
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1;
}

/** The board as it will look once every queued premove has been played. */
export function projectBoard(board: (Piece | null)[], queue: Premove[]): (Piece | null)[] {
  const out = board.slice();
  for (const { from, to, promotion } of queue) {
    const piece = out[from];
    if (!piece) continue;
    out[from] = null;
    out[to] = promotion ? { type: promotion, color: piece.color } : piece;
    // A king jumping two files is castling: bring the rook across too.
    if (piece.type === 'k' && Math.abs(to - from) === 2) {
      const [rookFrom, rookTo] = to > from ? [from + 3, from + 1] : [from - 4, from - 1];
      out[rookTo] = out[rookFrom];
      out[rookFrom] = null;
    }
  }
  return out;
}

/** Squares the piece on `from` could premove to. */
export function premoveTargets(board: (Piece | null)[], from: Square): Square[] {
  const piece = board[from];
  if (!piece) return [];
  const targets: Square[] = [];
  const add = (sq: Square) => {
    if (sq !== -1 && board[sq]?.color !== piece.color) targets.push(sq);
  };
  const steps = (deltas: [number, number][]) => deltas.forEach(([df, dr]) => add(offset(from, df, dr)));
  const lines = (dirs: [number, number][]) => {
    for (const [df, dr] of dirs) {
      for (let sq = offset(from, df, dr); sq !== -1; sq = offset(sq, df, dr)) add(sq);
    }
  };

  switch (piece.type) {
    case 'p': {
      const dir = piece.color === 'w' ? 1 : -1;
      const startRank = piece.color === 'w' ? 1 : 6;
      add(offset(from, 0, dir));
      if (Math.floor(from / 8) === startRank) add(offset(from, 0, 2 * dir));
      add(offset(from, -1, dir));
      add(offset(from, 1, dir));
      break;
    }
    case 'n':
      steps(KNIGHT_DELTAS);
      break;
    case 'k': {
      steps(KING_DELTAS);
      const home = piece.color === 'w' ? 4 : 60;
      const rookOn = (sq: Square) => board[sq]?.type === 'r' && board[sq]?.color === piece.color;
      if (from === home) {
        if (rookOn(home + 3)) add(home + 2);
        if (rookOn(home - 4)) add(home - 2);
      }
      break;
    }
    case 'b':
      lines(BISHOP_DIRS);
      break;
    case 'r':
      lines(ROOK_DIRS);
      break;
    case 'q':
      lines([...ROOK_DIRS, ...BISHOP_DIRS]);
      break;
  }
  return targets;
}
