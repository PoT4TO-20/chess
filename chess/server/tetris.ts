// ─────────────────────────────────────────────────────────────────────────────
//  Tetris 1v1 rooms (for the Tetris game on the portfolio site). No sockets in
//  here, like room.ts: a connection is anything with send(), so it can be unit
//  tested without a network.
//
//  Each player runs their own game in the browser; the server pairs them up,
//  starts both at the same moment with the same piece seed, passes boards and
//  attacks between them and decides who won. Nothing is rated or saved, so it
//  trusts the clients' gameplay (with limits on what they can send).
//
//  Modes:  battle  clearing lines sends "garbage" rows to the opponent; last
//                  one standing wins
//          race    both play 40 lines; first to finish wins (topping out loses)
//
//  Casual matches are made by invite link (t-create / t-join). Rated matches are
//  made by matchmaking (t-queue, see matchmaking.ts) and change both players'
//  ratings (arcade-ratings.ts) once the match has really started.
//
//  Messages all start with "t-" so index.ts can tell them from chess messages.
// ─────────────────────────────────────────────────────────────────────────────

import { randomBytes } from 'node:crypto';
import {
  type ArcadeStore,
  leagueId,
  type Pool,
  type RatingChangeShown,
  type ShownRating,
  memoryArcadeStore,
  rateMatch,
  ratingOf,
  shown,
} from './arcade-ratings';
import { MatchQueue, type QueueEntry, cleanSkin } from './matchmaking';
import { type Identity, verifyTicket } from './tickets';

export type TetrisMode = 'battle' | 'race';
export type Phase = 'waiting' | 'countdown' | 'playing' | 'over';
export type Seat = 0 | 1;
export type OverReason = 'topout' | 'race' | 'left';

export type TetrisClientMessage =
  | { type: 't-create'; mode: TetrisMode; ticket?: string; skin?: string }
  | { type: 't-join'; id: string; token?: string; ticket?: string; skin?: string }
  /** look for a rated opponent (signed-in players only) */
  | { type: 't-queue'; mode: TetrisMode; ticket?: string; mobile?: boolean; skin?: string }
  | { type: 't-unqueue' }
  /** b: the board, 200 digits (row by row, 0 = empty); p: the falling piece's [row, col] cells */
  | { type: 't-board'; b: string; p?: [number, number][]; lines?: number; score?: number; pending?: number }
  | { type: 't-attack'; n: number }
  | { type: 't-lines'; n: number }
  | { type: 't-dead' }
  | { type: 't-rematch' }
  | { type: 't-leave' };

export type TetrisServerMessage =
  | {
      type: 't-room';
      id: string;
      token: string;
      seat: Seat;
      mode: TetrisMode;
      phase: Phase;
      rated: boolean;
      names: [string | null, string | null];
      connected: [boolean, boolean];
      ratings: [ShownRating | null, ShownRating | null];
      /** each seat's skin (null: classic) */
      skins: [string | null, string | null];
    }
  | {
      type: 't-presence';
      names: [string | null, string | null];
      connected: [boolean, boolean];
      ratings: [ShownRating | null, ShownRating | null];
      /** each seat's skin (null: classic) */
      skins: [string | null, string | null];
    }
  /** still looking for a rated opponent; searching = players looking in this mode */
  | { type: 't-queued'; mode: TetrisMode; searching: number }
  /** a rated match was scored: each seat's change */
  | { type: 't-ratings'; change: [RatingChangeShown, RatingChangeShown] }
  | { type: 't-start'; seed: number; countdownMs: number; round: number }
  | { type: 't-opp'; b: string; p: [number, number][]; lines: number; score: number; pending: number }
  | { type: 't-garbage'; n: number; hole: number }
  | { type: 't-over'; winner: Seat; reason: OverReason }
  | { type: 't-rematch'; by: Seat }
  | { type: 't-error'; message: string; fatal?: boolean };

export interface TetrisConn {
  send(msg: TetrisServerMessage): void;
}

interface SeatInfo {
  token: string;
  name: string;
  conns: Set<TetrisConn>;
  /** rated matches: the signed-in player and their rating in this mode */
  who: Identity | null;
  rating: ShownRating | null;
  /** the skin they play in, shown to the other player */
  skin: string | null;
}

export const poolOf = (mode: TetrisMode): Pool => (mode === 'battle' ? 'tetris-battle' : 'tetris-race');
/** Rated matches are played in leagues: phone players only meet phone players. */
type QueueKey = TetrisMode | `${TetrisMode}-mobile`;
const QUEUE_KEYS: QueueKey[] = ['battle', 'race', 'battle-mobile', 'race-mobile'];

