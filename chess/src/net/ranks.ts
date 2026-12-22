// Ranks as players see them: tier names and the words around them.
// The rules (MMR lines, placements, demotion buffer) are in server/leagues.ts;
// the website has the same names in demo-site/src/leagues.js.

import type { Rank } from './protocol';

export const TIERS = ['Peel', 'Chip', 'Wedge', 'Hash Brown', 'Baked', 'Mashed', 'Golden', 'Legendary Potato'] as const;
export const PLACEMENTS = 5;

/** { tier: 2, division: 2 } → "Wedge II"; the top tier has no division. */
export const rankName = (rank: Rank) =>
  rank.division ? `${TIERS[rank.tier]} ${['I', 'II', 'III'][rank.division - 1]}` : TIERS[rank.tier];

/** A player's rank as shown next to their name: "Wedge II", or "Unranked 2/5" during placements. */
export function rankText(r: { rank?: Rank | null; provisional?: boolean; placed?: number }): string {
  if (r.rank && !r.provisional) return rankName(r.rank);
  return `Unranked ${Math.min(r.placed ?? 0, PLACEMENTS)}/${PLACEMENTS}`;
}

/**
 * What one game did to your rank: "Placement 3/5", "Placed: Wedge II",
 * "Division up! Wedge III", "Promoted to Hash Brown I", "Down to Wedge I", or
 * just the rank when it didn't move.
 */
export function rankChangeText(ch: { placement?: number | null; rankBefore?: Rank | null; rankAfter?: Rank | null }): string {
  const after = ch.rankAfter;
  if (ch.placement) return ch.placement >= PLACEMENTS && after ? `Placed: ${rankName(after)}` : `Placement ${ch.placement}/${PLACEMENTS}`;
  if (!after) return '';
  const before = ch.rankBefore;
  if (!before) return rankName(after);
  const step = (r: Rank) => r.tier * 3 + Math.max(r.division, 1);
  if (step(after) > step(before)) return after.tier > before.tier ? `Promoted to ${rankName(after)}` : `Division up! ${rankName(after)}`;
  if (step(after) < step(before)) return `Down to ${rankName(after)}`;
  return rankName(after);
}
