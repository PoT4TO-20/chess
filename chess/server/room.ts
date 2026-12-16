// ─────────────────────────────────────────────────────────────────────────────
//  Online game rooms. No sockets in here: a connection is anything with a
//  send() method, so this file can be unit tested without a network.
//
//  The server is the authority: it runs the real engine, validates every move,
//  keeps the clocks, decides when (and how) a game ends, and rates rated games.
// ─────────────────────────────────────────────────────────────────────────────

import { randomBytes } from 'node:crypto';
import { Game } from '../src/game';
import { findMove } from '../src/net/uci';
import type {
  ClientMessage,
  Clocks,
  GameResult,
  GameState,
  OfferKind,
  Players,
  RatingChange,
  ServerMessage,
  TimeControl,
} from '../src/net/protocol';
import type { Color } from '../src/types';
import {
  type HistoryEntry,
  type PlayerRecord,
  type RatingStore,
  type Speed,
  type ShownRating,
  changeShown,
  freshRecord,
  memoryStore,
  rateGame,
  shown,
  speedOf,
} from './ratings';
import { leagueId } from './leagues';
import { type Identity, verifyTicket } from './tickets';
import { MatchQueue, type QueueEntry } from './matchmaking';

export interface Conn {
  send(msg: ServerMessage): void;
}

interface Seat {
  token: string;
  conns: Set<Conn>;
  /** The signed-in player in this seat (from their ticket), if any. */
  who: Identity | null;
  /** Their rating in this game's speed, for display (rated games only). */
  rating: ShownRating | null;
  /** Playing on a phone: their ratings are the phone league's (blitz-mobile) */
  mobile: boolean;
}

const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');
const COLORS: Color[] = ['w', 'b'];
const newId = (bytes: number) => randomBytes(bytes).toString('base64url');

/** Rooms with nobody connected are removed after this long without activity. */
export const IDLE_MS = 60 * 60 * 1000;
/** Once both players are seated, each side must make its first move within this time. */
export const ABORT_MS = 30_000;

const MIN_INITIAL_MS = 15_000;
const MAX_INITIAL_MS = 3 * 60 * 60 * 1000;
const MAX_INCREMENT_MS = 180_000;

export class Room {
  private engine = new Game();
  private moves: string[] = [];
  private seats: Record<Color, Seat | null> = { w: null, b: null };
  private spectators = new Set<Conn>();
  private clocks: Clocks;
  private running: Color | null = null;
  private turnStartedAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private abortTimer: ReturnType<typeof setTimeout> | null = null;
  private offers: Partial<Record<OfferKind, Color>> = {};
  private ratingChange: RatingChange | null = null;
  readonly speed: Speed;
  /** the speed on the creator's kind of device (each player is rated in their own device's league) */
  readonly league: string;
  /** no longer used: a phone and a computer play ranked games together (kept for old clients) */
  mixed = false;
  result: GameResult | null = null;
  lastActivity = Date.now();
  /** Resolves when a finished rated game's ratings are saved (for tests). */
  ratingDone: Promise<void> | null = null;

  constructor(
    readonly id: string,
    readonly tc: TimeControl,
    private lobby: Lobby,
    readonly rated = false,
    readonly mobile = false,
  ) {
    this.clocks = { w: tc.initialMs, b: tc.initialMs };
    this.speed = speedOf(tc);
    this.league = leagueId(this.speed, mobile);
  }

  // ── Seats & connections ──────────────────────────────────────────────────

  /** Reserve a seat (optionally for a signed-in player) and return its token. */
  addSeat(color: Color, who: Identity | null = null, mobile = this.mobile): string {
    const token = newId(16);
    this.seats[color] = { token, conns: new Set(), who, rating: null, mobile };
    if (this.rated && who) void this.loadRating(color);
    this.armAbort();
    return token;
  }

  colorOf(conn: Conn): Color | null {
    for (const c of COLORS) if (this.seats[c]?.conns.has(conn)) return c;
    return null;
  }