const newId = (bytes: number) => randomBytes(bytes).toString('base64url');
const otherSeat = (s: Seat): Seat => (s === 0 ? 1 : 0);
const int = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null;

export const COUNTDOWN_MS = 3000;
/** A player who stays disconnected this long during a match loses it. */
export const FORFEIT_MS = 30_000;
/** Rooms with nobody connected are removed after this long without activity. */
export const TETRIS_IDLE_MS = 30 * 60 * 1000;
export const RACE_LINES = 40;
/** Fair play: no one clears 40 lines faster than this (the world record is about 14 s), so an earlier claim is ignored. */
export const MIN_RACE_MS = 12_000;
/** Fair play: garbage a seat may send, per line it has cleared, plus a little slack (the board report can trail the attack). */
export const ATTACK_PER_LINE = 10;
export const ATTACK_SLACK = 12;
export const MAX_ATTACK = 12;
/** Board updates closer together than this are dropped (about 20 a second at most). */
export const BOARD_MIN_GAP_MS = 45;
const COLS = 10;
const ROWS = 20;
const BOARD_RE = new RegExp(`^[0-8]{${COLS * ROWS}}$`);

export class TetrisRoom {
  seats: [SeatInfo | null, SeatInfo | null] = [null, null];
  phase: Phase = 'waiting';
  seed = 0;
  round = 0;
  winner: Seat | null = null;
  lastActivity = Date.now();
  /** Resolves when a finished rated match's ratings are saved (for tests). */
  ratingDone: Promise<void> | null = null;
  /** this round got past the countdown (a rated round only counts then) */
  private played = false;
  private rematch: [boolean, boolean] = [false, false];
  private lastBoardAt: [number, number] = [0, 0];
  /** fair play: when the round's play began, each seat's cleared lines (as reported) and garbage sent */
  private playingAt = 0;
  private linesSeen: [number, number] = [0, 0];
  private attackSent: [number, number] = [0, 0];
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private forfeitTimers: [ReturnType<typeof setTimeout> | null, ReturnType<typeof setTimeout> | null] = [null, null];

