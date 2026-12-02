// ─────────────────────────────────────────────────────────────────────────────
//  game.ts: the chess engine. Implements the `ChessGame` contract from types.ts.
// ─────────────────────────────────────────────────────────────────────────────

import {
  type ChessGame,
  type Color,
  type GameStatus,
  type Move,
  type Piece,
  type PieceType,
  type Square,
  START_FEN,
} from './types';

interface CastlingRights {
  wK: boolean;
  wQ: boolean;
  bK: boolean;
  bQ: boolean;
}

/** Everything makeMove() overwrites that undo() can't recompute from the move itself. */
interface UndoRecord {
  move: Move;
  castling: CastlingRights;
  epSquare: Square | null;
  halfmoveClock: number;
  fullmoveNumber: number;
}

const FILES = 'abcdefgh';
const PROMOTIONS: PieceType[] = ['q', 'r', 'b', 'n'];

const KNIGHT_DELTAS: [number, number][] = [
  [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
];
const KING_DELTAS: [number, number][] = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];
const ROOK_DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

// Corner squares (index = rank * 8 + file).
const A1 = 0, H1 = 7, A8 = 56, H8 = 63;

const fileOf = (sq: Square) => sq % 8;
const rankOf = (sq: Square) => Math.floor(sq / 8);

/** The square `df` files and `dr` ranks away from `sq`, or -1 if that's off the board. */
function offset(sq: Square, df: number, dr: number): Square {
  const f = fileOf(sq) + df;
  const r = rankOf(sq) + dr;
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1;
}

const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

export class Game implements ChessGame {
  // ── Step 1: state ──────────────────────────────────────────────────────────
  private board: (Piece | null)[] = new Array(64).fill(null);
  private side: Color = 'w';
  private castling: CastlingRights = { wK: false, wQ: false, bK: false, bQ: false };
  private epSquare: Square | null = null;
  private halfmoveClock = 0;
  private fullmoveNumber = 1;
  private undoStack: UndoRecord[] = [];
  /** One key per position reached, starting with the initial one (for repetition). */
  private positionKeys: string[] = [];

  // ── Step 2: FEN ────────────────────────────────────────────────────────────
  constructor(fen: string = START_FEN) {
    const [placement, side = 'w', castling = '-', ep = '-', half = '0', full = '1'] = fen.trim().split(/\s+/);

    const rows = placement.split('/');
    if (rows.length !== 8) throw new Error(`Bad FEN board: ${placement}`);
    rows.forEach((row, i) => {
      const rank = 7 - i;
      let file = 0;
      for (const ch of row) {
        if (/[1-8]/.test(ch)) {
          file += Number(ch);
        } else {
          const type = ch.toLowerCase() as PieceType;
          if (!'pnbrqk'.includes(type)) throw new Error(`Bad FEN piece: ${ch}`);
          this.board[rank * 8 + file] = { type, color: ch === type ? 'b' : 'w' };
          file++;
        }
      }
      if (file !== 8) throw new Error(`Bad FEN rank: ${row}`);
    });

    this.side = side === 'b' ? 'b' : 'w';
    this.castling = {
      wK: castling.includes('K'),
      wQ: castling.includes('Q'),
      bK: castling.includes('k'),
      bQ: castling.includes('q'),
    };
    this.epSquare = ep === '-' ? null : (Number(ep[1]) - 1) * 8 + FILES.indexOf(ep[0]);
    this.halfmoveClock = Number(half) || 0;
    this.fullmoveNumber = Number(full) || 1;
    this.positionKeys.push(this.positionKey());
  }

  pieceAt(square: Square): Piece | null {
    const p = this.board[square];
    return p ? { ...p } : null;
  }

  turn(): Color {
    return this.side;
  }

  /** Board + side + castling + en passant: what makes two positions "the same". */
  private positionKey(): string {
    let s = '';
    for (const p of this.board) s += p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '.';
    const c = this.castling;
    return `${s} ${this.side} ${c.wK ? 'K' : ''}${c.wQ ? 'Q' : ''}${c.bK ? 'k' : ''}${c.bQ ? 'q' : ''} ${this.epSquare ?? '-'}`;
  }

  // ── Step 3: pseudo-legal move generation ───────────────────────────────────
  private pseudoLegalMoves(): Move[] {
    const moves: Move[] = [];
    const us = this.side;

    for (let from = 0; from < 64; from++) {
      const piece = this.board[from];
      if (!piece || piece.color !== us) continue;

      switch (piece.type) {
        case 'p':
          this.pawnMoves(from, moves);
          break;
        case 'n':
          this.stepMoves(from, 'n', KNIGHT_DELTAS, moves);
          break;
        case 'k':
          this.stepMoves(from, 'k', KING_DELTAS, moves);
          this.castleMoves(from, moves);
          break;
        case 'b':
          this.slideMoves(from, 'b', BISHOP_DIRS, moves);
          break;
        case 'r':
          this.slideMoves(from, 'r', ROOK_DIRS, moves);
          break;
        case 'q':
          this.slideMoves(from, 'q', [...ROOK_DIRS, ...BISHOP_DIRS], moves);
          break;
      }
    }
    return moves;
  }