  hasConnections(): boolean {
    return this.spectators.size > 0 || COLORS.some((c) => (this.seats[c]?.conns.size ?? 0) > 0);
  }

  /**
   * Connect someone to this room. A matching token reclaims that seat (reconnect),
   * otherwise they take an empty seat, otherwise they watch. Rated games only seat
   * signed-in players (`who`), and never the same account twice.
   */
  attach(conn: Conn, token?: string, who: Identity | null = null, mobile = false): void {
    this.lastActivity = Date.now();
    let color = COLORS.find((c) => token && this.seats[c]?.token === token) ?? null;
    if (!color) {
      const empty = COLORS.find((c) => this.seats[c] === null) ?? null;
      const taken = empty ? this.seats[other(empty)] : null;
      if (empty && this.rated && !who) {
        conn.send({ type: 'error', message: 'Sign in on the site to play rated games. You can watch this one.' });
      } else if (empty && this.rated && who && taken?.who?.uid === who.uid) {
        conn.send({ type: 'error', message: "That's your own game: send the link to someone else." });
      } else if (empty) {
        // a phone and a computer can meet: each is rated in their own device's league
        this.addSeat(empty, who, mobile);
        color = empty;
      }
    }

    if (color) {
      const seat = this.seats[color]!;
      const wasConnected = seat.conns.size > 0;
      seat.conns.add(conn);
      conn.send({ type: 'state', ...this.snapshot(color) });
      if (!wasConnected) this.broadcast({ type: 'presence', color, connected: true });
    } else {
      this.spectators.add(conn);
      conn.send({ type: 'state', ...this.snapshot(null) });
    }
  }

  detach(conn: Conn): void {
    this.lastActivity = Date.now();
    this.spectators.delete(conn);
    const color = this.colorOf(conn);
    if (!color) return;
    const seat = this.seats[color]!;
    seat.conns.delete(conn);
    if (seat.conns.size === 0) this.broadcast({ type: 'presence', color, connected: false });
  }

  players(): Players {
    const info = (seat: Seat | null) =>
      seat?.who
        ? {
            name: seat.who.name,
            ...(seat.who.owner ? { owner: true } : {}),
            ...(seat.rating
              ? { rating: seat.rating.r, provisional: seat.rating.provisional, rank: seat.rating.rank, placed: seat.rating.placed }
              : {}),
          }
        : null;
    return { w: info(this.seats.w), b: info(this.seats.b) };
  }

  snapshot(you: Color | null): GameState {
    return {
      gameId: this.id,
      you,
      token: you ? this.seats[you]!.token : undefined,
      tc: this.tc,
      moves: [...this.moves],
      clocks: this.currentClocks(),
      running: this.running,
      result: this.result,
      offers: { ...this.offers },
      seated: { w: this.seats.w !== null, b: this.seats.b !== null },
      connected: {
        w: (this.seats.w?.conns.size ?? 0) > 0,
        b: (this.seats.b?.conns.size ?? 0) > 0,
      },
      rated: this.rated,
      mixed: this.mixed,
      players: this.players(),
      ratingChange: this.ratingChange,
    };
  }

  private broadcast(msg: ServerMessage): void {
    for (const c of COLORS) this.seats[c]?.conns.forEach((conn) => conn.send(msg));
    this.spectators.forEach((conn) => conn.send(msg));
  }

  /** Look up a seated player's rating for display, then tell everyone. */
  private async loadRating(color: Color): Promise<void> {
    const seat = this.seats[color];
    if (!seat?.who) return;
    try {
      const rec = (await this.lobby.store.get(seat.who.uid, this.leagueOf(color))) ?? freshRecord();
      if (this.seats[color] !== seat) return;
      seat.rating = shown(rec);
      this.broadcast({ type: 'players', players: this.players() });
    } catch (err) {
      console.error('Loading a rating failed', err);
    }
  }

  // ── Clocks ───────────────────────────────────────────────────────────────