  constructor(
    readonly id: string,
    readonly mode: TetrisMode,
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

  seatOf(conn: TetrisConn): Seat | null {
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

  attach(conn: TetrisConn, seat: Seat): void {
    const info = this.seats[seat]!;
    const wasAway = info.conns.size === 0;
    info.conns.add(conn);
    this.lastActivity = Date.now();
    const timer = this.forfeitTimers[seat];
    if (timer) clearTimeout(timer);
    this.forfeitTimers[seat] = null;
    conn.send({
      type: 't-room',
      id: this.id,
      token: info.token,
      seat,
      mode: this.mode,
      phase: this.phase,
      rated: this.rated,
      names: this.names(),
      connected: this.connected(),
      ratings: this.ratings(),
      skins: this.skins(),
    });
    if (wasAway) this.broadcastPresence();
    // both seats taken for the first time: start the first round
    if (this.phase === 'waiting' && this.seats[0] && this.seats[1]) this.start();
  }

  detach(conn: TetrisConn): void {
    const seat = this.seatOf(conn);
    if (seat === null) return;
    const info = this.seats[seat]!;
    info.conns.delete(conn);
    this.lastActivity = Date.now();
    if (info.conns.size > 0) return;
    this.broadcastPresence();
    if (this.phase === 'countdown' || this.phase === 'playing') {
      this.forfeitTimers[seat] = setTimeout(() => {
        this.forfeitTimers[seat] = null;
        if (this.seats[seat]?.conns.size === 0) this.finish(otherSeat(seat), 'left');
      }, FORFEIT_MS);
    }
  }

  hasConnections(): boolean {
    return Boolean(this.seats[0]?.conns.size || this.seats[1]?.conns.size);
  }

  names(): [string | null, string | null] {
    return [this.seats[0]?.name ?? null, this.seats[1]?.name ?? null];
  }

  connected(): [boolean, boolean] {
    return [Boolean(this.seats[0]?.conns.size), Boolean(this.seats[1]?.conns.size)];
  }

  skins(): [string | null, string | null] {
    return [this.seats[0]?.skin ?? null, this.seats[1]?.skin ?? null];
  }

  /** the skin a seat's player uses (from their latest connection) */
  setSkin(seat: Seat, skin: string | null): void {
    const info = this.seats[seat];
    if (info && skin) info.skin = skin;
  }

  ratings(): [ShownRating | null, ShownRating | null] {
    return [this.seats[0]?.rating ?? null, this.seats[1]?.rating ?? null];
  }

  // ── actions (each returns an error message, or null) ──

  board(seat: Seat, msg: Extract<TetrisClientMessage, { type: 't-board' }>, now = Date.now()): string | null {
    if (this.phase !== 'playing' && this.phase !== 'over') return null; // stale update: ignore quietly
    if (now - this.lastBoardAt[seat] < BOARD_MIN_GAP_MS) return null;
    if (typeof msg.b !== 'string' || !BOARD_RE.test(msg.b)) return 'Bad board';
    const cells: [number, number][] = [];
    if (Array.isArray(msg.p)) {
      for (const cell of msg.p.slice(0, 4)) {
        const r = Array.isArray(cell) ? int(cell[0], -4, ROWS - 1) : null;
        const c = Array.isArray(cell) ? int(cell[1], 0, COLS - 1) : null;
        if (r !== null && c !== null) cells.push([r, c]);
      }
    }
    this.lastBoardAt[seat] = now;
    this.noteLines(seat, msg.lines);
    this.sendTo(otherSeat(seat), {
      type: 't-opp',
      b: msg.b,
      p: cells,
      lines: int(msg.lines, 0, 100_000) ?? 0,
      score: int(msg.score, 0, 100_000_000) ?? 0,
      pending: int(msg.pending, 0, 999) ?? 0,
    });
    return null;
  }

  attack(seat: Seat, n: unknown): string | null {
    if (this.mode !== 'battle') return 'No attacks in a race';
    if (this.phase !== 'playing') return null;
    const lines = int(n, 1, MAX_ATTACK);
    if (lines === null) return 'Bad attack';
    // fair play: garbage has to come from cleared lines; more than that is dropped quietly
    if (this.attackSent[seat] + lines > this.linesSeen[seat] * ATTACK_PER_LINE + ATTACK_SLACK) return null;
    this.attackSent[seat] += lines;
    this.sendTo(otherSeat(seat), { type: 't-garbage', n: lines, hole: Math.floor(Math.random() * COLS) });
    return null;
  }

  lines(seat: Seat, n: unknown, now = Date.now()): string | null {
    if (this.phase !== 'playing') return null;
    const count = int(n, 0, 100_000);
    if (count === null) return 'Bad line count';
    this.noteLines(seat, count);
    // fair play: a finish faster than anyone can play is ignored
    if (this.mode === 'race' && count >= RACE_LINES && now - this.playingAt >= MIN_RACE_MS) this.finish(seat, 'race');
    return null;
  }

  /** the most lines a seat has reported (boards and line counts) */
  private noteLines(seat: Seat, n: unknown): void {
    const count = int(n, 0, 100_000);
    if (count !== null && count > this.linesSeen[seat]) this.linesSeen[seat] = count;
  }

  dead(seat: Seat): string | null {
    if (this.phase === 'playing' || this.phase === 'countdown') this.finish(otherSeat(seat), 'topout');
    return null;
  }

  askRematch(seat: Seat): string | null {
    if (this.phase !== 'over') return 'The match isn’t over';
    this.rematch[seat] = true;
    if (this.rematch[0] && this.rematch[1]) this.start();
    else this.sendTo(otherSeat(seat), { type: 't-rematch', by: seat });
    return null;
  }

  /** Leaving during a match loses it. */
  leave(seat: Seat): void {
    if (this.phase === 'playing' || this.phase === 'countdown') this.finish(otherSeat(seat), 'left');
  }

  dispose(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    for (const t of this.forfeitTimers) if (t) clearTimeout(t);
    this.startTimer = null;
    this.forfeitTimers = [null, null];
  }

  // ── internals ──

  private start(): void {
    this.round += 1;
    this.seed = Math.floor(Math.random() * 0x7fffffff);
    this.phase = 'countdown';
    this.winner = null;
    this.rematch = [false, false];
    this.lastBoardAt = [0, 0];
    this.linesSeen = [0, 0];
    this.attackSent = [0, 0];
    this.played = false;
    this.broadcast({ type: 't-start', seed: this.seed, countdownMs: COUNTDOWN_MS, round: this.round });
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      if (this.phase === 'countdown') {
        this.phase = 'playing';
        this.playingAt = Date.now();
        this.played = true;
      }
    }, COUNTDOWN_MS);
    // someone already gone when the round starts: their clock to come back runs now
    for (const seat of [0, 1] as Seat[]) {
      if (this.seats[seat]?.conns.size === 0 && !this.forfeitTimers[seat]) {
        this.forfeitTimers[seat] = setTimeout(() => {
          this.forfeitTimers[seat] = null;
          if (this.seats[seat]?.conns.size === 0) this.finish(otherSeat(seat), 'left');
        }, FORFEIT_MS);
      }
    }
  }

