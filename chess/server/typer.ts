// ─────────────────────────────────────────────────────────────────────────────
//  Peel Typer 1v1 races (the typing game on the portfolio site). No sockets in
//  here, like minesweeper.ts: a connection is anything with send(), so it can be
//  unit tested without a network.
//
//  The server picks each round's passage (typer-core.ts, the game's own rules)
//  and both players get it with the same countdown. They report how many letters
//  they have typed right; the server never believes more than a person can type
//  (MAX_CHARS_PER_SECOND since the round began), and whoever reaches the end
//  first by the server's clock wins the round. First to 2 rounds wins the match.
//
//  Casual matches are made by invite link (k-create / k-join). Rated matches are
//  made by matchmaking (k-queue, see matchmaking.ts) and change both players'
//  ratings (arcade-ratings.ts, pool 'typer') once the first passage was dealt.
//
//  Messages all start with "k-" (keys) so index.ts can tell them from the others.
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
import { MatchQueue, type QueueEntry } from './matchmaking';
import { type Identity, verifyTicket } from './tickets';
import { RACE_CHARS, passage } from './typer-core';

export type TyperPhase = 'waiting' | 'countdown' | 'playing' | 'between' | 'over';
export type Seat = 0 | 1;
export type TyperOverReason = 'finish' | 'left';
type Pair<T> = [T, T];

export type TyperClientMessage =
  | { type: 'k-create'; ticket?: string }
  | { type: 'k-join'; id: string; token?: string; ticket?: string }
  /** look for a rated opponent (signed-in players only) */
  | { type: 'k-queue'; ticket?: string; mobile?: boolean }
  | { type: 'k-unqueue' }
  /** how many letters of the round's passage are typed right */
  | { type: 'k-progress'; round: number; chars: number }
  | { type: 'k-rematch' }
  | { type: 'k-leave' };

export type TyperServerMessage =
  | {
      type: 'k-room';
      id: string;
      token: string;
      seat: Seat;
      phase: TyperPhase;
      rated: boolean;
      round: number;
      score: Pair<number>;
      names: Pair<string | null>;
      /** which seats hold the site's Owner (shown with a 👑) */
      owners: Pair<boolean>;
      connected: Pair<boolean>;
      ratings: Pair<ShownRating | null>;
    }
  | { type: 'k-presence'; names: Pair<string | null>; owners: Pair<boolean>; connected: Pair<boolean>; ratings: Pair<ShownRating | null> }
  /** still looking for a rated opponent; searching = players looking */
  | { type: 'k-queued'; searching: number }
  | { type: 'k-ratings'; change: [RatingChangeShown, RatingChangeShown] }
  /** a round: its passage, and when typing starts */
  | { type: 'k-start'; round: number; text: string; countdownMs: number; score: Pair<number> }
  /** both players' letters typed right, as the server counts them */
  | { type: 'k-pos'; round: number; pos: Pair<number> }
  | { type: 'k-round'; round: number; winner: Seat; ms: number; score: Pair<number> }
  | { type: 'k-over'; winner: Seat; reason: TyperOverReason; score: Pair<number> }
  | { type: 'k-rematch'; by: Seat }
  | { type: 'k-error'; message: string; fatal?: boolean };

export interface TyperConn {
  send(msg: TyperServerMessage): void;
}

interface SeatInfo {
  token: string;
  name: string;
  conns: Set<TyperConn>;
  who: Identity | null;
  rating: ShownRating | null;
}

export const TYPER_COUNTDOWN_MS = 3000;
export const ROUND_PAUSE_MS = 3000;
export const WINS_NEEDED = 2;
/** A player who stays disconnected this long during a match loses it. */
export const TYPER_FORFEIT_MS = 30_000;
export const TYPER_IDLE_MS = 30 * 60 * 1000;
/** Fair play: the most letters a second the server believes (about 300 words a minute). */
export const MAX_CHARS_PER_SECOND = 25;
/** Progress closer together than this isn't passed on to the other player (it still counts). */
export const POS_MIN_GAP_MS = 100;

const newId = (bytes: number) => randomBytes(bytes).toString('base64url');
const otherSeat = (s: Seat): Seat => (s === 0 ? 1 : 0);

/** A round's passage from a random seed. */
export const racePassage = (seed = randomBytes(4).readUInt32LE(0)) => passage(seed, RACE_CHARS);

