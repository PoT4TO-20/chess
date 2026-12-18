// ─────────────────────────────────────────────────────────────────────────────
//  Ranks: tiers and divisions on top of each player's MMR (their Glicko-2
//  rating), Rocket League style. Keep in sync with demo-site/src/leagues.js.
//
//  A league is one rated mode on one kind of device: 'blitz', 'blitz-mobile',
//  'tetris-battle', 'tetris-battle-mobile', … Phone players only play phone
//  players, and each league has its own MMR, rank and leaderboard.
//
//  - The first PLACEMENTS matches of a season are placements: the rank is
//    hidden ("Unranked") and MMR moves fast. After the last one it's revealed.
//  - Divisions are STEP (150) MMR wide, three to a tier (the top tier has none).
//  - Going up happens as soon as MMR crosses a line; going down only once MMR
//    is DEMOTE_BUFFER below the line of the division you're in.
//  - Once placed, a win gives at least WIN_FLOOR and a loss costs at most LOSS_CAP.
// ─────────────────────────────────────────────────────────────────────────────

import type { Rank } from '../src/net/protocol';
import { PLACEMENTS, TIERS, rankName } from '../src/net/ranks';

export { PLACEMENTS, TIERS, rankName, type Rank };
export const SEASON = 1;
export const DEMOTE_BUFFER = 20;
export const WIN_FLOOR = 8;
export const LOSS_CAP = 25;

/** The MMR where step 0 (Peel I) starts, and how wide each division is. */
const BASE = 300;
export const STEP = 150;
/** Steps: 3 per tier below the top, then the top tier (no divisions). */
const TOP_STEP = (TIERS.length - 1) * 3;

const stepOf = (rank: Rank) => (rank.tier >= TIERS.length - 1 ? TOP_STEP : rank.tier * 3 + rank.division - 1);
const rankOfStep = (step: number): Rank =>
  step >= TOP_STEP ? { tier: TIERS.length - 1, division: 0 } : { tier: Math.floor(step / 3), division: (step % 3) + 1 };
/** The MMR where a step starts. */
export const lineOf = (step: number) => BASE + step * STEP;

/** The rank for an MMR, with no history. */
function plainStep(mmr: number): number {
  return Math.max(0, Math.min(TOP_STEP, Math.floor((mmr - BASE) / STEP)));
}

/**
 * The rank to show for `mmr`, given the rank shown before (null = none yet).
 * Up straight away; down one division at a time, each only once MMR is
 * DEMOTE_BUFFER below that division's line.
 */
export function rankFor(mmr: number, before: Rank | null = null): Rank {
  const plain = plainStep(mmr);
  if (!before) return rankOfStep(plain);
  let step = stepOf(before);
  if (plain >= step) return rankOfStep(plain);
  while (step > plain && mmr < lineOf(step) - DEMOTE_BUFFER) step--;
  return rankOfStep(step);
}

export const compareRanks = (a: Rank, b: Rank) => stepOf(a) - stepOf(b);

/** 'blitz' + phone → 'blitz-mobile'. */
export const leagueId = (mode: string, mobile: boolean) => (mobile ? `${mode}-mobile` : mode);
/** 'blitz-mobile' → 'blitz'. */
export const modeOf = (league: string) => league.replace(/-mobile$/, '');

/** Database keys for a league this season (shared with demo-site/server/chess.js). */
export const seasonPlayerKey = (league: string, uid: string) => `rank:s${SEASON}:${league}:player:${uid}`;
export const seasonLbKey = (league: string) => `rank:s${SEASON}:${league}:lb`;