  /** Remaining time right now (the running side's clock is ticking down). */
  private currentClocks(): Clocks {
    const clocks = { ...this.clocks };
    if (this.running) clocks[this.running] = Math.max(0, clocks[this.running] - (Date.now() - this.turnStartedAt));
    return clocks;
  }

  private startClock(color: Color): void {
    this.running = color;
    this.turnStartedAt = Date.now();
    this.clearTimer();
    this.timer = setTimeout(() => this.flag(color), this.clocks[color]);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /**
   * Clocks don't run until both sides have moved, so a player who never makes a
   * first move would hang the game forever: abort it instead (no result, unrated).
   */
  private armAbort(): void {
    if (this.abortTimer) clearTimeout(this.abortTimer);
    this.abortTimer = null;
    if (this.result || this.moves.length >= 2 || !this.seats.w || !this.seats.b) return;
    this.abortTimer = setTimeout(() => {
      if (!this.result && this.moves.length < 2) this.end({ winner: null, reason: 'aborted' });
    }, ABORT_MS);
  }

  /** `color` ran out of time. They lose, unless the opponent has only a king left. */
  private flag(color: Color): void {
    if (this.result) return;
    this.clocks[color] = 0;
    this.running = null;
    const opponent = other(color);
    let opponentHasMaterial = false;
    for (let sq = 0; sq < 64; sq++) {
      const p = this.engine.pieceAt(sq);
      if (p && p.color === opponent && p.type !== 'k') opponentHasMaterial = true;
    }
    this.end({ winner: opponentHasMaterial ? opponent : null, reason: 'timeout' });
  }

  // ── Game actions ─────────────────────────────────────────────────────────

  /** Returns an error message, or null if the move was played. */
  move(color: Color, uci: string, ply: number): string | null {
    if (this.result) return 'The game is over';
    if (!this.seats.w || !this.seats.b) return 'Waiting for an opponent to join';
    if (this.engine.turn() !== color) return 'Not your turn';
    if (ply !== this.moves.length) return 'Out of sync';
    const move = findMove(this.engine, uci);
    if (!move) return `Illegal move: ${uci}`;

    const now = Date.now();
    if (this.running === color) {
      this.clocks[color] -= now - this.turnStartedAt;
      if (this.clocks[color] <= 0) {
        this.flag(color);
        return 'Out of time';
      }
      this.clocks[color] += this.tc.incrementMs;
    }
    this.running = null;
    this.clearTimer();

    this.engine.makeMove(move);
    this.moves.push(uci);
    this.lastActivity = now;
    this.armAbort(); // restarts for the other side's first move, or stops after two moves
    if (this.offers.draw && this.offers.draw !== color) {
      // Moving instead of answering declines the opponent's draw offer.
      delete this.offers.draw;
      this.broadcast({ type: 'offer-cleared', kind: 'draw' });
    }

    const status = this.engine.status();
    // Clocks only start once both sides have made their first move.
    if (status.kind === 'playing' && this.moves.length >= 2) this.startClock(this.engine.turn());

    this.broadcast({ type: 'move', uci, ply, clocks: this.currentClocks(), running: this.running });

    if (status.kind === 'checkmate') this.end({ winner: status.winner, reason: 'checkmate' });
    else if (status.kind === 'stalemate') this.end({ winner: null, reason: 'stalemate' });
    else if (status.kind === 'draw') this.end({ winner: null, reason: status.reason });
    return null;
  }

  resign(color: Color): string | null {
    if (this.result) return 'The game is over';
    // Resigning before both sides have moved just calls the game off.
    this.end(this.moves.length < 2 ? { winner: null, reason: 'aborted' } : { winner: other(color), reason: 'resign' });
    return null;
  }

  offerDraw(color: Color): string | null {
    if (this.result) return 'The game is over';
    if (this.offers.draw === other(color)) return this.acceptDraw(color);
    if (this.offers.draw === color) return null;
    this.offers.draw = color;
    this.broadcast({ type: 'offer', kind: 'draw', by: color });
    return null;
  }

  acceptDraw(color: Color): string | null {
    if (this.result) return 'The game is over';
    if (this.offers.draw !== other(color)) return 'There is no draw offer to accept';
    this.end({ winner: null, reason: 'agreed' });
    return null;
  }

  declineDraw(color: Color): string | null {
    if (this.offers.draw !== other(color)) return null;
    delete this.offers.draw;
    this.broadcast({ type: 'offer-cleared', kind: 'draw' });
    return null;
  }

  offerRematch(color: Color): string | null {
    if (!this.result) return 'The game is still going';
    if (this.offers.rematch === other(color)) return this.acceptRematch(color);
    if (this.offers.rematch === color) return null;
    this.offers.rematch = color;
    this.broadcast({ type: 'offer', kind: 'rematch', by: color });
    return null;
  }

  acceptRematch(color: Color): string | null {
    if (!this.result) return 'The game is still going';
    if (this.offers.rematch !== other(color)) return 'There is no rematch offer to accept';
    delete this.offers.rematch;

    // Same time control and rated/casual, same players, colors swapped.
    const next = this.lobby.createRoom(this.tc, this.rated, this.mobile);
    next.mixed = this.mixed;
    for (const old of COLORS) {
      const seat = this.seats[old];
      if (!seat) continue;
      const token = next.addSeat(other(old), seat.who, seat.mobile); // each keeps their device
      seat.conns.forEach((conn) => conn.send({ type: 'rematch', gameId: next.id, token }));
    }
    return null;
  }

  private end(result: GameResult): void {
    this.clearTimer();
    if (this.abortTimer) clearTimeout(this.abortTimer);
    this.abortTimer = null;
    if (this.running) this.clocks = this.currentClocks();
    this.running = null;
    this.result = result;
    if (this.offers.draw) {
      delete this.offers.draw;
      this.broadcast({ type: 'offer-cleared', kind: 'draw' });
    }
    this.lastActivity = Date.now();
    this.broadcast({ type: 'over', result, clocks: { ...this.clocks } });
    if (this.rated && !this.mixed && result.reason !== 'aborted' && this.moves.length >= 2) this.ratingDone = this.rate(result);
  }

  /** A player's league: this speed, on their kind of device. */
  private leagueOf(color: Color): string {
    return leagueId(this.speed, this.seats[color]?.mobile ?? this.mobile);
  }

  /** Update both players' ratings, save them with a history entry each, and announce the change. */
  private async rate(result: GameResult): Promise<void> {
    const w = this.seats.w?.who;
    const b = this.seats.b?.who;
    if (!w || !b || w.uid === b.uid) return;
    const store = this.lobby.store;
    try {
      const league = { w: this.leagueOf('w'), b: this.leagueOf('b') };
      const [recW, recB] = await Promise.all([store.get(w.uid, league.w), store.get(b.uid, league.b)]);
      const before = { w: recW ?? freshRecord(), b: recB ?? freshRecord() };
      const score = result.winner === 'w' ? 1 : result.winner === 'b' ? 0 : 0.5;
      const now = Date.now();
      const out = rateGame(before.w, before.b, score, now);
      const after: Record<Color, PlayerRecord> = { w: out.white, b: out.black };

      const entry = (color: Color): HistoryEntry => {
        const opp = color === 'w' ? b : w;
        return {
          at: now,
          speed: this.speed,
          league: league[color],
          gameId: this.id,
          color,
          oppUid: opp.uid,
          oppName: opp.name,
          result: result.winner === null ? 'draw' : result.winner === color ? 'win' : 'loss',
          reason: result.reason,
          before: Math.round(before[color].r),
          after: Math.round(after[color].r),
          tc: this.tc,
        };
      };
      await store.save(w.uid, league.w, after.w, entry('w'));
      await store.save(b.uid, league.b, after.b, entry('b'));

      this.ratingChange = { w: changeShown(before.w, after.w), b: changeShown(before.b, after.b) };
      for (const c of COLORS) {
        const seat = this.seats[c];
        if (seat) seat.rating = shown(after[c]);
      }
      this.broadcast({ type: 'ratings', change: this.ratingChange });
    } catch (err) {
      console.error(`Saving ratings for game ${this.id} failed`, err);
    }
  }

  dispose(): void {
    this.clearTimer();
    if (this.abortTimer) clearTimeout(this.abortTimer);
  }
}

// ── Lobby: all rooms, and which room each connection is in ─────────────────

export interface LobbyOptions {
  /** Where ratings live (default: memory, lost on restart). */
  store?: RatingStore;
  /** Shared with the website, to check chess tickets. Without it, rated games are off. */
  ticketSecret?: string;
}

/** The messages that act on the game you're in. */
const IN_GAME = new Set(['move', 'resign', 'draw-offer', 'draw-accept', 'draw-decline', 'rematch-offer', 'rematch-accept']);

export class Lobby {
  readonly rooms = new Map<string, Room>();
  private where = new Map<Conn, Room>();
  readonly store: RatingStore;
  private ticketSecret: string | undefined;
  /** rated matchmaking: one queue per time control ("60000+2000"), phones and computers together */
  private queues = new Map<string, MatchQueue<Conn>>();
  /** which queue each searching connection is in (also: a search still loading its rating) */
  private searching = new Map<Conn, string>();

