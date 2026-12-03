// ─────────────────────────────────────────────────────────────────────────────
//  Player ratings: speeds, records, applying a game, and where they're stored.
//
//  Storage keys (shared with the website, which reads them for its leaderboard
//  and account page — keep in sync with demo-site/server/chess.js):
//    chess:player:<uid>:<speed>   JSON PlayerRecord
//    chess:lb:<speed>             sorted set: uid → rating (established players only)
//    chess:history:<uid>          list of JSON HistoryEntry, newest first
// ─────────────────────────────────────────────────────────────────────────────

import { decay, update } from './glicko2';
import type { TimeControl } from '../src/net/protocol';
import { type Speed, speedOf } from '../src/net/speed';
import type { Color } from '../src/types';

export { type Speed, speedOf };

export const START_RATING = 800;
export const START_RD = 350;
export const START_VOL = 0.06;
/** Ratings never drop below this. */
export const RATING_FLOOR = 100;
/** RD never shrinks below this, so even long-time players' ratings still move. */
export const MIN_RD = 45;
/** Above this RD the rating is "provisional" and shown with a "?". */
export const PROVISIONAL_RD = 110;
/** To appear on the leaderboard. */
export const LEADERBOARD_MIN_GAMES = 5;
export const HISTORY_LIMIT = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PlayerRecord {
  r: number;
  rd: number;
  vol: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  peak: number;
  /** Time of the last rated game (ms), 0 = never. */
  last: number;
}

export interface HistoryEntry {
  at: number;
  speed: Speed;
  gameId: string;
  color: Color;
  oppUid: string;
  oppName: string;
  /** 'win' | 'loss' | 'draw' from this player's point of view */
  result: 'win' | 'loss' | 'draw';
  reason: string;
  before: number;
  after: number;
  tc: TimeControl;
}

export function freshRecord(): PlayerRecord {
  return { r: START_RATING, rd: START_RD, vol: START_VOL, games: 0, wins: 0, losses: 0, draws: 0, peak: START_RATING, last: 0 };
}

export const isProvisional = (rec: Pick<PlayerRecord, 'rd'>) => rec.rd > PROVISIONAL_RD;
export const isEstablished = (rec: PlayerRecord) => !isProvisional(rec) && rec.games >= LEADERBOARD_MIN_GAMES;

/** RD as of `now`, grown by one rating period per day without games. */
function current(rec: PlayerRecord, now: number): PlayerRecord {
  if (!rec.last) return rec;
  const days = Math.floor((now - rec.last) / DAY_MS);
  return { ...rec, ...decay(rec, days, START_RD) };
}

/**
 * Rate one game. `whiteScore` is 1 (white won), 0.5 (draw) or 0 (black won).
 * Each player is rated against the other's rating from before the game.
 */
export function rateGame(
  white: PlayerRecord,
  black: PlayerRecord,
  whiteScore: number,
  now: number,
): { white: PlayerRecord; black: PlayerRecord } {
  const w = current(white, now);
  const b = current(black, now);
  const next = (me: PlayerRecord, opp: PlayerRecord, score: number): PlayerRecord => {
    const g = update(me, [{ r: opp.r, rd: opp.rd, score }]);
    const r = Math.max(RATING_FLOOR, g.r);
    return {
      r,
      rd: Math.max(MIN_RD, g.rd),
      vol: g.vol,
      games: me.games + 1,
      wins: me.wins + (score === 1 ? 1 : 0),
      losses: me.losses + (score === 0 ? 1 : 0),
      draws: me.draws + (score === 0.5 ? 1 : 0),
      peak: Math.max(me.peak, r),
      last: now,
    };
  };
  return { white: next(w, b, whiteScore), black: next(b, w, 1 - whiteScore) };
}

// ── Storage ──────────────────────────────────────────────────────────────────

export interface RatingStore {
  get(uid: string, speed: Speed): Promise<PlayerRecord | null>;
  /** Save a player's new record, update the leaderboard and add a history entry. */
  save(uid: string, speed: Speed, rec: PlayerRecord, entry: HistoryEntry): Promise<void>;
}

const playerKey = (uid: string, speed: Speed) => `chess:player:${uid}:${speed}`;
const lbKey = (speed: Speed) => `chess:lb:${speed}`;
const historyKey = (uid: string) => `chess:history:${uid}`;

/** For local development and tests: lost when the server restarts. */
export function memoryStore() {
  const records = new Map<string, PlayerRecord>();
  const history = new Map<string, HistoryEntry[]>();
  const boards = new Map<Speed, Map<string, number>>();
  return {
    records,
    history,
    boards,
    async get(uid: string, speed: Speed) {
      return records.get(playerKey(uid, speed)) ?? null;
    },
    async save(uid: string, speed: Speed, rec: PlayerRecord, entry: HistoryEntry) {
      records.set(playerKey(uid, speed), rec);
      const list = [entry, ...(history.get(uid) ?? [])].slice(0, HISTORY_LIMIT);
      history.set(uid, list);
      const board = boards.get(speed) ?? new Map<string, number>();
      if (isEstablished(rec)) board.set(uid, Math.round(rec.r));
      else board.delete(uid);
      boards.set(speed, board);
    },
  } satisfies RatingStore & Record<string, unknown>;
}

/** The subset of @upstash/redis we use (string values, no automatic JSON). */
export interface RedisLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: string): Promise<unknown>;
  lpush(key: string, ...values: string[]): Promise<unknown>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
  zadd(key: string, member: { score: number; member: string }): Promise<unknown>;
  zrem(key: string, ...members: string[]): Promise<unknown>;
}

export function redisStore(redis: RedisLike): RatingStore {
  return {
    async get(uid, speed) {
      const raw = await redis.get(playerKey(uid, speed));
      if (typeof raw !== 'string' || !raw) return null;
      try {
        return { ...freshRecord(), ...(JSON.parse(raw) as Partial<PlayerRecord>) };
      } catch {
        return null;
      }
    },
    async save(uid, speed, rec, entry) {
      await redis.set(playerKey(uid, speed), JSON.stringify(rec));
      await redis.lpush(historyKey(uid), JSON.stringify(entry));
      await redis.ltrim(historyKey(uid), 0, HISTORY_LIMIT - 1);
      if (isEstablished(rec)) await redis.zadd(lbKey(speed), { score: Math.round(rec.r), member: uid });
      else await redis.zrem(lbKey(speed), uid);
    },
  };
}
