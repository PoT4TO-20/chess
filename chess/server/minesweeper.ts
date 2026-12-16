// ─────────────────────────────────────────────────────────────────────────────
//  Minesweeper 1v1 races (for the Minesweeper game on the portfolio site). No
//  sockets in here, like tetris.ts: a connection is anything with send(), so it
//  can be unit tested without a network.
//
//  Both players get the same board (a no-guess board built by seat 0's
//  browser, so the server needs no solver) and the same opened start cell.
//  First to clear the board wins the round; opening a mine loses it at once.
//  First to win 2 rounds wins the match. Nothing is rated or saved, so the
//  server trusts the clients' play, but it checks the board it relays and
//  decides who won.
//
//  Casual matches are made by invite link (m-create / m-join), at any level.
//  Rated matches are made by matchmaking (m-queue, see matchmaking.ts), are
//  always Intermediate, and change both players' ratings (arcade-ratings.ts)
//  once the first board has been dealt.
//
//  Messages all start with "m-" so index.ts can tell them from the others.
// ─────────────────────────────────────────────────────────────────────────────

import { randomBytes } from 'node:crypto';
import {
  type ArcadeStore,
  type RatingChangeShown,
  leagueId,
  type ShownRating,
  memoryArcadeStore,
  rateMatch,
  ratingOf,
  shown,
} from './arcade-ratings';
import { MatchQueue, type QueueEntry, cleanSkin } from './matchmaking';
import { type Identity, verifyTicket } from './tickets';

export type SweepLevel = 'beginner' | 'intermediate' | 'expert';
export type SweepPhase = 'waiting' | 'building' | 'countdown' | 'playing' | 'between' | 'over';
export type Seat = 0 | 1;
export type RoundReason = 'clear' | 'boom';
export type SweepOverReason = RoundReason | 'left';

export const LEVELS: Record<SweepLevel, { rows: number; cols: number; mines: number }> = {
  beginner: { rows: 9, cols: 9, mines: 10 },
  intermediate: { rows: 16, cols: 16, mines: 40 },
  expert: { rows: 16, cols: 30, mines: 99 },
};

export type SweepClientMessage =
  | { type: 'm-create'; level: SweepLevel; ticket?: string; skin?: string }
  | { type: 'm-join'; id: string; token?: string; ticket?: string; skin?: string }
  /** look for a rated opponent (signed-in players only; always Intermediate) */
  | { type: 'm-queue'; ticket?: string; mobile?: boolean; skin?: string }
  | { type: 'm-unqueue' }
  /** mines: rows×cols "0"/"1" characters, row by row; start: the cell both players start from */
  | { type: 'm-board'; round: number; mines: string; start: [number, number] }
  | { type: 'm-progress'; pct: number }
  | { type: 'm-cleared' }
  | { type: 'm-boom' }
  | { type: 'm-rematch' }
  | { type: 'm-leave' };

type Pair<T> = [T, T];

export type SweepServerMessage =
  | {
      type: 'm-room';
      id: string;
      token: string;
      seat: Seat;
      level: SweepLevel;
      phase: SweepPhase;
      rated: boolean;
      round: number;
      score: Pair<number>;
      names: Pair<string | null>;
      /** which seats hold the site's Owner (shown with a 👑) */
      owners: Pair<boolean>;
      connected: Pair<boolean>;
      ratings: Pair<ShownRating | null>;
      /** each seat's skin (null: classic) */
      skins: Pair<string | null>;
    }
  | { type: 'm-presence'; names: Pair<string | null>; owners: Pair<boolean>; connected: Pair<boolean>; ratings: Pair<ShownRating | null>; skins: Pair<string | null> }
  /** still looking for a rated opponent; searching = players looking */
  | { type: 'm-queued'; searching: number }
  /** a rated match was scored: each seat's change */
  | { type: 'm-ratings'; change: [RatingChangeShown, RatingChangeShown] }
  /** a new round needs a board: the player in seat `maker` builds it, the other waits */
  | { type: 'm-need-board'; round: number; rows: number; cols: number; mines: number; maker: Seat }
  | {
      type: 'm-start';
      round: number;
      rows: number;
      cols: number;
      mines: string;
      start: [number, number];
      countdownMs: number;
      score: Pair<number>;
    }
  | { type: 'm-opp'; pct: number }
  | { type: 'm-round'; round: number; winner: Seat; reason: RoundReason; score: Pair<number> }
  | { type: 'm-over'; winner: Seat; reason: SweepOverReason; score: Pair<number> }
  | { type: 'm-rematch'; by: Seat }
  | { type: 'm-error'; message: string; fatal?: boolean };