  constructor(opts: LobbyOptions = {}) {
    this.store = opts.store ?? memoryStore();
    this.ticketSecret = opts.ticketSecret;
  }

  createRoom(tc: TimeControl, rated = false, mobile = false): Room {
    let id = newId(6);
    while (this.rooms.has(id)) id = newId(6);
    const room = new Room(id, tc, this, rated, mobile);
    this.rooms.set(id, room);
    return room;
  }

  handle(conn: Conn, msg: ClientMessage): void {
    switch (msg.type) {
      case 'create': {
        const tc = validTimeControl(msg.tc);
        if (!tc) return conn.send({ type: 'error', message: 'Invalid time control' });
        const who = verifyTicket(msg.ticket, this.ticketSecret);
        const rated = msg.rated === true;
        if (rated && !this.ticketSecret) return conn.send({ type: 'error', message: "Rated games aren't available right now." });
        if (rated && !who) return conn.send({ type: 'error', message: 'Sign in on the site to play rated games.' });
        const color: Color =
          msg.color === 'w' || msg.color === 'b' ? msg.color : Math.random() < 0.5 ? 'w' : 'b';
        const room = this.createRoom(tc, rated, msg.mobile === true);
        const token = room.addSeat(color, who);
        this.enter(conn, room, token, who);
        return;
      }
      case 'find':
        void this.find(conn, msg.tc, msg.ticket, msg.mobile === true);
        return;
      case 'unfind':
        this.unfind(conn);
        return;
      case 'join': {
        const room = typeof msg.gameId === 'string' ? this.rooms.get(msg.gameId) : undefined;
        if (!room) return conn.send({ type: 'error', message: 'Game not found', fatal: true });
        const who = verifyTicket(msg.ticket, this.ticketSecret);
        this.enter(conn, room, typeof msg.token === 'string' ? msg.token : undefined, who, msg.mobile === true);
        return;
      }
    }

    // a message this server doesn't know (a newer page than the server): say so, rather
    // than "not in a game"
    if (!IN_GAME.has(String(msg.type))) return conn.send({ type: 'error', message: 'Unknown message' });
    const room = this.where.get(conn);
    if (!room) return conn.send({ type: 'error', message: 'Not in a game' });
    const color = room.colorOf(conn);
    if (!color) return conn.send({ type: 'error', message: 'Spectators can only watch' });
    room.lastActivity = Date.now();

    let error: string | null = null;
    switch (msg.type) {
      case 'move':
        error = room.move(color, String(msg.uci), Number(msg.ply));
        // Resync the client so its board matches the server again.
        if (error) conn.send({ type: 'state', ...room.snapshot(color) });
        break;
      case 'resign':
        error = room.resign(color);
        break;
      case 'draw-offer':
        error = room.offerDraw(color);
        break;
      case 'draw-accept':
        error = room.acceptDraw(color);
        break;
      case 'draw-decline':
        error = room.declineDraw(color);
        break;
      case 'rematch-offer':
        error = room.offerRematch(color);
        break;
      case 'rematch-accept':
        error = room.acceptRematch(color);
        break;
      default:
        error = 'Unknown message';
    }
    if (error) conn.send({ type: 'error', message: error });
  }

