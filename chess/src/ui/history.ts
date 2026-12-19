// Your finished games, kept in this browser for the Review tab (the newest first,
// at most MAX). A game is saved once, when it ends: local, bot or online. Games pasted
// into the Review tab are kept here too.

import { Game } from '../game';
import { findMove } from '../net/uci';
import type { Score } from '../pgn';
import type { Color, Move } from '../types';

export interface SavedGame {
  /** The online game's id, or a key made from the moves. */
  id: string;
  /** When it ended (ms). */
  at: number;
  kind: 'local' | 'bot' | 'online' | 'pasted';
  fen: string;
  /** The moves, as UCI ("e2e4"). */
  moves: string[];
  names: Record<Color, string>;
  /** "Checkmate: You win!" and the like. */
  result: string;
  /** Who won, for copying it as text (older games don't have it). */
  score?: Score;
  /** Seen from Black's side. */
  flipped: boolean;
  /** The side you played, in bot and online games (older games don't have it). */
  you?: Color;
}

/** The side you had in a kept game: null for pass and play, pasted games, and when it isn't known. */
export function sideOf(game: SavedGame): Color | null {
  if (game.kind !== 'bot' && game.kind !== 'online') return null;
  if (game.you) return game.you;
  // bot games kept before the side was: you're the one called "You"
  if (game.kind === 'bot' && (game.names.w === 'You') !== (game.names.b === 'You')) return game.names.w === 'You' ? 'w' : 'b';
  return null;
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

/** Keep a finished game (a game already kept is left as it is; one pasted again takes its new side and place). */
export function saveGame(game: SavedGame): void {
  let list = savedGames();
  const kept = list.find((g) => g.id === game.id);
  if (kept && (kept.kind !== 'pasted' || game.kind !== 'pasted')) return;
  list = list.filter((g) => g !== kept);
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