export class TyperRoom {
  seats: Pair<SeatInfo | null> = [null, null];
  phase: TyperPhase = 'waiting';
  round = 0;
  score: Pair<number> = [0, 0];
  winner: Seat | null = null;
  lastActivity = Date.now();
  ratingDone: Promise<void> | null = null;
  text = '';
  pos: Pair<number> = [0, 0];
  private played = false;
  private playingAt = 0;
  private rematch: Pair<boolean> = [false, false];
  private posSentAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private forfeitTimers: Pair<ReturnType<typeof setTimeout> | null> = [null, null];

  constructor(
    readonly id: string,
    readonly rated = false,
    private store: ArcadeStore | null = null,
    readonly mobile = false,
    /** where passages come from (tests pass their own) */
    private makePassage: () => string = racePassage,
  ) {}

  addSeat(name: string, who: Identity | null = null, rating: ShownRating | null = null): { seat: Seat; token: string } | null {
    const seat: Seat | null = !this.seats[0] ? 0 : !this.seats[1] ? 1 : null;
    if (seat === null) return null;
    const token = newId(12);
    this.seats[seat] = { token, name, conns: new Set(), who, rating };
    return { seat, token };
  }

  seatOf(conn: TyperConn): Seat | null {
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
    return this.phase === 'countdown' || this.phase === 'playing' || this.phase === 'between';
  }

  attach(conn: TyperConn, seat: Seat, now = Date.now()): void {
    const info = this.seats[seat]!;
    const wasAway = info.conns.size === 0;
    info.conns.add(conn);
    this.lastActivity = now;
    const timer = this.forfeitTimers[seat];
    if (timer) clearTimeout(timer);
    this.forfeitTimers[seat] = null;
    conn.send({
      type: 'k-room',
      id: this.id,
      token: info.token,
      seat,
      phase: this.phase,
      rated: this.rated,
      round: this.round,
      score: [...this.score],
      names: this.names(),
      owners: this.owners(),
      connected: this.connected(),
      ratings: this.ratings(),
    });
    if (wasAway) this.broadcastPresence();
    if (this.phase === 'waiting' && this.seats[0] && this.seats[1]) {
      this.startRound(now);
      return;
    }
    // catch a returning player up on the round in progress
    if (this.phase === 'countdown' || this.phase === 'playing') {
      conn.send(this.startMessage(Math.max(0, this.playingAt - now)));
      conn.send({ type: 'k-pos', round: this.round, pos: [...this.pos] });
    }
  }

