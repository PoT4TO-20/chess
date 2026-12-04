// ─────────────────────────────────────────────────────────────────────────────
//  Ratings for the arcade games' rated 1v1 matches (Tetris Battle, Tetris Race,
//  Minesweeper race). Same Glicko-2 system and numbers as chess (ratings.ts):
//  start at 800, "?" while provisional, on the leaderboard after 5 games.
//
//  Storage keys (shared with the website, which reads them for its leaderboard
//  and account page — keep in sync with demo-site/server/chess.js):
//    rating:<pool>:player:<uid>   JSON PlayerRecord
//    rating:<pool>:lb             sorted set: uid → rating (established players only)
//    rating:history:<uid>         list of JSON ArcadeHistoryEntry, newest first
// ─────────────────────────────────────────────────────────────────────────────

import { HISTORY_LIMIT, type PlayerRecord, type RedisLike, freshRecord, isEstablished, isProvisional, rateGame } from './ratings';
import type { Identity } from './tickets';

export type Pool = 'tetris-battle' | 'tetris-race' | 'minesweeper';
export const POOLS: Pool[] = ['tetris-battle', 'tetris-race', 'minesweeper'];

export interface ArcadeHistoryEntry {
  at: number;
  pool: Pool;
  matchId: string;
  oppUid: string;
  oppName: string;
  result: 'win' | 'loss';
  reason: string;
  before: number;
  after: number;
}

/**
 * An arcade rating record: the chess one plus win streaks (rated matches only;
 * the site shows them on the account page). Older records have no streak fields.
 */
export interface ArcadeRecord extends PlayerRecord {
  /** Rated wins in a row right now. */
  streak?: number;
  /** The longest run of rated wins. */
  bestStreak?: number;
}

export interface ArcadeStore {
  get(uid: string, pool: Pool): Promise<ArcadeRecord | null>;
  /** Save a player's new record, update the leaderboard and add a history entry. */
  save(uid: string, pool: Pool, rec: ArcadeRecord, entry: ArcadeHistoryEntry): Promise<void>;
}

/** A seat's rating as shown next to the name. */
export interface ShownRating {
  r: number;
  provisional: boolean;
}

export interface RatingChangeShown {
  before: number;
  after: number;
  provisional: boolean;
}

export const shown = (rec: PlayerRecord): ShownRating => ({ r: Math.round(rec.r), provisional: isProvisional(rec) });

const playerKey = (pool: Pool, uid: string) => `rating:${pool}:player:${uid}`;
const lbKey = (pool: Pool) => `rating:${pool}:lb`;
const historyKey = (uid: string) => `rating:history:${uid}`;

/** For local development and tests: lost when the server restarts. */
export function memoryArcadeStore() {
  const records = new Map<string, ArcadeRecord>();
  const history = new Map<string, ArcadeHistoryEntry[]>();
  const boards = new Map<Pool, Map<string, number>>();
  return {
    records,
    history,
    boards,
    async get(uid: string, pool: Pool) {
      return records.get(playerKey(pool, uid)) ?? null;
    },
    async save(uid: string, pool: Pool, rec: ArcadeRecord, entry: ArcadeHistoryEntry) {
      records.set(playerKey(pool, uid), rec);
      history.set(uid, [entry, ...(history.get(uid) ?? [])].slice(0, HISTORY_LIMIT));
      const board = boards.get(pool) ?? new Map<string, number>();
      if (isEstablished(rec)) board.set(uid, Math.round(rec.r));
      else board.delete(uid);
      boards.set(pool, board);
    },
  } satisfies ArcadeStore & Record<string, unknown>;
}

export function redisArcadeStore(redis: RedisLike): ArcadeStore {
  return {
    async get(uid, pool) {
      const raw = await redis.get(playerKey(pool, uid));
      if (typeof raw !== 'string' || !raw) return null;
      try {
        return { ...freshRecord(), ...(JSON.parse(raw) as Partial<ArcadeRecord>) };
      } catch {
        return null;
      }
    },
    async save(uid, pool, rec, entry) {
      await redis.set(playerKey(pool, uid), JSON.stringify(rec));
      await redis.lpush(historyKey(uid), JSON.stringify(entry));
      await redis.ltrim(historyKey(uid), 0, HISTORY_LIMIT - 1);
      if (isEstablished(rec)) await redis.zadd(lbKey(pool), { score: Math.round(rec.r), member: uid });
      else await redis.zrem(lbKey(pool), uid);
    },
  };
}

/** A player's current rating for display (a new player gets the starting one). */
export async function ratingOf(store: ArcadeStore, uid: string, pool: Pool): Promise<ArcadeRecord> {
  return (await store.get(uid, pool)) ?? freshRecord();
}

/**
 * Rate a finished match between seat 0 and seat 1, save both players and
 * return each seat's change. There are no draws in these games.
 */
export async function rateMatch(
  store: ArcadeStore,
  pool: Pool,
  matchId: string,
  players: [Identity, Identity],
  winner: 0 | 1,
  reason: string,
  now = Date.now(),
): Promise<{ change: [RatingChangeShown, RatingChangeShown]; after: [ArcadeRecord, ArcadeRecord] }> {
  const [a, b] = players;
  const before: [ArcadeRecord, ArcadeRecord] = [await ratingOf(store, a.uid, pool), await ratingOf(store, b.uid, pool)];
  const out = rateGame(before[0], before[1], winner === 0 ? 1 : 0, now);
  // win streaks: the winner's grows, the loser's starts over
  const withStreak = (seat: 0 | 1, rec: PlayerRecord): ArcadeRecord => {
    const streak = winner === seat ? (before[seat].streak ?? 0) + 1 : 0;
    return { ...rec, streak, bestStreak: Math.max(before[seat].bestStreak ?? 0, streak) };
  };
  const after: [ArcadeRecord, ArcadeRecord] = [withStreak(0, out.white), withStreak(1, out.black)];
  const entry = (seat: 0 | 1): ArcadeHistoryEntry => {
    const opp = players[seat === 0 ? 1 : 0];
    return {
      at: now,
      pool,
      matchId,
      oppUid: opp.uid,
      oppName: opp.name,
      result: winner === seat ? 'win' : 'loss',
      reason,
      before: Math.round(before[seat].r),
      after: Math.round(after[seat].r),
    };
  };
  await store.save(a.uid, pool, after[0], entry(0));
  await store.save(b.uid, pool, after[1], entry(1));
  const change = (seat: 0 | 1): RatingChangeShown => ({
    before: Math.round(before[seat].r),
    after: Math.round(after[seat].r),
    provisional: isProvisional(after[seat]),
  });
  return { change: [change(0), change(1)], after };
}