  private finish(winner: Seat, reason: OverReason): void {
    if (this.phase === 'over' || this.phase === 'waiting') return;
    this.phase = 'over';
    this.winner = winner;
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    for (const t of this.forfeitTimers) if (t) clearTimeout(t);
    this.forfeitTimers = [null, null];
    this.broadcast({ type: 't-over', winner, reason });
    if (this.rated && this.played) this.ratingDone = this.rate(winner, reason);
  }

  /** Rate the match, save both players and tell them. */
  private async rate(winner: Seat, reason: OverReason): Promise<void> {
    const a = this.seats[0]?.who;
    const b = this.seats[1]?.who;
    if (!this.store || !a || !b || a.uid === b.uid) return;
    try {
      const { change, after } = await rateMatch(this.store, leagueId(poolOf(this.mode), this.mobile), this.id, [a, b], winner, reason);
      this.seats[0]!.rating = shown(after[0]);
      this.seats[1]!.rating = shown(after[1]);
      this.broadcast({ type: 't-ratings', change });
      this.broadcastPresence();
    } catch (err) {
      console.error(`Saving ratings for Tetris match ${this.id} failed`, err);
    }
  }

  private sendTo(seat: Seat, msg: TetrisServerMessage): void {
    for (const conn of this.seats[seat]?.conns ?? []) conn.send(msg);
  }

  private broadcast(msg: TetrisServerMessage): void {
    this.sendTo(0, msg);
    this.sendTo(1, msg);
  }

  private broadcastPresence(): void {
    this.broadcast({ type: 't-presence', names: this.names(), connected: this.connected(), ratings: this.ratings(), skins: this.skins() });
  }
}

// ── Lobby: all Tetris rooms, and which room each connection is in ───────────

export class TetrisLobby {
  readonly rooms = new Map<string, TetrisRoom>();
  private where = new Map<TetrisConn, TetrisRoom>();
  /** the skin each connection reported (create / join / queue): the other player sees it */
  private skinOf = new WeakMap<TetrisConn, string>();
  readonly queues: Record<QueueKey, MatchQueue<TetrisConn>>;
  /** what each searching player's rating looks like (shown in the match) */
  private searching = new Map<TetrisConn, { key: QueueKey; rating: ShownRating | null }>();

  constructor(
    private ticketSecret?: string,
    readonly store: ArcadeStore = memoryArcadeStore(),
  ) {
    const queue = (mode: TetrisMode, mobile: boolean) =>
      new MatchQueue<TetrisConn>(
        (a, b) => this.startRated(mode, mobile, a, b),
        (entries) => {
          for (const e of entries) e.conn.send({ type: 't-queued', mode, searching: entries.length });
        },
      );
    this.queues = {
      battle: queue('battle', false),
      race: queue('race', false),
      'battle-mobile': queue('battle', true),
      'race-mobile': queue('race', true),
    };
  }

  private who(ticket: unknown): Identity | null {
    return verifyTicket(ticket, this.ticketSecret);
  }

  /** Look for a rated opponent. */
  private async enqueue(conn: TetrisConn, mode: TetrisMode, ticket: unknown, mobile: boolean): Promise<void> {
    if (mode !== 'battle' && mode !== 'race') return conn.send({ type: 't-error', message: 'Unknown mode' });
    const who = this.who(ticket);
    if (!who) return conn.send({ type: 't-error', message: 'Sign in on the site to play rated games.', fatal: true });
    this.disconnect(conn); // out of any room or other search
    const key: QueueKey = mobile ? `${mode}-mobile` : mode;
    this.searching.set(conn, { key, rating: null });
    let rating = 800;
    try {
      const rec = await ratingOf(this.store, who.uid, leagueId(poolOf(mode), mobile));
      rating = rec.r;
      const wanted = this.searching.get(conn);
      if (wanted?.key !== key) return; // cancelled meanwhile
      wanted.rating = shown(rec);
    } catch (err) {
      console.error('Loading a rating failed', err);
      if (this.searching.get(conn)?.key !== key) return;
    }
    this.queues[key].add({ conn, who, rating, since: Date.now() });
  }