export interface SweepConn {
  send(msg: SweepServerMessage): void;
}

interface SeatInfo {
  token: string;
  name: string;
  conns: Set<SweepConn>;
  /** rated matches: the signed-in player and their rating */
  who: Identity | null;
  rating: ShownRating | null;
  /** the skin they play in, shown to the other player */
  skin: string | null;
}

/** Rated matches are always played on this level, so everyone shares one rating. */
export const RATED_LEVEL: SweepLevel = 'intermediate';
/** Fair play: the fastest clear accepted per level (the same floors as the leaderboards, demo-site src/leaderboards.js). */
export const MIN_CLEAR_MS: Record<SweepLevel, number> = { beginner: 500, intermediate: 5_000, expert: 15_000 };

const newId = (bytes: number) => randomBytes(bytes).toString('base64url');
const otherSeat = (s: Seat): Seat => (s === 0 ? 1 : 0);
const int = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null;

export const SWEEP_COUNTDOWN_MS = 3000;
/** The pause between rounds, so both players can see who won. */
export const ROUND_PAUSE_MS = 3000;
/** Rounds needed to win the match (best of 3). */
export const WINS_NEEDED = 2;
/** A player who stays disconnected this long during a match loses it. */
export const SWEEP_FORFEIT_MS = 30_000;
/** Rooms with nobody connected are removed after this long without activity. */
export const SWEEP_IDLE_MS = 30 * 60 * 1000;
/** Progress updates closer together than this are dropped. */
export const PROGRESS_MIN_GAP_MS = 100;

/** Why a board can't be used, or null when it's fine. */
export function boardProblem(level: SweepLevel, mines: unknown, start: unknown): string | null {
  const { rows, cols, mines: count } = LEVELS[level];
  if (typeof mines !== 'string' || mines.length !== rows * cols || !/^[01]+$/.test(mines)) return 'Bad board';
  let n = 0;
  for (const ch of mines) if (ch === '1') n++;
  if (n !== count) return 'Bad board';
  const r = Array.isArray(start) ? int(start[0], 0, rows - 1) : null;
  const c = Array.isArray(start) ? int(start[1], 0, cols - 1) : null;
  if (r === null || c === null) return 'Bad start cell';
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && mines[rr * cols + cc] === '1') return 'Bad start cell';
    }
  }
  return null;
}

export class SweepRoom {
  seats: Pair<SeatInfo | null> = [null, null];
  phase: SweepPhase = 'waiting';
  round = 0;
  score: Pair<number> = [0, 0];
  winner: Seat | null = null;
  lastActivity = Date.now();
  /** Resolves when a finished rated match's ratings are saved (for tests). */
  ratingDone: Promise<void> | null = null;
  /** a board has been dealt in this match (a rated match only counts then) */
  private played = false;
  private mines = '';
  private start: [number, number] = [0, 0];
  private playingAt = 0;
  private rematch: Pair<boolean> = [false, false];
  private lastProgressAt: Pair<number> = [0, 0];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private forfeitTimers: Pair<ReturnType<typeof setTimeout> | null> = [null, null];

  constructor(
    readonly id: string,
    readonly level: SweepLevel,
    readonly rated = false,
    private store: ArcadeStore | null = null,
    /** rated matches: phones' league */
    readonly mobile = false,
  ) {}