  private pawnMoves(from: Square, moves: Move[]): void {
    const us = this.side;
    const dir = us === 'w' ? 1 : -1;
    const startRank = us === 'w' ? 1 : 6;
    const lastRank = us === 'w' ? 7 : 0;

    const push = (to: Square, captured?: PieceType) => {
      if (rankOf(to) === lastRank) {
        for (const promotion of PROMOTIONS) moves.push({ from, to, piece: 'p', captured, promotion, flag: 'normal' });
      } else {
        moves.push({ from, to, piece: 'p', captured, flag: 'normal' });
      }
    };

    // Pushes.
    const one = offset(from, 0, dir);
    if (one !== -1 && !this.board[one]) {
      push(one);
      const two = offset(from, 0, 2 * dir);
      if (rankOf(from) === startRank && two !== -1 && !this.board[two]) {
        moves.push({ from, to: two, piece: 'p', flag: 'double-push' });
      }
    }

    // Captures, including en passant.
    for (const df of [-1, 1]) {
      const to = offset(from, df, dir);
      if (to === -1) continue;
      const target = this.board[to];
      if (target && target.color !== us) {
        push(to, target.type);
      } else if (to === this.epSquare) {
        moves.push({ from, to, piece: 'p', captured: 'p', flag: 'en-passant' });
      }
    }
  }

  private stepMoves(from: Square, piece: PieceType, deltas: [number, number][], moves: Move[]): void {
    for (const [df, dr] of deltas) {
      const to = offset(from, df, dr);
      if (to === -1) continue;
      const target = this.board[to];
      if (!target) moves.push({ from, to, piece, flag: 'normal' });
      else if (target.color !== this.side) moves.push({ from, to, piece, captured: target.type, flag: 'normal' });
    }
  }

  private slideMoves(from: Square, piece: PieceType, dirs: [number, number][], moves: Move[]): void {
    for (const [df, dr] of dirs) {
      let to = offset(from, df, dr);
      while (to !== -1) {
        const target = this.board[to];
        if (!target) {
          moves.push({ from, to, piece, flag: 'normal' });
        } else {
          if (target.color !== this.side) moves.push({ from, to, piece, captured: target.type, flag: 'normal' });
          break;
        }
        to = offset(to, df, dr);
      }
    }
  }

  /** Castling with rights held and an empty path. Attack checks happen in legalMoves(). */
  private castleMoves(from: Square, moves: Move[]): void {
    const us = this.side;
    const home = us === 'w' ? 4 : 60; // e1 / e8
    if (from !== home) return;
    const rook = (sq: Square) => {
      const p = this.board[sq];
      return p !== null && p.type === 'r' && p.color === us;
    };
    const empty = (...sqs: Square[]) => sqs.every((s) => !this.board[s]);

    const kingSide = us === 'w' ? this.castling.wK : this.castling.bK;
    const queenSide = us === 'w' ? this.castling.wQ : this.castling.bQ;

    if (kingSide && rook(home + 3) && empty(home + 1, home + 2)) {
      moves.push({ from, to: home + 2, piece: 'k', flag: 'castle' });
    }
    if (queenSide && rook(home - 4) && empty(home - 1, home - 2, home - 3)) {
      moves.push({ from, to: home - 2, piece: 'k', flag: 'castle' });
    }
  }

  // ── Step 4: play a move ────────────────────────────────────────────────────
  makeMove(move: Move): void {
    const us = this.side;
    this.undoStack.push({
      move,
      castling: { ...this.castling },
      epSquare: this.epSquare,
      halfmoveClock: this.halfmoveClock,
      fullmoveNumber: this.fullmoveNumber,
    });

    const { from, to } = move;
    const moving = this.board[from]!;
    this.board[from] = null;
    this.board[to] = move.promotion ? { type: move.promotion, color: us } : moving;

    if (move.flag === 'en-passant') {
      // The captured pawn sits beside the moving pawn, on the `from` rank.
      this.board[rankOf(from) * 8 + fileOf(to)] = null;
    } else if (move.flag === 'castle') {
      const [rookFrom, rookTo] = to > from ? [from + 3, from + 1] : [from - 4, from - 1];
      this.board[rookTo] = this.board[rookFrom];
      this.board[rookFrom] = null;
    }

    // Castling rights: king moves, or a rook leaves / is captured on its corner.
    if (move.piece === 'k') {
      if (us === 'w') this.castling.wK = this.castling.wQ = false;
      else this.castling.bK = this.castling.bQ = false;
    }
    for (const sq of [from, to]) {
      if (sq === H1) this.castling.wK = false;
      if (sq === A1) this.castling.wQ = false;
      if (sq === H8) this.castling.bK = false;
      if (sq === A8) this.castling.bQ = false;
    }

    this.epSquare = move.flag === 'double-push' ? (from + to) / 2 : null;
    this.halfmoveClock = move.piece === 'p' || move.captured ? 0 : this.halfmoveClock + 1;
    if (us === 'b') this.fullmoveNumber++;
    this.side = other(us);
    this.positionKeys.push(this.positionKey());
  }

