import { moveToUci } from '../src/net/uci';
import type { ChessGame } from '../src/types';

const FILES = 'abcdefgh';

/** 0..63 → "e4" */
export function sqName(sq: number): string {
  return FILES[sq % 8] + String(Math.floor(sq / 8) + 1);
}

/** "e4" → 0..63 */
export function sq(name: string): number {
  return (Number(name[1]) - 1) * 8 + FILES.indexOf(name[0]);
}

/** Move → "e2e4" / "a7a8q" (UCI style, handy for debugging) */
export const uci = moveToUci;

/** Find and play a legal move given in UCI form, e.g. play(game, 'e2e4'). */
export function play(game: ChessGame, ...moves: string[]): void {
  for (const text of moves) {
    const move = game.legalMoves().find((m) => uci(m) === text);
    if (!move) {
      const all = game.legalMoves().map(uci).sort().join(' ');
      throw new Error(`"${text}" is not legal here. Legal moves: ${all}`);
    }
    game.makeMove(move);
  }
}

/**
 * perft = "performance test": count every possible line of play `depth` plies deep.
 * The numbers for well-known positions are published, so if yours match,
 * your move generator, makeMove and undo are almost certainly correct.
 */
export function perft(game: ChessGame, depth: number): number {
  if (depth === 0) return 1;
  const moves = game.legalMoves();
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (const m of moves) {
    game.makeMove(m);
    nodes += perft(game, depth - 1);
    game.undo();
  }
  return nodes;
}

/** perft split by first move: compare against a known-good engine to find the bug. */
export function divide(game: ChessGame, depth: number): string {
  const lines: string[] = [];
  for (const m of game.legalMoves()) {
    game.makeMove(m);
    lines.push(`${uci(m)}: ${perft(game, depth - 1)}`);
    game.undo();
  }
  return lines.sort().join('\n');
}

/** A string snapshot of everything the UI can see. Used to check undo() restores state. */
export function snapshot(game: ChessGame): string {
  let s = '';
  for (let i = 0; i < 64; i++) {
    const p = game.pieceAt(i);
    s += p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '.';
  }
  return s + ' ' + game.turn() + ' ' + game.legalMoves().map(uci).sort().join(',');
}
