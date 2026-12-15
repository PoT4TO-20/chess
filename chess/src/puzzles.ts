// Chess puzzles: from the Lichess puzzle database (CC0), picked by
// scripts/make_puzzles.py into public/puzzles (one file per 100 rating points,
// fetched when needed). As on Lichess, a puzzle's FEN is the position before
// the opponent's move; its first move is that move, then the solution follows.
//
// Per player, in this browser (and on the account, through the site):
//   chess-puzzle-rating   your puzzle rating (Elo against the puzzles' ratings)
//   chess-puzzles-played  how many rated puzzles you've played (a new rating moves faster)
//   chess-puzzles-done    the ids you've completed: solved, without Show solution
//   chess-puzzles-seen    the ids you've been given (failed ones come back later)

import { Game } from './game';
import { findMove } from './net/uci';
import type { Color, PieceType } from './types';

export type PuzzleRow = [id: string, fen: string, moves: string, rating: number, themes: string];

export interface Puzzle {
  id: string;
  fen: string;
  /** UCI: the opponent's move first, then the solution (yours, theirs, …, yours). */
  moves: string[];
  rating: number;
  themes: string[];
}

export interface PuzzleIndex {
  total: number;
  bands: Record<string, number>;
}

/** The themes to filter by (Play › Puzzles). */
export const THEMES: { id: string; label: string; test: (p: Puzzle) => boolean }[] = [
  { id: 'any', label: 'Any', test: () => true },
  { id: 'mate', label: 'Mate', test: (p) => p.themes.includes('mate') },
  { id: 'fork', label: 'Fork', test: (p) => p.themes.includes('fork') },
  { id: 'pin', label: 'Pin & skewer', test: (p) => p.themes.includes('pin') || p.themes.includes('skewer') },
  { id: 'sacrifice', label: 'Sacrifice', test: (p) => p.themes.includes('sacrifice') },
  { id: 'endgame', label: 'Endgame', test: (p) => p.themes.includes('endgame') },
  { id: 'defence', label: 'Defence', test: (p) => p.themes.includes('defensiveMove') || p.themes.includes('quietMove') },
  { id: 'short', label: 'Short', test: (p) => p.moves.length <= 4 },
  { id: 'long', label: 'Long', test: (p) => p.moves.length > 4 },
];

/** Theme names as Lichess writes them → words for people. */
export function themeName(t: string): string {
  const special: Record<string, string> = {
    mateIn1: 'mate in 1', mateIn2: 'mate in 2', mateIn3: 'mate in 3', mateIn4: 'mate in 4', mateIn5: 'mate in 5',
    oneMove: 'one move', veryLong: 'very long', xRayAttack: 'x-ray', enPassant: 'en passant',
  };
  return special[t] ?? t.replace(/([A-Z])/g, ' $1').toLowerCase();
}

const VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function material(g: Game, color: Color): number {
  let sum = 0;
  for (let sq = 0; sq < 64; sq++) {
    const piece = g.pieceAt(sq);
    if (piece?.color === color) sum += VALUE[piece.type];
  }
  return sum;
}

const goals = new Map<string, string>();
/**
 * What the puzzle asks for, worked out by playing the solution: "Mate in 2",
 * "Win material" (you end at least 2 pawns' worth up on where you started),
 * "Save the game" (Lichess: the best you can do is hold), else "Get a winning position".
 */
export function puzzleGoal(p: Puzzle): string {
  const known = goals.get(p.id);
  if (known) return known;
  let goal = 'Get a winning position';
  const yourMoves = Math.floor(p.moves.length / 2);
  const mateIn = p.themes.find((t) => /^mateIn\d$/.test(t));
  if (mateIn) goal = `Mate in ${mateIn.slice(6)}`;
  else if (p.themes.includes('equality')) goal = 'Save the game';
  else {
    try {
      const g = new Game(p.fen);
      g.makeMove(findMove(g, p.moves[0])!);
      const you = g.turn();
      const them: Color = you === 'w' ? 'b' : 'w';
      const before = material(g, you) - material(g, them);
      for (const uci of p.moves.slice(1)) g.makeMove(findMove(g, uci)!);
      const status = g.status();
      if (status.kind === 'checkmate') goal = `Mate in ${yourMoves}`;
      else if (material(g, you) - material(g, them) - before >= 2) goal = 'Win material';
    } catch {
      /* a puzzle the engine can't replay (the tests make sure there are none) */
    }
  }
  goals.set(p.id, goal);
  return goal;
}

const FIRST_BAND = 5;
const LAST_BAND = 28;
export const START_RATING = 1000;

const fromRow = ([id, fen, moves, rating, themes]: PuzzleRow): Puzzle => ({
  id,
  fen,
  moves: moves.split(' '),
  rating,
  themes: themes ? themes.split(' ') : [],
});