  history(): Move[] {
    return this.undoStack.map((u) => u.move);
  }

  // ── Step 5: take it back ───────────────────────────────────────────────────
  undo(): void {
    const record = this.undoStack.pop();
    if (!record) return;
    const { move } = record;
    const us = other(this.side); // the side that made the move
    const them = this.side;
    const { from, to } = move;

    this.board[from] = { type: move.piece, color: us };
    this.board[to] = null;

    if (move.flag === 'en-passant') {
      this.board[rankOf(from) * 8 + fileOf(to)] = { type: 'p', color: them };
    } else if (move.captured) {
      this.board[to] = { type: move.captured, color: them };
    }

    if (move.flag === 'castle') {
      const [rookFrom, rookTo] = to > from ? [from + 3, from + 1] : [from - 4, from - 1];
      this.board[rookFrom] = this.board[rookTo];
      this.board[rookTo] = null;
    }

    this.side = us;
    this.castling = record.castling;
    this.epSquare = record.epSquare;
    this.halfmoveClock = record.halfmoveClock;
    this.fullmoveNumber = record.fullmoveNumber;
    this.positionKeys.pop();
  }

  // ── Step 6: attack detection ───────────────────────────────────────────────
  private isSquareAttacked(square: Square, by: Color): boolean {
    const is = (sq: Square, ...types: PieceType[]) => {
      if (sq === -1) return false;
      const p = this.board[sq];
      return p !== null && p.color === by && types.includes(p.type);
    };

    // Pawns: a white pawn attacks upward, so it sits one rank BELOW the target.
    const pawnDr = by === 'w' ? -1 : 1;
    if (is(offset(square, -1, pawnDr), 'p') || is(offset(square, 1, pawnDr), 'p')) return true;

    for (const [df, dr] of KNIGHT_DELTAS) if (is(offset(square, df, dr), 'n')) return true;
    for (const [df, dr] of KING_DELTAS) if (is(offset(square, df, dr), 'k')) return true;

    const slider = (dirs: [number, number][], types: PieceType[]) => {
      for (const [df, dr] of dirs) {
        let sq = offset(square, df, dr);
        while (sq !== -1) {
          if (this.board[sq]) {
            if (is(sq, ...types)) return true;
            break;
          }
          sq = offset(sq, df, dr);
        }
      }
      return false;
    };
    return slider(ROOK_DIRS, ['r', 'q']) || slider(BISHOP_DIRS, ['b', 'q']);
  }

  private inCheck(color: Color): boolean {
    const king = this.board.findIndex((p) => p !== null && p.type === 'k' && p.color === color);
    return king !== -1 && this.isSquareAttacked(king, other(color));
  }

  // ── Step 7: legal moves ────────────────────────────────────────────────────
  legalMoves(): Move[] {
    const us = this.side;
    const them = other(us);
    const legal: Move[] = [];

    for (const move of this.pseudoLegalMoves()) {
      if (move.flag === 'castle') {
        // Can't castle out of or through check (landing square is checked below).
        const passOver = (move.from + move.to) / 2;
        if (this.isSquareAttacked(move.from, them) || this.isSquareAttacked(passOver, them)) continue;
      }
      this.makeMove(move);
      if (!this.inCheck(us)) legal.push(move);
      this.undo();
    }
    return legal;
  }

  // ── Step 8: game over? ─────────────────────────────────────────────────────
  status(): GameStatus {
    const inCheck = this.inCheck(this.side);
    if (this.legalMoves().length === 0) {
      return inCheck ? { kind: 'checkmate', winner: other(this.side) } : { kind: 'stalemate' };
    }
    if (this.halfmoveClock >= 100) return { kind: 'draw', reason: 'fifty-move' };
    if (this.insufficientMaterial()) return { kind: 'draw', reason: 'insufficient-material' };

    const key = this.positionKeys[this.positionKeys.length - 1];
    if (this.positionKeys.filter((k) => k === key).length >= 3) {
      return { kind: 'draw', reason: 'threefold-repetition' };
    }
    return { kind: 'playing', inCheck };
  }

  /** K v K, K+minor v K, or K+B v K+B with bishops on the same square color. */
  private insufficientMaterial(): boolean {
    const others: { piece: Piece; sq: Square }[] = [];
    this.board.forEach((p, sq) => {
      if (p && p.type !== 'k') others.push({ piece: p, sq });
    });

    if (others.length === 0) return true;
    if (others.length === 1) return others[0].piece.type === 'n' || others[0].piece.type === 'b';
    if (others.length === 2) {
      const [a, b] = others;
      const squareColor = (sq: Square) => (fileOf(sq) + rankOf(sq)) % 2;
      return (
        a.piece.type === 'b' &&
        b.piece.type === 'b' &&
        a.piece.color !== b.piece.color &&
        squareColor(a.sq) === squareColor(b.sq)
      );
    }
    return false;
  }
}