  /** Take a free seat; returns its token, or null if the room is full. */
  addSeat(name: string, who: Identity | null = null, rating: ShownRating | null = null): { seat: Seat; token: string } | null {
    const seat: Seat | null = !this.seats[0] ? 0 : !this.seats[1] ? 1 : null;
    if (seat === null) return null;
    const token = newId(12);
    this.seats[seat] = { token, name, conns: new Set(), who, rating, skin: null };
    return { seat, token };
  }

  seatOf(conn: SweepConn): Seat | null {
    if (this.seats[0]?.conns.has(conn)) return 0;
    if (this.seats[1]?.conns.has(conn)) return 1;
    return null;
  }

  seatByToken(token: unknown): Seat | null {
    if (typeof token !== 'string') return null;
    if (this.seats[0]?.token === token) return 0;
    if (this.seats[1]?.token === token) return 1;
    return null;
  }

  private get active(): boolean {
    return this.phase === 'building' || this.phase === 'countdown' || this.phase === 'playing' || this.phase === 'between';
  }

  attach(conn: SweepConn, seat: Seat, now = Date.now()): void {
    const info = this.seats[seat]!;
    const wasAway = info.conns.size === 0;
    info.conns.add(conn);
    this.lastActivity = now;
    const timer = this.forfeitTimers[seat];
    if (timer) clearTimeout(timer);
    this.forfeitTimers[seat] = null;
    conn.send({
      type: 'm-room',
      id: this.id,
      token: info.token,
      seat,
      level: this.level,
      phase: this.phase,
      rated: this.rated,
      round: this.round,
      score: [...this.score],
      names: this.names(),
      owners: this.owners(),
      connected: this.connected(),
      ratings: this.ratings(),
      skins: this.skins(),
    });
    if (wasAway) this.broadcastPresence();
    // both seats taken for the first time: start the first round
    if (this.phase === 'waiting' && this.seats[0] && this.seats[1]) {
      this.startRound();
      return;
    }
    // catch a returning player up on the round in progress
    if (this.phase === 'building') conn.send(this.needBoard());
    else if (this.phase === 'countdown' || this.phase === 'playing') {
      conn.send(this.startMessage(Math.max(0, this.playingAt - now)));
    }
  }

  detach(conn: SweepConn): void {
    const seat = this.seatOf(conn);
    if (seat === null) return;
    const info = this.seats[seat]!;
    info.conns.delete(conn);
    this.lastActivity = Date.now();
    if (info.conns.size > 0) return;
    this.broadcastPresence();
    if (this.active) this.startForfeitClock(seat);
  }

  hasConnections(): boolean {
    return Boolean(this.seats[0]?.conns.size || this.seats[1]?.conns.size);
  }

  names(): Pair<string | null> {
    return [this.seats[0]?.name ?? null, this.seats[1]?.name ?? null];
  }

  owners(): Pair<boolean> {
    return [Boolean(this.seats[0]?.who?.owner), Boolean(this.seats[1]?.who?.owner)];
  }

  connected(): Pair<boolean> {
    return [Boolean(this.seats[0]?.conns.size), Boolean(this.seats[1]?.conns.size)];
  }

  skins(): Pair<string | null> {
    return [this.seats[0]?.skin ?? null, this.seats[1]?.skin ?? null];
  }

  /** the skin a seat's player uses (from their latest connection) */
  setSkin(seat: Seat, skin: string | null): void {
    const info = this.seats[seat];
    if (info && skin) info.skin = skin;
  }

  ratings(): Pair<ShownRating | null> {
    return [this.seats[0]?.rating ?? null, this.seats[1]?.rating ?? null];
  }

  // ── actions (each returns an error message, or null) ──

  board(seat: Seat, msg: Extract<SweepClientMessage, { type: 'm-board' }>, now = Date.now()): string | null {
    if (seat !== 0) return 'Only the match creator builds boards';
    if (this.phase !== 'building' || msg.round !== this.round) return null; // stale: ignore quietly
    const problem = boardProblem(this.level, msg.mines, msg.start);
    if (problem) return problem;
    this.mines = msg.mines;
    this.start = [msg.start[0], msg.start[1]];
    this.phase = 'countdown';
    this.played = true;
    this.playingAt = now + SWEEP_COUNTDOWN_MS;
    this.lastProgressAt = [0, 0];
    this.broadcast(this.startMessage(SWEEP_COUNTDOWN_MS));
    this.setTimer(() => {
      if (this.phase === 'countdown') this.phase = 'playing';
    }, SWEEP_COUNTDOWN_MS);
    return null;
  }

