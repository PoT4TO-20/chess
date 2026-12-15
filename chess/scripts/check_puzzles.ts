/// <reference types="node" />
// Replays puzzles with the game's own engine: every move must be legal, and a
// mate puzzle must end in checkmate. Prints the ids that fail (one per line).
//
//   npx tsx scripts/check_puzzles.ts public/puzzles/b05.json …   (or: < rows.json)
//
// A row is [id, fen, "uci uci …", rating, "themes"] (scripts/make_puzzles.py).

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Game } from '../src/game';
import { findMove } from '../src/net/uci';

export type PuzzleRow = [string, string, string, number, string];

/** Why a puzzle doesn't replay, or null if it's fine. */
export function puzzleProblem([id, fen, moves, , themes]: PuzzleRow): string | null {
  let game: Game;
  try {
    game = new Game(fen);
  } catch (err) {
    return `${id}: bad FEN (${(err as Error).message})`;
  }
  const list = moves.split(' ');
  if (list.length < 2 || list.length % 2 !== 0) return `${id}: odd number of moves`;
  for (const uci of list) {
    const move = findMove(game, uci);
    if (!move) return `${id}: illegal ${uci}`;
    game.makeMove(move);
  }
  if (/\bmate\b/.test(themes) && game.status().kind !== 'checkmate') return `${id}: no mate at the end`;
  return null;
}

const direct = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const files = direct ? process.argv.slice(2) : [];
if (files.length) {
  const rows: PuzzleRow[] = files.flatMap((f: string) => JSON.parse(readFileSync(f, 'utf8')) as PuzzleRow[]);
  for (const row of rows) {
    const problem = puzzleProblem(row);
    if (problem) console.log(problem);
  }
}