  detach(conn: TyperConn): void {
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

  ratings(): Pair<ShownRating | null> {
    return [this.seats[0]?.rating ?? null, this.seats[1]?.rating ?? null];
  }

  /** The most letters anyone can have typed `now`. */
  allowed(now: number): number {
    return Math.max(0, Math.floor(((now - this.playingAt) / 1000) * MAX_CHARS_PER_SECOND));
  }

  // ── actions (each returns an error message, or null) ──

  progress(seat: Seat, round: unknown, chars: unknown, now = Date.now()): string | null {
    if (round !== this.round) return null; // from a round that's over: ignore quietly
    if (this.phase === 'countdown' && now >= this.playingAt) this.phase = 'playing';
    if (this.phase !== 'playing') return null;
    if (typeof chars !== 'number' || !Number.isInteger(chars) || chars < 0 || chars > this.text.length) return 'Bad progress';
    // never further than a person could have typed by now
    this.pos[seat] = Math.min(chars, this.allowed(now));
    if (this.pos[seat] === this.text.length) {
      this.endRound(seat, now);
      return null;
    }
    if (now - this.posSentAt >= POS_MIN_GAP_MS) {
      this.posSentAt = now;
      this.broadcast({ type: 'k-pos', round: this.round, pos: [...this.pos] });
    }
    return null;
  }

  askRematch(seat: Seat, now = Date.now()): string | null {
    if (this.phase !== 'over') return 'The match isn’t over';
    this.rematch[seat] = true;
    if (this.rematch[0] && this.rematch[1]) {
      this.score = [0, 0];
      this.round = 0;
      this.played = false;
      this.startRound(now);
    } else this.sendTo(otherSeat(seat), { type: 'k-rematch', by: seat });
    return null;
  }

  leave(seat: Seat): void {
    if (this.active) this.finish(otherSeat(seat), 'left');
  }

  dispose(): void {
    this.clearTimer();
    for (const t of this.forfeitTimers) if (t) clearTimeout(t);
    this.forfeitTimers = [null, null];
  }

  // ── internals ──

  private startMessage(countdownMs: number): TyperServerMessage {
    return { type: 'k-start', round: this.round, text: this.text, countdownMs, score: [...this.score] };
  }

  private startRound(now = Date.now()): void {
    this.round += 1;
    this.phase = 'countdown';
    this.winner = null;
    this.rematch = [false, false];
    this.text = this.makePassage();
    this.pos = [0, 0];
    this.played = true;
    this.playingAt = now + TYPER_COUNTDOWN_MS;
    this.broadcast(this.startMessage(TYPER_COUNTDOWN_MS));
    this.setTimer(() => {
      if (this.phase === 'countdown') this.phase = 'playing';
    }, TYPER_COUNTDOWN_MS);
    for (const seat of [0, 1] as Seat[]) {
      if (this.seats[seat]?.conns.size === 0) this.startForfeitClock(seat);
    }
  }

  private endRound(winner: Seat, now: number): void {
    this.score[winner] += 1;
    this.broadcast({ type: 'k-pos', round: this.round, pos: [...this.pos] });
    if (this.score[winner] >= WINS_NEEDED) {
      this.finish(winner, 'finish');
      return;
    }
    this.phase = 'between';
    this.broadcast({ type: 'k-round', round: this.round, winner, ms: now - this.playingAt, score: [...this.score] });
    this.setTimer(() => {
      if (this.phase === 'between') this.startRound();
    }, ROUND_PAUSE_MS);
  }

  private finish(winner: Seat, reason: TyperOverReason): void {
    if (!this.active) return;
    this.phase = 'over';
    this.winner = winner;
    this.clearTimer();
    for (const t of this.forfeitTimers) if (t) clearTimeout(t);
    this.forfeitTimers = [null, null];
    this.broadcast({ type: 'k-over', winner, reason, score: [...this.score] });
    if (this.rated && this.played) this.ratingDone = this.rate(winner, reason);
  }

  private async rate(winner: Seat, reason: TyperOverReason): Promise<void> {
    const a = this.seats[0]?.who;
    const b = this.seats[1]?.who;
    if (!this.store || !a || !b || a.uid === b.uid) return;
    try {
      const { change, after } = await rateMatch(this.store, leagueId('typer', this.mobile), this.id, [a, b], winner, reason);
      this.seats[0]!.rating = shown(after[0]);
      this.seats[1]!.rating = shown(after[1]);
      this.broadcast({ type: 'k-ratings', change });
      this.broadcastPresence();
    } catch (err) {
      console.error(`Saving ratings for Peel Typer match ${this.id} failed`, err);
    }
  }

  private startForfeitClock(seat: Seat): void {
    if (this.forfeitTimers[seat]) return;
    this.forfeitTimers[seat] = setTimeout(() => {
      this.forfeitTimers[seat] = null;
      if (this.seats[seat]?.conns.size === 0) this.finish(otherSeat(seat), 'left');
    }, TYPER_FORFEIT_MS);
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

  private sendTo(seat: Seat, msg: TyperServerMessage): void {
    for (const conn of this.seats[seat]?.conns ?? []) conn.send(msg);
  }

  private broadcast(msg: TyperServerMessage): void {
    this.sendTo(0, msg);
    this.sendTo(1, msg);
  }

  private broadcastPresence(): void {
    this.broadcast({ type: 'k-presence', names: this.names(), owners: this.owners(), connected: this.connected(), ratings: this.ratings() });
  }
}

// ── Lobby: all Peel Typer rooms, and which room each connection is in ───────

export class TyperLobby {
  readonly rooms = new Map<string, TyperRoom>();
  private where = new Map<TyperConn, TyperRoom>();
  readonly queue: MatchQueue<TyperConn>;
  readonly mobileQueue: MatchQueue<TyperConn>;
  private searching = new Map<TyperConn, ShownRating | null>();

  constructor(
    private ticketSecret?: string,
    readonly store: ArcadeStore = memoryArcadeStore(),
    private makePassage: () => string = racePassage,
  ) {
    const queue = (mobile: boolean) =>
      new MatchQueue<TyperConn>(
        (a, b) => this.startRated(mobile, a, b),
        (entries) => {
          for (const e of entries) e.conn.send({ type: 'k-queued', searching: entries.length });
        },
      );
    this.queue = queue(false);
    this.mobileQueue = queue(true);
  }

  private async enqueue(conn: TyperConn, ticket: unknown, mobile: boolean): Promise<void> {
    const who = verifyTicket(ticket, this.ticketSecret);
    if (!who) return conn.send({ type: 'k-error', message: 'Sign in on the site to play rated races.', fatal: true });
    this.disconnect(conn);
    this.searching.set(conn, null);
    let rating = 800;
    try {
      const rec = await ratingOf(this.store, who.uid, leagueId('typer', mobile));
      rating = rec.r;
      if (!this.searching.has(conn)) return;
      this.searching.set(conn, shown(rec));
    } catch (err) {
      console.error('Loading a rating failed', err);
      if (!this.searching.has(conn)) return;
    }
    (mobile ? this.mobileQueue : this.queue).add({ conn, who, rating, since: Date.now() });
  }

  private newRoom(rated: boolean, mobile = false): TyperRoom {
    let id = newId(6);
    while (this.rooms.has(id)) id = newId(6);
    const room = new TyperRoom(id, rated, rated ? this.store : null, mobile, this.makePassage);
    this.rooms.set(id, room);
    return room;
  }

  private startRated(mobile: boolean, a: QueueEntry<TyperConn>, b: QueueEntry<TyperConn>): void {
    const room = this.newRoom(true, mobile);
    room.addSeat(a.who.name, a.who, this.searching.get(a.conn) ?? null);
    room.addSeat(b.who.name, b.who, this.searching.get(b.conn) ?? null);
    this.searching.delete(a.conn);
    this.searching.delete(b.conn);
    this.enter(a.conn, room, 0);
    this.enter(b.conn, room, 1);
  }

  private identity(ticket: unknown): Identity | null {
    return verifyTicket(ticket, this.ticketSecret);
  }

  handle(conn: TyperConn, msg: TyperClientMessage): void {
    switch (msg.type) {
      case 'k-queue':
        void this.enqueue(conn, msg.ticket, msg.mobile === true);
        return;
      case 'k-unqueue':
        this.stopSearching(conn);
        return;
      case 'k-create': {
        const room = this.newRoom(false);
        const who = this.identity(msg.ticket);
        const { seat } = room.addSeat(who?.name ?? 'Guest', who)!;
        this.enter(conn, room, seat);
        return;
      }
      case 'k-join': {
        const room = typeof msg.id === 'string' ? this.rooms.get(msg.id) : undefined;
        if (!room) return conn.send({ type: 'k-error', message: 'Race not found. Ask for a new link.', fatal: true });
        let seat = room.seatByToken(msg.token);
        if (seat === null) {
          const who = this.identity(msg.ticket);
          const taken = room.addSeat(who?.name ?? 'Guest', who);
          if (!taken) return conn.send({ type: 'k-error', message: 'This race already has two players.', fatal: true });
          seat = taken.seat;
        }
        this.enter(conn, room, seat);
        return;
      }
    }

    const room = this.where.get(conn);
    const seat = room?.seatOf(conn) ?? null;
    if (!room || seat === null) return conn.send({ type: 'k-error', message: 'Join a race first' });
    room.lastActivity = Date.now();

    let error: string | null = null;
    switch (msg.type) {
      case 'k-progress':
        error = room.progress(seat, msg.round, msg.chars);
        break;
      case 'k-rematch':
        error = room.askRematch(seat);
        break;
      case 'k-leave':
        room.leave(seat);
        this.disconnect(conn);
        if ((room.phase === 'waiting' || room.phase === 'over') && !room.hasConnections()) this.remove(room);
        break;
      default:
        error = 'Unknown message';
    }
    if (error) conn.send({ type: 'k-error', message: error });
  }

  disconnect(conn: TyperConn): void {
    this.stopSearching(conn);
    this.where.get(conn)?.detach(conn);
    this.where.delete(conn);
  }

  private stopSearching(conn: TyperConn): void {
    this.searching.delete(conn);
    this.queue.remove(conn);
    this.mobileQueue.remove(conn);
  }

  dispose(): void {
    this.queue.dispose();
    this.mobileQueue.dispose();
    for (const room of this.rooms.values()) room.dispose();
  }

  sweep(now = Date.now()): void {
    for (const room of this.rooms.values()) {
      if (!room.hasConnections() && now - room.lastActivity > TYPER_IDLE_MS) this.remove(room);
    }
  }

  private remove(room: TyperRoom): void {
    room.dispose();
    this.rooms.delete(room.id);
  }

  private enter(conn: TyperConn, room: TyperRoom, seat: Seat): void {
    this.stopSearching(conn);
    this.where.get(conn)?.detach(conn);
    this.where.delete(conn);
    this.where.set(conn, room);
    room.attach(conn, seat);
  }
}