  progress(seat: Seat, pct: unknown, now = Date.now()): string | null {
    if (this.phase !== 'playing') return null;
    const value = int(pct, 0, 100);
    if (value === null) return 'Bad progress';
    if (now - this.lastProgressAt[seat] < PROGRESS_MIN_GAP_MS) return null;
    this.lastProgressAt[seat] = now;
    this.sendTo(otherSeat(seat), { type: 'm-opp', pct: value });
    return null;
  }

  cleared(seat: Seat, now = Date.now()): string | null {
    // fair play: a clear faster than anyone can play the level is ignored
    if (this.phase === 'playing' && now - this.playingAt >= MIN_CLEAR_MS[this.level]) this.endRound(seat, 'clear');
    return null;
  }

  boom(seat: Seat): string | null {
    if (this.phase === 'playing') this.endRound(otherSeat(seat), 'boom');
    return null;
  }

  askRematch(seat: Seat): string | null {
    if (this.phase !== 'over') return 'The match isn’t over';
    this.rematch[seat] = true;
    if (this.rematch[0] && this.rematch[1]) {
      this.score = [0, 0];
      this.round = 0;
      this.played = false;
      this.startRound();
    } else this.sendTo(otherSeat(seat), { type: 'm-rematch', by: seat });
    return null;
  }

  /** Leaving during a match loses it. */
  leave(seat: Seat): void {
    if (this.active) this.finish(otherSeat(seat), 'left');
  }

  dispose(): void {
    this.clearTimer();
    for (const t of this.forfeitTimers) if (t) clearTimeout(t);
    this.forfeitTimers = [null, null];
  }

  // ── internals ──

  private needBoard(): SweepServerMessage {
    const { rows, cols, mines } = LEVELS[this.level];
    return { type: 'm-need-board', round: this.round, rows, cols, mines, maker: 0 };
  }

  private startMessage(countdownMs: number): SweepServerMessage {
    const { rows, cols } = LEVELS[this.level];
    return {
      type: 'm-start',
      round: this.round,
      rows,
      cols,
      mines: this.mines,
      start: [...this.start],
      countdownMs,
      score: [...this.score],
    };
  }

  private startRound(): void {
    this.round += 1;
    this.phase = 'building';
    this.winner = null;
    this.rematch = [false, false];
    this.mines = '';
    this.clearTimer();
    this.broadcast(this.needBoard());
    // someone already gone when the match starts: their clock to come back runs now
    for (const seat of [0, 1] as Seat[]) {
      if (this.seats[seat]?.conns.size === 0) this.startForfeitClock(seat);
    }
  }

  private endRound(winner: Seat, reason: RoundReason): void {
    this.score[winner] += 1;
    if (this.score[winner] >= WINS_NEEDED) {
      this.finish(winner, reason);
      return;
    }
    this.phase = 'between';
    this.broadcast({ type: 'm-round', round: this.round, winner, reason, score: [...this.score] });
    this.setTimer(() => {
      if (this.phase === 'between') this.startRound();
    }, ROUND_PAUSE_MS);
  }

  private finish(winner: Seat, reason: SweepOverReason): void {
    if (!this.active) return;
    this.phase = 'over';
    this.winner = winner;
    this.clearTimer();
    for (const t of this.forfeitTimers) if (t) clearTimeout(t);
    this.forfeitTimers = [null, null];
    this.broadcast({ type: 'm-over', winner, reason, score: [...this.score] });
    if (this.rated && this.played) this.ratingDone = this.rate(winner, reason);
  }

