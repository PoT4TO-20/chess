// ─────────────────────────────────────────────────────────────────────────────
//  Online game rooms. No sockets in here: a connection is anything with a
//  send() method, so this file can be unit tested without a network.
//
//  The server is the authority: it runs the real engine, validates every move,
//  keeps the clocks and decides when (and how) a game ends.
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
  ServerMessage,
  TimeControl,
} from '../src/net/protocol';
import type { Color } from '../src/types';

export interface Conn {
  send(msg: ServerMessage): void;
}

interface Seat {
  token: string;
  conns: Set<Conn>;
}

const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');
const newId = (bytes: number) => randomBytes(bytes).toString('base64url');

/** Rooms with nobody connected are removed after this long without activity. */
export const IDLE_MS = 60 * 60 * 1000;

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
  private offers: Partial<Record<OfferKind, Color>> = {};
  result: GameResult | null = null;
  lastActivity = Date.now();

  constructor(
    readonly id: string,
    readonly tc: TimeControl,
    private lobby: Lobby,
  ) {
    this.clocks = { w: tc.initialMs, b: tc.initialMs };
  }

  // ── Seats & connections ──────────────────────────────────────────────────

  /** Reserve a seat and return its token. */
  addSeat(color: Color): string {
    const token = newId(16);
    this.seats[color] = { token, conns: new Set() };
    return token;
  }

  colorOf(conn: Conn): Color | null {
    for (const c of ['w', 'b'] as Color[]) if (this.seats[c]?.conns.has(conn)) return c;
    return null;
  }

  hasConnections(): boolean {
    return this.spectators.size > 0 || (['w', 'b'] as Color[]).some((c) => (this.seats[c]?.conns.size ?? 0) > 0);
  }

  /**
   * Connect someone to this room. A matching token reclaims that seat (reconnect),
   * otherwise they take an empty seat, otherwise they watch.
   */
  attach(conn: Conn, token?: string): void {
    this.lastActivity = Date.now();
    let color = (['w', 'b'] as Color[]).find((c) => token && this.seats[c]?.token === token) ?? null;
    if (!color) {
      color = (['w', 'b'] as Color[]).find((c) => this.seats[c] === null) ?? null;
      if (color) this.addSeat(color);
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
    };
  }

  private broadcast(msg: ServerMessage): void {
    for (const c of ['w', 'b'] as Color[]) this.seats[c]?.conns.forEach((conn) => conn.send(msg));
    this.spectators.forEach((conn) => conn.send(msg));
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
    this.end({ winner: other(color), reason: 'resign' });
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

    // Same time control, colors swapped.
    const next = this.lobby.createRoom(this.tc);
    for (const old of ['w', 'b'] as Color[]) {
      const seat = this.seats[old];
      if (!seat) continue;
      const token = next.addSeat(other(old));
      seat.conns.forEach((conn) => conn.send({ type: 'rematch', gameId: next.id, token }));
    }
    return null;
  }

  private end(result: GameResult): void {
    this.clearTimer();
    if (this.running) this.clocks = this.currentClocks();
    this.running = null;
    this.result = result;
    if (this.offers.draw) {
      delete this.offers.draw;
      this.broadcast({ type: 'offer-cleared', kind: 'draw' });
    }
    this.lastActivity = Date.now();
    this.broadcast({ type: 'over', result, clocks: { ...this.clocks } });
  }

  dispose(): void {
    this.clearTimer();
  }
}

// ── Lobby: all rooms, and which room each connection is in ─────────────────

export class Lobby {
  readonly rooms = new Map<string, Room>();
  private where = new Map<Conn, Room>();

  createRoom(tc: TimeControl): Room {
    let id = newId(6);
    while (this.rooms.has(id)) id = newId(6);
    const room = new Room(id, tc, this);
    this.rooms.set(id, room);
    return room;
  }

  handle(conn: Conn, msg: ClientMessage): void {
    switch (msg.type) {
      case 'create': {
        const tc = validTimeControl(msg.tc);
        if (!tc) return conn.send({ type: 'error', message: 'Invalid time control' });
        const color: Color =
          msg.color === 'w' || msg.color === 'b' ? msg.color : Math.random() < 0.5 ? 'w' : 'b';
        const room = this.createRoom(tc);
        const token = room.addSeat(color);
        this.enter(conn, room, token);
        return;
      }
      case 'join': {
        const room = typeof msg.gameId === 'string' ? this.rooms.get(msg.gameId) : undefined;
        if (!room) return conn.send({ type: 'error', message: 'Game not found', fatal: true });
        this.enter(conn, room, typeof msg.token === 'string' ? msg.token : undefined);
        return;
      }
    }

    const room = this.where.get(conn);
    if (!room) return conn.send({ type: 'error', message: 'Join a game first' });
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

  disconnect(conn: Conn): void {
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

  private enter(conn: Conn, room: Room, token?: string): void {
    this.disconnect(conn); // leave any previous room
    this.where.set(conn, room);
    room.attach(conn, token);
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
