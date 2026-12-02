// ─────────────────────────────────────────────────────────────────────────────
//  types.ts: the CONTRACT between your engine (game.ts) and the UI (ui/*).
//
//  The UI only ever talks to your engine through the `ChessGame` interface
//  below. Don't rename anything here; otherwise you're free to add whatever
//  private fields and helpers you like inside game.ts.
// ─────────────────────────────────────────────────────────────────────────────

export type Color = 'w' | 'b';

/** p = pawn, n = knight, b = bishop, r = rook, q = queen, k = king */
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

export interface Piece {
  type: PieceType;
  color: Color;
}

/**
 * A square is an index 0..63.
 *
 *   index = rank * 8 + file      (file 0..7 = a..h, rank 0..7 = 1..8)
 *
 *   a1 = 0,  b1 = 1, ... h1 = 7
 *   a2 = 8,  ...
 *   a8 = 56, ...        h8 = 63
 */
export type Square = number;

/**
 * What kind of special handling a move needs when it is played.
 *  - 'normal'      : quiet move or ordinary capture (promotion is signalled separately)
 *  - 'double-push' : pawn moved two squares (creates an en passant target)
 *  - 'en-passant'  : pawn captures en passant (the captured pawn is NOT on `to`)
 *  - 'castle'      : king moves two squares; the rook jumps over it
 */
export type MoveFlag = 'normal' | 'double-push' | 'en-passant' | 'castle';

export interface Move {
  from: Square;
  to: Square;
  /** The type of the piece that is moving (before promotion). */
  piece: PieceType;
  /** Type of the piece that gets captured, if any (also set for en passant: 'p'). */
  captured?: PieceType;
  /** Set when a pawn reaches the last rank: 'q' | 'r' | 'b' | 'n'. */
  promotion?: PieceType;
  flag: MoveFlag;
}

export type DrawReason = 'fifty-move' | 'insufficient-material' | 'threefold-repetition';

export type GameStatus =
  | { kind: 'playing'; inCheck: boolean }
  | { kind: 'checkmate'; winner: Color }
  | { kind: 'stalemate' }
  | { kind: 'draw'; reason: DrawReason };

/** Everything the UI needs from your engine. Implement this in game.ts. */
export interface ChessGame {
  /** The piece on a square, or null if it's empty. */
  pieceAt(square: Square): Piece | null;

  /** Whose turn it is. */
  turn(): Color;

  /**
   * Every LEGAL move for the side to move.
   * A pawn promotion appears as four separate moves (one per promotion piece).
   */
  legalMoves(): Move[];

  /** Play a move. It will always be one of the objects returned by legalMoves(). */
  makeMove(move: Move): void;

  /** Take back the last move. Does nothing if no moves were played. */
  undo(): void;

  /** Is the game still on? Who won? Why did it end? */
  status(): GameStatus;

  /** All moves played so far, oldest first. */
  history(): Move[];
}

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
