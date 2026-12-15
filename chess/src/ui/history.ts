// Your finished games, kept in this browser for the Review tab (the newest first,
// at most MAX). A game is saved once, when it ends: local, bot or online.

import { Game } from '../game';
import { findMove } from '../net/uci';
import type { Color, Move } from '../types';

export interface SavedGame {
  /** The online game's id, or a key made from the moves. */
  id: string;
  /** When it ended (ms). */
  at: number;
  kind: 'local' | 'bot' | 'online';
  fen: string;
  /** The moves, as UCI ("e2e4"). */
  moves: string[];
  names: Record<Color, string>;
  /** "Checkmate: You win!" and the like. */
  result: string;
  /** Seen from Black's side. */
  flipped: boolean;
}

const KEY = 'chess:games';
const MAX = 50;

export function savedGames(): SavedGame[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((g) => g && typeof g.fen === 'string' && Array.isArray(g.moves)) : [];
  } catch {
    return [];
  }
}

/** Keep a finished game (a game already kept is left as it is). */
export function saveGame(game: SavedGame): void {
  const list = savedGames();
  if (list.some((g) => g.id === game.id)) return;
  list.unshift(game);
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* storage full or off: the game just isn't kept */
  }
}

/** A saved game's moves, played out from its position (null if they don't fit any more). */
export function movesOf(game: SavedGame): Move[] | null {
  try {
    const g = new Game(game.fen);
    const out: Move[] = [];
    for (const uci of game.moves) {
      const m = findMove(g, uci);
      if (!m) return null;
      g.makeMove(m);
      out.push(m);
    }
    return out;
  } catch {
    return null;
  }
}
