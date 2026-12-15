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

const FIRST_BAND = 5;
const LAST_BAND = 28;
export const START_RATING = 1000;

const bandOf = (rating: number) => Math.min(LAST_BAND, Math.max(FIRST_BAND, Math.floor(rating / 100)));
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

function loadBand(band: number): Promise<Puzzle[]> {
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
 * The next puzzle near `rating` with the theme: one you haven't seen; then one
 * you failed and haven't completed; with `replay`, also completed ones. Nearest
 * bands first. null: nothing left (with this theme).
 */
export async function pickPuzzle(rating: number, theme: string, replay = false): Promise<Puzzle | null> {
  const test = (THEMES.find((t) => t.id === theme) ?? THEMES[0]).test;
  const home = bandOf(rating);
  const order: number[] = [home];
  for (let d = 1; order.length < LAST_BAND - FIRST_BAND + 1; d++) {
    if (home + d <= LAST_BAND) order.push(home + d);
    if (home - d >= FIRST_BAND) order.push(home - d);
  }
  const passes: ((p: Puzzle) => boolean)[] = [
    (p) => !seen.has(p.id) && !done.has(p.id),
    (p) => !done.has(p.id),
    ...(replay ? [() => true] : []),
  ];
  for (const pass of passes) {
    for (const band of order) {
      const list = (await loadBand(band)).filter((p) => test(p) && pass(p));
      if (list.length) {
        // the nearest few to the rating, one of them at random
        list.sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating));
        return list[Math.floor(Math.random() * Math.min(8, list.length))];
      }
    }
  }
  return null;
}
