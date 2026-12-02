import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Game } from '../src/game';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { type Conn, IDLE_MS, Lobby } from './room';

/** A fake connection that records everything the server sends it. */
class FakeConn implements Conn {
  inbox: ServerMessage[] = [];
  send(msg: ServerMessage) {
    this.inbox.push(msg);
  }
  last<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }> {
    const found = this.inbox.filter((m) => m.type === type).at(-1);
    if (!found) throw new Error(`no "${type}" message; got ${this.inbox.map((m) => m.type).join(', ')}`);
    return found as Extract<ServerMessage, { type: T }>;
  }
  has(type: ServerMessage['type']) {
    return this.inbox.some((m) => m.type === type);
  }
}

const TC = { initialMs: 60_000, incrementMs: 2_000 };

function setup() {
  const lobby = new Lobby();
  const white = new FakeConn();
  const black = new FakeConn();
  lobby.handle(white, { type: 'create', tc: TC, color: 'w' });
  const { gameId, token: whiteToken } = white.last('state');
  lobby.handle(black, { type: 'join', gameId });
  const send = (conn: FakeConn, msg: ClientMessage) => lobby.handle(conn, msg);
  let ply = 0;
  const play = (...ucis: string[]) => {
    for (const uci of ucis) send(ply % 2 === 0 ? white : black, { type: 'move', uci, ply: ply++ });
  };
  return { lobby, white, black, gameId, whiteToken: whiteToken!, send, play };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('joining', () => {
  it('creator gets their color, joiner the other, third person spectates', () => {
    const { lobby, white, black, gameId } = setup();
    expect(white.last('state').you).toBe('w');
    expect(black.last('state').you).toBe('b');
    expect(black.last('state').token).toBeTruthy();

    const watcher = new FakeConn();
    lobby.handle(watcher, { type: 'join', gameId });
    expect(watcher.last('state').you).toBeNull();
    expect(watcher.last('state').token).toBeUndefined();
  });

  it('unknown game is a fatal error', () => {
    const conn = new FakeConn();
    new Lobby().handle(conn, { type: 'join', gameId: 'nope' });
    expect(conn.last('error')).toMatchObject({ message: 'Game not found', fatal: true });
  });

  it('rejects silly time controls', () => {
    const conn = new FakeConn();
    new Lobby().handle(conn, { type: 'create', tc: { initialMs: 1, incrementMs: 0 }, color: 'w' });
    expect(conn.last('error').message).toMatch(/time control/);
  });

  it('reconnecting with the token reclaims the seat', () => {
    const { lobby, white, black, gameId, whiteToken, play } = setup();
    play('e2e4');
    lobby.disconnect(white);
    expect(black.last('presence')).toEqual({ type: 'presence', color: 'w', connected: false });

    const again = new FakeConn();
    lobby.handle(again, { type: 'join', gameId, token: whiteToken });
    expect(again.last('state')).toMatchObject({ you: 'w', moves: ['e2e4'] });
    expect(black.last('presence')).toEqual({ type: 'presence', color: 'w', connected: true });
  });
});

describe('moves', () => {
  it('broadcasts legal moves to both players', () => {
    const { white, black, play } = setup();
    play('e2e4');
    expect(black.last('move')).toMatchObject({ uci: 'e2e4', ply: 0 });
    expect(white.last('move')).toMatchObject({ uci: 'e2e4', ply: 0 });
  });

  it('rejects illegal and out-of-turn moves, and resyncs the sender', () => {
    const { white, black, send } = setup();
    send(white, { type: 'move', uci: 'e2e5', ply: 0 });
    expect(white.last('error').message).toMatch(/Illegal/);
    send(black, { type: 'move', uci: 'e7e5', ply: 0 });
    expect(black.last('error').message).toMatch(/turn/);
    expect(black.has('move')).toBe(false);
    expect(black.last('state').moves).toEqual([]);
  });

  it("can't move before an opponent joins", () => {
    const lobby = new Lobby();
    const white = new FakeConn();
    lobby.handle(white, { type: 'create', tc: TC, color: 'w' });
    lobby.handle(white, { type: 'move', uci: 'e2e4', ply: 0 });
    expect(white.last('error').message).toMatch(/opponent/);
  });

  it('spectators cannot move', () => {
    const { lobby, gameId } = setup();
    const watcher = new FakeConn();
    lobby.handle(watcher, { type: 'join', gameId });
    lobby.handle(watcher, { type: 'move', uci: 'e2e4', ply: 0 });
    expect(watcher.last('error').message).toMatch(/Spectators/);
  });

  it('checkmate ends the game', () => {
    const { white, play } = setup();
    play('f2f3', 'e7e5', 'g2g4', 'd8h4');
    expect(white.last('over').result).toEqual({ winner: 'b', reason: 'checkmate' });
  });
});

describe('clocks', () => {
  it('first moves are free, then time is deducted and the increment added', () => {
    const { black, play } = setup();
    vi.advanceTimersByTime(10_000);
    play('e2e4');
    vi.advanceTimersByTime(10_000);
    play('e7e5');
    expect(black.last('move')).toMatchObject({ clocks: { w: 60_000, b: 60_000 }, running: 'w' });

    vi.advanceTimersByTime(5_000);
    play('g1f3');
    expect(black.last('move')).toMatchObject({ clocks: { w: 57_000, b: 60_000 }, running: 'b' });
  });

  it('running out of time loses', () => {
    const { white, play } = setup();
    play('e2e4', 'e7e5');
    vi.advanceTimersByTime(60_001);
    expect(white.last('over').result).toEqual({ winner: 'b', reason: 'timeout' });
    expect(white.last('over').clocks.w).toBe(0);
  });

  it('timing out against a lone king is a draw', () => {
    const lobby = new Lobby();
    const white = new FakeConn();
    const black = new FakeConn();
    lobby.handle(white, { type: 'create', tc: TC, color: 'w' });
    lobby.handle(black, { type: 'join', gameId: white.last('state').gameId });
    // Give the room a lone black king by reaching into the engine via a custom position.
    const room = [...lobby.rooms.values()][0] as any;
    room.engine = new Game('4k3/8/8/8/8/8/8/R3K3 w - - 0 1');
    lobby.handle(white, { type: 'move', uci: 'a1a2', ply: 0 });
    lobby.handle(black, { type: 'move', uci: 'e8d8', ply: 1 });
    vi.advanceTimersByTime(60_001);
    expect(white.last('over').result).toEqual({ winner: null, reason: 'timeout' });
  });
});

describe('resign, draws, rematch', () => {
  it('resigning loses', () => {
    const { white, black, send } = setup();
    send(black, { type: 'resign' });
    expect(white.last('over').result).toEqual({ winner: 'w', reason: 'resign' });
  });

  it('draw offer can be accepted', () => {
    const { white, black, send } = setup();
    send(white, { type: 'draw-offer' });
    expect(black.last('offer')).toEqual({ type: 'offer', kind: 'draw', by: 'w' });
    send(black, { type: 'draw-accept' });
    expect(white.last('over').result).toEqual({ winner: null, reason: 'agreed' });
  });

  it('moving instead of answering declines a draw offer', () => {
    const { white, black, send, play } = setup();
    play('e2e4');
    send(white, { type: 'draw-offer' });
    play('e7e5');
    expect(white.last('offer-cleared')).toEqual({ type: 'offer-cleared', kind: 'draw' });
    send(black, { type: 'draw-accept' });
    expect(black.last('error').message).toMatch(/no draw offer/);
  });

  it('rematch swaps colors', () => {
    const { lobby, white, black, send } = setup();
    send(white, { type: 'resign' });
    send(white, { type: 'rematch-offer' });
    expect(black.last('offer')).toEqual({ type: 'offer', kind: 'rematch', by: 'w' });
    send(black, { type: 'rematch-accept' });

    const forWhite = white.last('rematch');
    const forBlack = black.last('rematch');
    expect(forWhite.gameId).toBe(forBlack.gameId);

    const w2 = new FakeConn();
    lobby.handle(w2, { type: 'join', gameId: forWhite.gameId, token: forWhite.token });
    expect(w2.last('state').you).toBe('b');
    const b2 = new FakeConn();
    lobby.handle(b2, { type: 'join', gameId: forBlack.gameId, token: forBlack.token });
    expect(b2.last('state').you).toBe('w');
  });
});

describe('cleanup', () => {
  it('removes rooms nobody has used for an hour', () => {
    const { lobby, white, black } = setup();
    lobby.disconnect(white);
    lobby.disconnect(black);
    lobby.sweep(Date.now() + IDLE_MS - 1);
    expect(lobby.rooms.size).toBe(1);
    lobby.sweep(Date.now() + IDLE_MS + 1);
    expect(lobby.rooms.size).toBe(0);
  });
});