// ── Files ──
let index: Promise<PuzzleIndex> | null = null;
const bands = new Map<number, Promise<Puzzle[]>>();

export function loadIndex(): Promise<PuzzleIndex> {
  index ??= fetch('puzzles/index.json').then((r) => {
    if (!r.ok) throw new Error(`puzzles/index.json: ${r.status}`);
    return r.json() as Promise<PuzzleIndex>;
  });
  index.catch(() => (index = null)); // try again next time
  return index;
}

/** A band file's puzzles (100 rating points), in file order; fetched once. */
export function loadBand(band: number): Promise<Puzzle[]> {
  let p = bands.get(band);
  if (!p) {
    p = fetch(`puzzles/b${String(band).padStart(2, '0')}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`puzzles band ${band}: ${r.status}`);
        return r.json() as Promise<PuzzleRow[]>;
      })
      .then((rows) => rows.map(fromRow));
    p.catch(() => bands.delete(band));
    bands.set(band, p);
  }
  return p;
}

// ── What this player has done ──
function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function set(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* fine: private mode */
  }
}
const idSet = (key: string) => new Set((get(key) ?? '').split(',').filter(Boolean));

export const done = idSet('chess-puzzles-done');
export const seen = idSet('chess-puzzles-seen');
export const saveDone = () => set('chess-puzzles-done', [...done].join(','));
export const saveSeen = () => set('chess-puzzles-seen', [...seen].join(','));

/**
 * The path (Puzzles screen, like a board game's track): every puzzle you've been
 * given, in order, one by one: [id, 1 solved / 0 missed, its rating]. Kept in this
 * browser ("chess-puzzle-path"); the completed ids sync to the account as before.
 */
export type PathStep = [id: string, solved: 0 | 1, rating: number];
export const path: PathStep[] = (() => {
  try {
    const d = JSON.parse(get('chess-puzzle-path') ?? '[]');
    return Array.isArray(d) ? d.filter((x) => Array.isArray(x) && typeof x[0] === 'string') : [];
  } catch {
    return [];
  }
})();
export const savePath = () => set('chess-puzzle-path', JSON.stringify(path));

/** A puzzle by id (its rating says which file it's in). */
export async function puzzleById(id: string, rating: number): Promise<Puzzle | null> {
  const band = Math.min(LAST_BAND, Math.max(FIRST_BAND, Math.floor(rating / 100)));
  return (await loadBand(band)).find((p) => p.id === id) ?? null;
}

export const stats = {
  rating: Number(get('chess-puzzle-rating')) || START_RATING,
  played: Number(get('chess-puzzles-played')) || 0,
};
export function saveStats(): void {
  set('chess-puzzle-rating', String(stats.rating));
  set('chess-puzzles-played', String(stats.played));
}

/** The rating after a rated puzzle: won 1 (solved) or 0 (failed). */
export function ratingAfter(rating: number, puzzle: number, won: 0 | 1, played: number): number {
  const k = played < 20 ? 40 : 20;
  const expected = 1 / (1 + 10 ** ((puzzle - rating) / 400));
  return Math.round(Math.min(3200, Math.max(400, rating + k * (won - expected))));
}

/** XP for completing a puzzle (harder pays more): 1500 → 25. */
export const puzzleXp = (rating: number) => 10 + Math.floor(rating / 100);

/**
 * A random puzzle with the theme, from all of them: one you haven't seen; then
 * one you failed and haven't completed; with `replay`, also completed ones.
 * null: nothing left (with this theme). Your rating doesn't decide what you get;
 * it goes up or down by how hard the puzzle was.
 */
export async function pickPuzzle(theme: string, replay = false): Promise<Puzzle | null> {
  const test = (THEMES.find((t) => t.id === theme) ?? THEMES[0]).test;
  const sizes = (await loadIndex()).bands;
  // the bands in a random order, bigger ones more likely first, so every puzzle is about as likely
  const order = Object.keys(sizes)
    .map(Number)
    .filter((b) => b >= FIRST_BAND && b <= LAST_BAND)
    .map((b) => ({ b, key: Math.random() ** (1 / Math.max(1, sizes[b])) }))
    .sort((x, y) => y.key - x.key)
    .map((x) => x.b);
  const passes: ((p: Puzzle) => boolean)[] = [
    (p) => !seen.has(p.id) && !done.has(p.id),
    (p) => !done.has(p.id),
    ...(replay ? [() => true] : []),
  ];
  for (const pass of passes) {
    for (const band of order) {
      const list = (await loadBand(band)).filter((p) => test(p) && pass(p));
      if (list.length) return list[Math.floor(Math.random() * list.length)];
    }
  }
  return null;
}