  /** Look for a rated opponent with the same time control, on any kind of device. */
  private async find(conn: Conn, rawTc: unknown, ticket: unknown, mobile: boolean): Promise<void> {
    const tc = validTimeControl(rawTc);
    if (!tc) return conn.send({ type: 'error', message: 'Invalid time control' });
    if (!this.ticketSecret) return conn.send({ type: 'error', message: "Rated games aren't available right now." });
    const who = verifyTicket(ticket, this.ticketSecret);
    if (!who) return conn.send({ type: 'error', message: 'Sign in on the site to play rated games.' });
    this.disconnect(conn); // out of any room or other search
    const key = `${tc.initialMs}+${tc.incrementMs}`;
    this.searching.set(conn, key);
    let rating = 1500;
    try {
      const rec = (await this.store.get(who.uid, leagueId(speedOf(tc), mobile))) ?? freshRecord();
      rating = rec.r;
    } catch (err) {
      console.error('Loading a rating failed', err);
    }
    if (this.searching.get(conn) !== key) return; // cancelled meanwhile
    let queue = this.queues.get(key);
    if (!queue) {
      queue = new MatchQueue<Conn>(
        (a, b) => this.startRated(tc, a, b),
        (entries) => {
          for (const e of entries) e.conn.send({ type: 'searching', count: entries.length });
        },
      );
      this.queues.set(key, queue);
    }
    queue.add({ conn, who, rating, since: Date.now(), mobile });
  }