  /** Rate the match (not each round), save both players and tell them. */
  private async rate(winner: Seat, reason: SweepOverReason): Promise<void> {
    const a = this.seats[0]?.who;
    const b = this.seats[1]?.who;
    if (!this.store || !a || !b || a.uid === b.uid) return;
    try {
      const { change, after } = await rateMatch(this.store, leagueId('minesweeper', this.mobile), this.id, [a, b], winner, reason);
      this.seats[0]!.rating = shown(after[0]);
      this.seats[1]!.rating = shown(after[1]);
      this.broadcast({ type: 'm-ratings', change });
      this.broadcastPresence();
    } catch (err) {
      console.error(`Saving ratings for Minesweeper match ${this.id} failed`, err);
    }
  }

  private startForfeitClock(seat: Seat): void {
    if (this.forfeitTimers[seat]) return;
    this.forfeitTimers[seat] = setTimeout(() => {
      this.forfeitTimers[seat] = null;
      if (this.seats[seat]?.conns.size === 0) this.finish(otherSeat(seat), 'left');
    }, SWEEP_FORFEIT_MS);
  }

  private setTimer(fn: () => void, ms: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private sendTo(seat: Seat, msg: SweepServerMessage): void {
    for (const conn of this.seats[seat]?.conns ?? []) conn.send(msg);
  }

  private broadcast(msg: SweepServerMessage): void {
    this.sendTo(0, msg);
    this.sendTo(1, msg);
  }

  private broadcastPresence(): void {
    this.broadcast({ type: 'm-presence', names: this.names(), owners: this.owners(), connected: this.connected(), ratings: this.ratings(), skins: this.skins() });
  }
}

// ── Lobby: all Minesweeper rooms, and which room each connection is in ──────

export class SweepLobby {
  readonly rooms = new Map<string, SweepRoom>();
  private where = new Map<SweepConn, SweepRoom>();
  /** the skin each connection reported (create / join / queue): the other player sees it */
  private skinOf = new WeakMap<SweepConn, string>();
  /** rated matches are played in leagues: phone players only meet phone players */
  readonly queue: MatchQueue<SweepConn>;
  readonly mobileQueue: MatchQueue<SweepConn>;
  /** searching players → their rating as shown in the match (null while it loads) */
  private searching = new Map<SweepConn, ShownRating | null>();

  constructor(
    private ticketSecret?: string,
    readonly store: ArcadeStore = memoryArcadeStore(),
  ) {
    const queue = (mobile: boolean) =>
      new MatchQueue<SweepConn>(
        (a, b) => this.startRated(mobile, a, b),
        (entries) => {
          for (const e of entries) e.conn.send({ type: 'm-queued', searching: entries.length });
        },
      );
    this.queue = queue(false);
    this.mobileQueue = queue(true);
  }

  /** Look for a rated opponent. */
  private async enqueue(conn: SweepConn, ticket: unknown, mobile: boolean): Promise<void> {
    const who = verifyTicket(ticket, this.ticketSecret);
    if (!who) return conn.send({ type: 'm-error', message: 'Sign in on the site to play rated games.', fatal: true });
    this.disconnect(conn); // out of any room or earlier search
    this.searching.set(conn, null);
    let rating = 800;
    try {
      const rec = await ratingOf(this.store, who.uid, leagueId('minesweeper', mobile));
      rating = rec.r;
      if (!this.searching.has(conn)) return; // cancelled meanwhile
      this.searching.set(conn, shown(rec));
    } catch (err) {
      console.error('Loading a rating failed', err);
      if (!this.searching.has(conn)) return;
    }
    (mobile ? this.mobileQueue : this.queue).add({ conn, who, rating, since: Date.now() });
  }

  private startRated(mobile: boolean, a: QueueEntry<SweepConn>, b: QueueEntry<SweepConn>): void {
    let id = newId(6);
    while (this.rooms.has(id)) id = newId(6);
    const room = new SweepRoom(id, RATED_LEVEL, true, this.store, mobile);
    this.rooms.set(id, room);
    room.addSeat(a.who.name, a.who, this.searching.get(a.conn) ?? null);
    room.addSeat(b.who.name, b.who, this.searching.get(b.conn) ?? null);
    this.searching.delete(a.conn);
    this.searching.delete(b.conn);
    this.enter(a.conn, room, 0);
    this.enter(b.conn, room, 1);
  }

