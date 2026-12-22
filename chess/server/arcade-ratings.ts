// ─────────────────────────────────────────────────────────────────────────────
//  Ratings for the arcade games' rated 1v1 matches (Tetris Battle, Tetris Race,
//  Minesweeper race, Peel Typer race). Same Glicko-2 system, seasons, leagues and ranks as chess
//  (ratings.ts, leagues.ts): a league is a pool on one kind of device
//  ('tetris-battle', 'tetris-battle-mobile'); 5 placement matches, then a rank.
//
//  Storage keys (shared with the website, which reads them for its leaderboard
//  and account page — keep in sync with demo-site/server/chess.js):
//    rank:s<season>:<league>:player:<uid>   JSON ArcadeRecord
//    rank:s<season>:<league>:lb             sorted set: uid → MMR (placed players only)
//    rating:history:<uid>                   list of JSON ArcadeHistoryEntry, newest first
//    rating:<pool>:player:<uid>             the rating from before seasons: only read,
//                                           to start a player's first season from it
// ─────────────────────────────────────────────────────────────────────────────

import { leagueId, modeOf, seasonLbKey, seasonPlayerKey } from './leagues';
import {
  HISTORY_LIMIT,
  type PlayerRecord,
  type RatingChangeShown,
  type RedisLike,
  type ShownRating,
  changeShown,
  freshRecord,
  isEstablished,
  parseRecord,
  rateGame,
  seasonStart,
  shown,
} from './ratings';
import type { Identity } from './tickets';

export type Pool = 'tetris-battle' | 'tetris-race' | 'tetris-duel' | 'minesweeper' | 'typer';
export const POOLS: Pool[] = ['tetris-battle', 'tetris-race', 'tetris-duel', 'minesweeper', 'typer'];
export { leagueId, shown, changeShown, type ShownRating, type RatingChangeShown };

export interface ArcadeHistoryEntry {
  at: number;
  pool: Pool;
  /** the pool's league: 'minesweeper' or 'minesweeper-mobile' */
  league: string;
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
  /** This season's record (started from the old rating on first use), or null if there's none. */
  get(uid: string, league: string): Promise<ArcadeRecord | null>;
  /** Save a player's new record, update the leaderboard and add a history entry. */
  save(uid: string, league: string, rec: ArcadeRecord, entry: ArcadeHistoryEntry): Promise<void>;
}

const oldKey = (league: string, uid: string) => `rating:${modeOf(league)}:player:${uid}`;
const historyKey = (uid: string) => `rating:history:${uid}`;

/**
 * For local development and tests: lost when the server restarts.
 * old: ratings from before seasons, keyed like the database (rating:<pool>:player:<uid>).
 */
export function memoryArcadeStore(old = new Map<string, PlayerRecord>()) {
  const records = new Map<string, ArcadeRecord>();
  const history = new Map<string, ArcadeHistoryEntry[]>();
  const boards = new Map<string, Map<string, number>>();
  return {
    records,
    history,
    boards,
    old,
    async get(uid: string, league: string) {
      const rec = records.get(seasonPlayerKey(league, uid));
      if (rec) return rec;
      const before = old.get(oldKey(league, uid));
      return before ? seasonStart(before) : null;
    },
    async save(uid: string, league: string, rec: ArcadeRecord, entry: ArcadeHistoryEntry) {
      records.set(seasonPlayerKey(league, uid), rec);
      history.set(uid, [entry, ...(history.get(uid) ?? [])].slice(0, HISTORY_LIMIT));
      const board = boards.get(league) ?? new Map<string, number>();
      if (isEstablished(rec)) board.set(uid, Math.round(rec.r));
      else board.delete(uid);
      boards.set(league, board);
    },
  } satisfies ArcadeStore & Record<string, unknown>;
}

export function redisArcadeStore(redis: RedisLike): ArcadeStore {
  return {
    async get(uid, league) {
      const rec = parseRecord(await redis.get(seasonPlayerKey(league, uid)));
      if (rec) return rec;
      const before = parseRecord(await redis.get(oldKey(league, uid)));
      return before ? seasonStart(before) : null;
    },
    async save(uid, league, rec, entry) {
      await redis.set(seasonPlayerKey(league, uid), JSON.stringify(rec));
      await redis.lpush(historyKey(uid), JSON.stringify(entry));
      await redis.ltrim(historyKey(uid), 0, HISTORY_LIMIT - 1);
      if (isEstablished(rec)) await redis.zadd(seasonLbKey(league), { score: Math.round(rec.r), member: uid });
      else await redis.zrem(seasonLbKey(league), uid);
    },
  };
}

/** A player's current rating for display (a new player gets the starting one). */
export async function ratingOf(store: ArcadeStore, uid: string, league: string): Promise<ArcadeRecord> {
  return (await store.get(uid, league)) ?? freshRecord();
}

/**
 * Rate a finished match between seat 0 and seat 1 in `league`, save both
 * players and return each seat's change. There are no draws in these games.
 */
export async function rateMatch(
  store: ArcadeStore,
  league: string,
  matchId: string,
  players: [Identity, Identity],
  winner: 0 | 1,
  reason: string,
  now = Date.now(),
): Promise<{ change: [RatingChangeShown, RatingChangeShown]; after: [ArcadeRecord, ArcadeRecord] }> {
  const [a, b] = players;
  const before: [ArcadeRecord, ArcadeRecord] = [await ratingOf(store, a.uid, league), await ratingOf(store, b.uid, league)];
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
      pool: modeOf(league) as Pool,
      league,
      matchId,
      oppUid: opp.uid,
      oppName: opp.name,
      result: winner === seat ? 'win' : 'loss',
      reason,
      before: Math.round(before[seat].r),
      after: Math.round(after[seat].r),
    };
  };
  await store.save(a.uid, league, after[0], entry(0));
  await store.save(b.uid, league, after[1], entry(1));
  return { change: [changeShown(before[0], after[0]), changeShown(before[1], after[1])], after };
}