  private unfind(conn: Conn): void {
    const key = this.searching.get(conn);
    if (key === undefined) return;
    this.searching.delete(conn);
    this.queues.get(key)?.remove(conn);
  }

  /** Two players matched: a rated room with random colours, and both are in it. */
  private startRated(tc: TimeControl, a: QueueEntry<Conn>, b: QueueEntry<Conn>): void {
    this.searching.delete(a.conn);
    this.searching.delete(b.conn);
    const [w, bl] = Math.random() < 0.5 ? [a, b] : [b, a];
    const room = this.createRoom(tc, true, w.mobile === true);
    const wToken = room.addSeat('w', w.who, w.mobile === true);
    const bToken = room.addSeat('b', bl.who, bl.mobile === true);
    this.enter(w.conn, room, wToken, w.who, w.mobile === true);
    this.enter(bl.conn, room, bToken, bl.who, bl.mobile === true);
  }

  disconnect(conn: Conn): void {
    this.unfind(conn);
    this.where.get(conn)?.detach(conn);
    this.where.delete(conn);
  }

  /** Remove rooms nobody has been in for a while. */
  sweep(now = Date.now()): void {
    for (const [id, room] of this.rooms) {
      if (!room.hasConnections() && now - room.lastActivity > IDLE_MS) {
        room.dispose();
        this.rooms.delete(id);
      }
    }
  }

  private enter(conn: Conn, room: Room, token?: string, who: Identity | null = null, mobile = false): void {
    this.disconnect(conn); // leave any previous room
    this.where.set(conn, room);
    room.attach(conn, token, who, mobile);
  }
}

function validTimeControl(tc: unknown): TimeControl | null {
  if (!tc || typeof tc !== 'object') return null;
  const { initialMs, incrementMs } = tc as Record<string, unknown>;
  if (typeof initialMs !== 'number' || typeof incrementMs !== 'number') return null;
  if (!(initialMs >= MIN_INITIAL_MS && initialMs <= MAX_INITIAL_MS)) return null;
  if (!(incrementMs >= 0 && incrementMs <= MAX_INCREMENT_MS)) return null;
  return { initialMs: Math.round(initialMs), incrementMs: Math.round(incrementMs) };
}
