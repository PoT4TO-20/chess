// The bots: edit this list to rename them or change their strength. Each game
// picks an Elo inside the bot's range. From 1320 up Stockfish limits itself
// (UCI_Elo); below that, the bot searches shallowly and sometimes plays one of
// the engine's weaker candidate moves, more often the lower its Elo, so it
// makes human-looking mistakes rather than random moves.

import type { SearchOptions } from './engine';

export interface Bot {
  id: string;
  name: string;
  /** Emoji shown as its picture. */
  avatar: string;
  elo: [number, number];
  about: string;
  /** XP for beating it (on top of the XP for a finished game). */
  winXp: number;
}

// Placeholders: names and Elo ranges still to come.
export const BOTS: Bot[] = [
  { id: 'bot1', name: 'Pebble', avatar: '🐣', elo: [400, 600], about: 'Just learned how the pieces move', winXp: 40 },
  { id: 'bot2', name: 'Sprocket', avatar: '🤖', elo: [800, 1000], about: 'Knows the rules, misses a lot', winXp: 70 },
  { id: 'bot3', name: 'Rook-ie', avatar: '🦊', elo: [1200, 1400], about: 'A solid club beginner', winXp: 100 },
  { id: 'bot4', name: 'Gambit', avatar: '🦉', elo: [1600, 1800], about: 'Sees tactics, punishes loose pieces', winXp: 140 },
  { id: 'bot5', name: 'Bishop Prime', avatar: '🐉', elo: [2000, 2200], about: 'Expert: plans, traps and endgames', winXp: 190 },
  { id: 'bot6', name: 'Deep Spud', avatar: '👾', elo: [2500, 2800], about: 'Master strength. Good luck', winXp: 250 },
];

export const BOT_BY_ID: Record<string, Bot> = Object.fromEntries(BOTS.map((b) => [b.id, b]));

/** This game's Elo for a bot: anywhere in its range. */
export const pickElo = (bot: Bot) => Math.round(bot.elo[0] + Math.random() * (bot.elo[1] - bot.elo[0]));

/** Below this Stockfish can't limit itself: the bot weakens its own choices. */
const FLOOR = 1320;

/** 0 at 1320 Elo and up, 1 at 400 and below. */
const weakness = (elo: number) => Math.min(1, Math.max(0, (FLOOR - elo) / (FLOOR - 400)));

/** How the engine should search for a bot of this Elo. */
export function searchFor(elo: number): SearchOptions {
  if (elo >= FLOOR) {
    return { elo, skill: 20, multiPv: 1, depth: 30, movetime: elo >= 2000 ? 900 : 500 };
  }
  const w = weakness(elo);
  return { elo: null, skill: Math.round(3 * (1 - w)), multiPv: 5, depth: Math.max(1, Math.round(8 - 6 * w)), movetime: 250 };
}

/**
 * The move to play from the engine's candidates (best first). A strong bot
 * plays the best; a weak one sometimes takes a worse candidate, or (weakest)
 * any legal move. A mate in one is never missed by any bot above 600.
 */
export function chooseMove(elo: number, lines: { uci: string; score: number }[], legal: string[]): string {
  const best = lines[0].uci;
  if (elo >= FLOOR || lines.length === 0) return best;
  const w = weakness(elo);
  if (lines[0].score >= 99999 && elo > 600) return best; // mate in one
  const roll = Math.random();
  if (roll < 0.1 * w && legal.length > 1) return legal[Math.floor(Math.random() * legal.length)]; // a real blunder
  if (roll < 0.1 * w + 0.15 + 0.4 * w && lines.length > 1) {
    // one of the other candidates, the nearer to best the likelier
    const rest = lines.slice(1);
    const weights = rest.map((_, i) => 1 / (i + 1));
    let pick = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < rest.length; i++) {
      pick -= weights[i];
      if (pick <= 0) return rest[i].uci;
    }
  }
  return best;
}

/** A natural wait before the bot's move shows (ms): never instant, a bit longer in sharp positions. */
export function thinkDelay(legalCount: number, inCheck: boolean): number {
  const base = 350 + Math.random() * 600;
  return Math.round(base + Math.min(500, legalCount * 8) + (inCheck ? 250 : 0));
}
