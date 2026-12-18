// ─────────────────────────────────────────────────────────────────────────────
//  Player ratings: speeds, records, applying a game, and where they're stored.
//
//  Ratings live in leagues (a speed on one kind of device: 'blitz', 'blitz-mobile')
//  and seasons; the rank shown on top of them is in leagues.ts.
//
//  Storage keys (shared with the website, which reads them for its leaderboard
//  and account page — keep in sync with demo-site/server/chess.js):
//    rank:s<season>:<league>:player:<uid>   JSON PlayerRecord
//    rank:s<season>:<league>:lb             sorted set: uid → MMR (placed players only)
//    chess:history:<uid>                    list of JSON HistoryEntry, newest first
//    chess:player:<uid>:<speed>             the rating from before seasons: only read,
//                                           to start a player's first season from it
// ─────────────────────────────────────────────────────────────────────────────

import { decay, update } from './glicko2';
import { LOSS_CAP, PLACEMENTS, type Rank, WIN_FLOOR, modeOf, rankFor, seasonLbKey, seasonPlayerKey } from './leagues';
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
/** To appear on the leaderboard (= the placement matches). */
export const LEADERBOARD_MIN_GAMES = PLACEMENTS;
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
  /** The rank shown (leagues.ts), set once placements are done. */
  rank?: Rank | null;
}

export interface HistoryEntry {
  at: number;
  speed: Speed;
  /** the speed's league: 'blitz' or 'blitz-mobile' */
  league: string;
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

/** Still playing placement matches this season (the rank isn't shown yet). */
export const isProvisional = (rec: Pick<PlayerRecord, 'games'>) => rec.games < PLACEMENTS;
export const isEstablished = (rec: Pick<PlayerRecord, 'games'>) => rec.games >= PLACEMENTS;

/**
 * A player's record at the start of a season: their old MMR (or the starting
 * one), very uncertain again so placements move it fast, and no games yet.
 */
export function seasonStart(old: Pick<PlayerRecord, 'r'> | null): PlayerRecord {
  const r = old && Number.isFinite(old.r) ? old.r : START_RATING;
  return { ...freshRecord(), r, peak: r };
}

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
    let r = g.r;
    // placed players: a win is worth at least WIN_FLOOR, a loss costs at most LOSS_CAP
    if (me.games >= PLACEMENTS && score === 1) r = Math.max(r, me.r + WIN_FLOOR);
    if (me.games >= PLACEMENTS && score === 0) r = Math.max(r, me.r - LOSS_CAP);
    r = Math.max(RATING_FLOOR, r);
    const games = me.games + 1;
    return {
      r,
      rd: Math.max(MIN_RD, g.rd),
      vol: g.vol,
      games,
      wins: me.wins + (score === 1 ? 1 : 0),
      losses: me.losses + (score === 0 ? 1 : 0),
      draws: me.draws + (score === 0.5 ? 1 : 0),
      peak: Math.max(me.peak, r),
      last: now,
      // revealed after the last placement match, then moved with the demotion buffer
      rank: games >= PLACEMENTS ? rankFor(r, me.rank ?? null) : null,
    };
  };
  return { white: next(w, b, whiteScore), black: next(b, w, 1 - whiteScore) };
}

// ── What players see ─────────────────────────────────────────────────────────

/** A seat's rating as shown next to the name: the rank, or placements so far. */
export interface ShownRating {
  r: number;
  /** still in placements */
  provisional: boolean;
  rank: Rank | null;
  /** placement matches played (while provisional) */
  placed: number;
}

/** How one game changed a player's rating and rank. */
export interface RatingChangeShown {
  before: number;
  after: number;
  provisional: boolean;
  /** the placement match this was (1–5), or null when already placed */
  placement: number | null;
  rankBefore: Rank | null;
  rankAfter: Rank | null;
}

export const shown = (rec: PlayerRecord): ShownRating => ({
  r: Math.round(rec.r),
  provisional: isProvisional(rec),
  rank: rec.rank ?? null,
  placed: Math.min(rec.games, PLACEMENTS),
});

export function changeShown(before: PlayerRecord, after: PlayerRecord): RatingChangeShown {
  return {
    before: Math.round(before.r),
    after: Math.round(after.r),
    provisional: isProvisional(after),
    placement: before.games < PLACEMENTS ? after.games : null,
    rankBefore: before.rank ?? null,
    rankAfter: after.rank ?? null,
  };
}

// ── Storage ──────────────────────────────────────────────────────────────────

/** league: a speed on one kind of device ('blitz', 'blitz-mobile'). */
export interface RatingStore {
  /** This season's record (started from the old rating on first use), or null if there's none. */
  get(uid: string, league: string): Promise<PlayerRecord | null>;
  /** Save a player's new record, update the leaderboard and add a history entry. */
  save(uid: string, league: string, rec: PlayerRecord, entry: HistoryEntry): Promise<void>;
}

const oldKey = (uid: string, speed: string) => `chess:player:${uid}:${speed}`;
const historyKey = (uid: string) => `chess:history:${uid}`;

export const parseRecord = (raw: unknown): PlayerRecord | null => {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const rec = { ...freshRecord(), ...(JSON.parse(raw) as Partial<PlayerRecord>) };
    // a rank saved under older division lines moves to where its MMR is now
    return rec.rank ? { ...rec, rank: rankFor(rec.r, rec.rank) } : rec;
  } catch {
    return null;
  }
};

/**
 * For local development and tests: lost when the server restarts.
 * old: ratings from before seasons, keyed like the database (chess:player:<uid>:<speed>).
 */
export function memoryStore(old = new Map<string, PlayerRecord>()) {
  const records = new Map<string, PlayerRecord>();
  const history = new Map<string, HistoryEntry[]>();
  const boards = new Map<string, Map<string, number>>();
  return {
    records,
    history,
    boards,
    old,
    async get(uid: string, league: string) {
      const rec = records.get(seasonPlayerKey(league, uid));
      if (rec) return rec;
      const before = old.get(oldKey(uid, modeOf(league)));
      return before ? seasonStart(before) : null;
    },
    async save(uid: string, league: string, rec: PlayerRecord, entry: HistoryEntry) {
      records.set(seasonPlayerKey(league, uid), rec);
      const list = [entry, ...(history.get(uid) ?? [])].slice(0, HISTORY_LIMIT);
      history.set(uid, list);
      const board = boards.get(league) ?? new Map<string, number>();
      if (isEstablished(rec)) board.set(uid, Math.round(rec.r));
      else board.delete(uid);
      boards.set(league, board);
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
    async get(uid, league) {
      const rec = parseRecord(await redis.get(seasonPlayerKey(league, uid)));
      if (rec) return rec;
      const before = parseRecord(await redis.get(oldKey(uid, modeOf(league))));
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