  private startRated(mode: TetrisMode, mobile: boolean, a: QueueEntry<TetrisConn>, b: QueueEntry<TetrisConn>): void {
    let id = newId(6);
    while (this.rooms.has(id)) id = newId(6);
    const room = new TetrisRoom(id, mode, true, this.store, mobile);
    this.rooms.set(id, room);
    room.addSeat(a.who.name, a.who, this.searching.get(a.conn)?.rating ?? null);
    room.addSeat(b.who.name, b.who, this.searching.get(b.conn)?.rating ?? null);
    this.searching.delete(a.conn);
    this.searching.delete(b.conn);
    this.enter(a.conn, room, 0);
    this.enter(b.conn, room, 1);
  }

  private nameFrom(ticket: unknown): string {
    const who: Identity | null = verifyTicket(ticket, this.ticketSecret);
    return who?.name ?? 'Guest';
  }

  handle(conn: TetrisConn, msg: TetrisClientMessage): void {
    if ('skin' in msg) {
      const skin = cleanSkin(msg.skin);
      if (skin) this.skinOf.set(conn, skin);
    }
    switch (msg.type) {
      case 't-queue':
        void this.enqueue(conn, msg.mode, msg.ticket, msg.mobile === true);
        return;
      case 't-unqueue':
        this.stopSearching(conn);
        return;
      case 't-create': {
        if (msg.mode !== 'battle' && msg.mode !== 'race') return conn.send({ type: 't-error', message: 'Unknown mode' });
        let id = newId(6);
        while (this.rooms.has(id)) id = newId(6);
        const room = new TetrisRoom(id, msg.mode);
        this.rooms.set(id, room);
        const { seat } = room.addSeat(this.nameFrom(msg.ticket))!;
        this.enter(conn, room, seat);
        return;
      }
      case 't-join': {
        const room = typeof msg.id === 'string' ? this.rooms.get(msg.id) : undefined;
        if (!room) return conn.send({ type: 't-error', message: 'Match not found', fatal: true });
        let seat = room.seatByToken(msg.token);
        if (seat === null) {
          const taken = room.addSeat(this.nameFrom(msg.ticket));
          if (!taken) return conn.send({ type: 't-error', message: 'This match already has two players', fatal: true });
          seat = taken.seat;
        }
        this.enter(conn, room, seat);
        return;
      }
    }

    const room = this.where.get(conn);
    const seat = room?.seatOf(conn) ?? null;
    if (!room || seat === null) return conn.send({ type: 't-error', message: 'Join a match first' });
    room.lastActivity = Date.now();

    let error: string | null = null;
    switch (msg.type) {
      case 't-board':
        error = room.board(seat, msg);
        break;
      case 't-attack':
        error = room.attack(seat, msg.n);
        break;
      case 't-lines':
        error = room.lines(seat, msg.n);
        break;
      case 't-dead':
        error = room.dead(seat);
        break;
      case 't-rematch':
        error = room.askRematch(seat);
        break;
      case 't-leave':
        room.leave(seat);
        this.disconnect(conn);
        if (room.phase === 'waiting' && !room.hasConnections()) this.remove(room);
        break;
      default:
        error = 'Unknown message';
    }
    if (error) conn.send({ type: 't-error', message: error });
  }

  disconnect(conn: TetrisConn): void {
    this.stopSearching(conn);
    this.where.get(conn)?.detach(conn);
    this.where.delete(conn);
  }

  private stopSearching(conn: TetrisConn): void {
    this.searching.delete(conn);
    for (const key of QUEUE_KEYS) this.queues[key].remove(conn);
  }

  dispose(): void {
    for (const key of QUEUE_KEYS) this.queues[key].dispose();
    for (const room of this.rooms.values()) room.dispose();
  }

  /** Remove rooms nobody has been in for a while. */
  sweep(now = Date.now()): void {
    for (const room of this.rooms.values()) {
      if (!room.hasConnections() && now - room.lastActivity > TETRIS_IDLE_MS) this.remove(room);
    }
  }

  private remove(room: TetrisRoom): void {
    room.dispose();
    this.rooms.delete(room.id);
  }

  private enter(conn: TetrisConn, room: TetrisRoom, seat: Seat): void {
    this.stopSearching(conn);
    this.where.get(conn)?.detach(conn); // leave any previous room
    this.where.delete(conn);
    this.where.set(conn, room);
    room.setSkin(seat, this.skinOf.get(conn) ?? null);
    room.attach(conn, seat);
  }
}