  private nameFrom(ticket: unknown): string {
    const who: Identity | null = verifyTicket(ticket, this.ticketSecret);
    return who?.name ?? 'Guest';
  }

  handle(conn: SweepConn, msg: SweepClientMessage): void {
    if ('skin' in msg) {
      const skin = cleanSkin(msg.skin);
      if (skin) this.skinOf.set(conn, skin);
    }
    switch (msg.type) {
      case 'm-queue':
        void this.enqueue(conn, msg.ticket, msg.mobile === true);
        return;
      case 'm-unqueue':
        this.stopSearching(conn);
        return;
      case 'm-create': {
        if (!Object.hasOwn(LEVELS, msg.level)) return conn.send({ type: 'm-error', message: 'Unknown level' });
        let id = newId(6);
        while (this.rooms.has(id)) id = newId(6);
        const room = new SweepRoom(id, msg.level);
        this.rooms.set(id, room);
        const { seat } = room.addSeat(this.nameFrom(msg.ticket))!;
        this.enter(conn, room, seat);
        return;
      }
      case 'm-join': {
        const room = typeof msg.id === 'string' ? this.rooms.get(msg.id) : undefined;
        if (!room) return conn.send({ type: 'm-error', message: 'Match not found', fatal: true });
        let seat = room.seatByToken(msg.token);
        if (seat === null) {
          const taken = room.addSeat(this.nameFrom(msg.ticket));
          if (!taken) return conn.send({ type: 'm-error', message: 'This match already has two players', fatal: true });
          seat = taken.seat;
        }
        this.enter(conn, room, seat);
        return;
      }
    }

    const room = this.where.get(conn);
    const seat = room?.seatOf(conn) ?? null;
    if (!room || seat === null) return conn.send({ type: 'm-error', message: 'Join a match first' });
    room.lastActivity = Date.now();

    let error: string | null = null;
    switch (msg.type) {
      case 'm-board':
        error = room.board(seat, msg);
        break;
      case 'm-progress':
        error = room.progress(seat, msg.pct);
        break;
      case 'm-cleared':
        error = room.cleared(seat);
        break;
      case 'm-boom':
        error = room.boom(seat);
        break;
      case 'm-rematch':
        error = room.askRematch(seat);
        break;
      case 'm-leave':
        room.leave(seat);
        this.disconnect(conn);
        if (room.phase === 'waiting' && !room.hasConnections()) this.remove(room);
        break;
      default:
        error = 'Unknown message';
    }
    if (error) conn.send({ type: 'm-error', message: error });
  }

  disconnect(conn: SweepConn): void {
    this.stopSearching(conn);
    this.where.get(conn)?.detach(conn);
    this.where.delete(conn);
  }

  private stopSearching(conn: SweepConn): void {
    this.searching.delete(conn);
    this.queue.remove(conn);
    this.mobileQueue.remove(conn);
  }

  dispose(): void {
    this.queue.dispose();
    this.mobileQueue.dispose();
    for (const room of this.rooms.values()) room.dispose();
  }

  /** Remove rooms nobody has been in for a while. */
  sweep(now = Date.now()): void {
    for (const room of this.rooms.values()) {
      if (!room.hasConnections() && now - room.lastActivity > SWEEP_IDLE_MS) this.remove(room);
    }
  }

  private remove(room: SweepRoom): void {
    room.dispose();
    this.rooms.delete(room.id);
  }

  private enter(conn: SweepConn, room: SweepRoom, seat: Seat): void {
    this.stopSearching(conn);
    this.where.get(conn)?.detach(conn); // leave any previous room
    this.where.delete(conn);
    this.where.set(conn, room);
    room.setSkin(seat, this.skinOf.get(conn) ?? null);
    room.attach(conn, seat);
  }
}
