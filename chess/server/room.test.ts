import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Game } from '../src/game';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { memoryStore } from './ratings';
import { ABORT_MS, type Conn, IDLE_MS, Lobby } from './room';
import { signTicket } from './tickets';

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

  it('a game action outside a game, and an unknown message, each say so', () => {
    const conn = new FakeConn();
    const lobby = new Lobby();
    lobby.handle(conn, { type: 'resign' });
    expect(conn.last('error').message).toBe('Not in a game');
    lobby.handle(conn, { type: 'nonsense' } as unknown as ClientMessage);
    expect(conn.last('error').message).toBe('Unknown message');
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
    const { white, black, send, play } = setup();
    play('e2e4', 'e7e5');
    send(black, { type: 'resign' });
    expect(white.last('over').result).toEqual({ winner: 'w', reason: 'resign' });
  });

  it('resigning before both sides have moved aborts the game', () => {
    const { white, send } = setup();
    send(white, { type: 'resign' });
    expect(white.last('over').result).toEqual({ winner: null, reason: 'aborted' });
  });

  it('a game is aborted if nobody makes the first move', () => {
    const { white, play } = setup();
    vi.advanceTimersByTime(ABORT_MS - 1);
    expect(white.has('over')).toBe(false);
    play('e2e4'); // white moved: now black has ABORT_MS
    vi.advanceTimersByTime(ABORT_MS + 1);
    expect(white.last('over').result).toEqual({ winner: null, reason: 'aborted' });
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

describe('rated games', () => {
  const SECRET = 'test-secret';
  const ticket = (uid: string, name: string) => signTicket(SECRET, { uid, name }, Date.now() / 1000 + 600);
  const BLITZ = { initialMs: 180_000, incrementMs: 2_000 };

  function ratedSetup() {
    const store = memoryStore();
    const lobby = new Lobby({ store, ticketSecret: SECRET });
    const alice = new FakeConn();
    const bob = new FakeConn();
    lobby.handle(alice, { type: 'create', tc: BLITZ, color: 'w', rated: true, ticket: ticket('ua', 'Alice') });
    const { gameId } = alice.last('state');
    lobby.handle(bob, { type: 'join', gameId, ticket: ticket('ub', 'Bob') });
    const room = lobby.rooms.get(gameId)!;
    let ply = 0;
    const play = (...ucis: string[]) => {
      for (const uci of ucis) lobby.handle(ply % 2 === 0 ? alice : bob, { type: 'move', uci, ply: ply++ });
    };
    return { store, lobby, alice, bob, gameId, room, play };
  }

  it('needs a valid ticket to create', () => {
    const lobby = new Lobby({ ticketSecret: SECRET });
    const c = new FakeConn();
    lobby.handle(c, { type: 'create', tc: BLITZ, color: 'w', rated: true });
    expect(c.last('error').message).toMatch(/Sign in/);
    lobby.handle(c, { type: 'create', tc: BLITZ, color: 'w', rated: true, ticket: 'forged.ticket' });
    expect(lobby.rooms.size).toBe(0);
  });

  it('is off when the server has no ticket secret', () => {
    const lobby = new Lobby();
    const c = new FakeConn();
    lobby.handle(c, { type: 'create', tc: BLITZ, color: 'w', rated: true, ticket: ticket('ua', 'Alice') });
    expect(c.last('error').message).toMatch(/aren't available/);
  });

  it('shows both players with their starting rating', async () => {
    const { bob } = ratedSetup();
    await vi.advanceTimersByTimeAsync(0);
    expect(bob.last('players').players).toEqual({
      w: { name: 'Alice', rating: 800, provisional: true, rank: null, placed: 0 },
      b: { name: 'Bob', rating: 800, provisional: true, rank: null, placed: 0 },
    });
    expect(bob.last('state')).toMatchObject({ rated: true });
  });

  it("shows the site's Owner with the owner flag", async () => {
    const lobby = new Lobby({ store: memoryStore(), ticketSecret: SECRET });
    const alice = new FakeConn();
    const bob = new FakeConn();
    const owner = signTicket(SECRET, { uid: 'ua', name: 'Alice', owner: true }, Date.now() / 1000 + 600);
    lobby.handle(alice, { type: 'create', tc: BLITZ, color: 'w', rated: true, ticket: owner });
    lobby.handle(bob, { type: 'join', gameId: alice.last('state').gameId, ticket: ticket('ub', 'Bob') });
    await vi.advanceTimersByTimeAsync(0);
    const { players } = bob.last('players');
    expect(players.w).toMatchObject({ name: 'Alice', owner: true });
    expect(players.b?.owner).toBeUndefined();
  });

  it('signed-out players and the same account can only watch', () => {
    const { lobby, gameId } = (() => {
      const lobby = new Lobby({ ticketSecret: SECRET });
      const alice = new FakeConn();
      lobby.handle(alice, { type: 'create', tc: BLITZ, color: 'w', rated: true, ticket: ticket('ua', 'Alice') });
      return { lobby, gameId: alice.last('state').gameId };
    })();
    const guest = new FakeConn();
    lobby.handle(guest, { type: 'join', gameId });
    expect(guest.last('state').you).toBeNull();
    expect(guest.last('error').message).toMatch(/Sign in/);

    const aliceAgain = new FakeConn();
    lobby.handle(aliceAgain, { type: 'join', gameId, ticket: ticket('ua', 'Alice') });
    expect(aliceAgain.last('state').you).toBeNull();
    expect(aliceAgain.last('error').message).toMatch(/your own game/);
  });

  it('a finished game updates both ratings and their history', async () => {
    const { store, alice, bob, room, play } = ratedSetup();
    play('f2f3', 'e7e5', 'g2g4', 'd8h4'); // Bob mates
    await room.ratingDone;
    const change = alice.last('ratings').change;
    expect(change.b.after).toBeGreaterThan(800);
    expect(change.w.after).toBeLessThan(800);
    expect(bob.last('ratings').change).toEqual(change);
    expect((await store.get('ub', 'blitz'))?.wins).toBe(1);
    expect(store.history.get('ua')?.[0]).toMatchObject({ result: 'loss', oppName: 'Bob', reason: 'checkmate', speed: 'blitz' });
    expect(room.snapshot('w').ratingChange).toEqual(change);
  });

  it('a phone player rated game goes to the phone league', async () => {
    const store = memoryStore();
    const lobby = new Lobby({ store, ticketSecret: SECRET });
    const alice = new FakeConn();
    const bob = new FakeConn();
    lobby.handle(alice, { type: 'create', tc: BLITZ, color: 'w', rated: true, ticket: ticket('ua', 'Alice'), mobile: true });
    const { gameId } = alice.last('state');
    lobby.handle(bob, { type: 'join', gameId, ticket: ticket('ub', 'Bob'), mobile: true });
    const room = lobby.rooms.get(gameId)!;
    expect(room.mixed).toBe(false);
    let ply = 0;
    for (const uci of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) lobby.handle(ply++ % 2 === 0 ? alice : bob, { type: 'move', uci, ply: ply - 1 });
    await room.ratingDone;
    expect(alice.last('ratings').change.w.placement).toBe(1);
    expect((await store.get('ub', 'blitz-mobile'))?.wins).toBe(1);
    expect(await store.get('ub', 'blitz')).toBeNull();
  });

  it('a phone player and a computer player play ranked, each in their own league', async () => {
    const store = memoryStore();
    const lobby = new Lobby({ store, ticketSecret: SECRET });
    const alice = new FakeConn();
    const bob = new FakeConn();
    lobby.handle(alice, { type: 'create', tc: BLITZ, color: 'w', rated: true, ticket: ticket('ua', 'Alice'), mobile: true });
    const { gameId } = alice.last('state');
    lobby.handle(bob, { type: 'join', gameId, ticket: ticket('ub', 'Bob') });
    const room = lobby.rooms.get(gameId)!;
    expect(room.mixed).toBe(false);
    expect(alice.has('mixed')).toBe(false);
    let ply = 0;
    for (const uci of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) lobby.handle(ply++ % 2 === 0 ? alice : bob, { type: 'move', uci, ply: ply - 1 });
    expect(room.result?.reason).toBe('checkmate');
    await room.ratingDone;
    expect((await store.get('ua', 'blitz-mobile'))?.losses).toBe(1); // Alice, on a phone
    expect((await store.get('ub', 'blitz'))?.wins).toBe(1); // Bob, on a computer
    expect(await store.get('ua', 'blitz')).toBeNull();
    expect(await store.get('ub', 'blitz-mobile')).toBeNull();
  });

  it('aborted and casual games are not rated', async () => {
    const { store, room, play } = ratedSetup();
    play('e2e4');
    vi.advanceTimersByTime(ABORT_MS + 1);
    expect(room.result?.reason).toBe('aborted');
    expect(room.ratingDone).toBeNull();
    expect(await store.get('ua', 'blitz')).toBeNull();

    const casualStore = memoryStore();
    const lobby = new Lobby({ store: casualStore, ticketSecret: SECRET });
    const a = new FakeConn();
    const b = new FakeConn();
    lobby.handle(a, { type: 'create', tc: BLITZ, color: 'w', ticket: ticket('ua', 'Alice') });
    lobby.handle(b, { type: 'join', gameId: a.last('state').gameId, ticket: ticket('ub', 'Bob') });
    const moves = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
    moves.forEach((uci, ply) => lobby.handle(ply % 2 ? b : a, { type: 'move', uci, ply }));
    expect(a.last('over').result.reason).toBe('checkmate');
    expect(casualStore.records.size).toBe(0);
    expect(a.last('state').players.w).toEqual({ name: 'Alice' }); // casual: name only
  });

  it('a rematch is rated too, with the same players', async () => {
    const { lobby, alice, bob, play } = ratedSetup();
    play('f2f3', 'e7e5', 'g2g4', 'd8h4');
    lobby.handle(alice, { type: 'rematch-offer' });
    lobby.handle(bob, { type: 'rematch-accept' });
    const next = lobby.rooms.get(alice.last('rematch').gameId)!;
    expect(next.rated).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(next.players()).toMatchObject({ w: { name: 'Bob' }, b: { name: 'Alice' } });
  });
});

describe('rated matchmaking', () => {
  const SECRET = 'test-secret';
  const ticket = (uid: string, name: string) => signTicket(SECRET, { uid, name }, Date.now() / 1000 + 600);
  const BLITZ = { initialMs: 180_000, incrementMs: 2_000 };
  const RAPID = { initialMs: 600_000, incrementMs: 0 };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('pairs two signed-in players with the same time control into a rated game', async () => {
    const lobby = new Lobby({ ticketSecret: SECRET });
    const alice = new FakeConn();
    const bob = new FakeConn();
    lobby.handle(alice, { type: 'find', tc: BLITZ, ticket: ticket('ua', 'Alice') });
    await vi.advanceTimersByTimeAsync(0);
    expect(alice.last('searching')).toEqual({ type: 'searching', count: 1 });
    lobby.handle(bob, { type: 'find', tc: BLITZ, ticket: ticket('ub', 'Bob') });
    await vi.advanceTimersByTimeAsync(0);
    const a = alice.last('state');
    const b = bob.last('state');
    expect(a.gameId).toBe(b.gameId);
    expect(a.rated).toBe(true);
    expect(a.tc).toEqual(BLITZ);
    expect(new Set([a.you, b.you])).toEqual(new Set(['w', 'b']));
    expect(a.token).toBeTruthy();
    expect(lobby.rooms.size).toBe(1);
  });

  it("doesn't pair different time controls or the same account", async () => {
    const lobby = new Lobby({ ticketSecret: SECRET });
    const conns = [new FakeConn(), new FakeConn(), new FakeConn()];
    lobby.handle(conns[0], { type: 'find', tc: BLITZ, ticket: ticket('ua', 'Alice') });
    lobby.handle(conns[1], { type: 'find', tc: RAPID, ticket: ticket('ub', 'Bob') });
    lobby.handle(conns[2], { type: 'find', tc: BLITZ, ticket: ticket('ua', 'Alice') });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(lobby.rooms.size).toBe(0);
    for (const c of conns) expect(c.has('state')).toBe(false);
  });

  it('pairs a phone with a computer: one queue, each rated in their own league', async () => {
    const store = memoryStore();
    const lobby = new Lobby({ store, ticketSecret: SECRET });
    const pc = new FakeConn();
    const phone = new FakeConn();
    lobby.handle(pc, { type: 'find', tc: BLITZ, ticket: ticket('ua', 'Alice') });
    lobby.handle(phone, { type: 'find', tc: BLITZ, ticket: ticket('uc', 'Cat'), mobile: true });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(lobby.rooms.size).toBe(1);
    expect(pc.has('state')).toBe(true);
    expect(phone.has('state')).toBe(true);
  });

  it('needs a ticket', async () => {
    const lobby = new Lobby({ ticketSecret: SECRET });
    const conn = new FakeConn();
    lobby.handle(conn, { type: 'find', tc: BLITZ });
    await vi.advanceTimersByTimeAsync(0);
    expect(conn.last('error').message).toMatch(/Sign in/);
  });

  it('cancelling or leaving takes you out of the search', async () => {
    const lobby = new Lobby({ ticketSecret: SECRET });
    const alice = new FakeConn();
    const bob = new FakeConn();
    const cat = new FakeConn();
    lobby.handle(alice, { type: 'find', tc: BLITZ, ticket: ticket('ua', 'Alice') });
    lobby.handle(bob, { type: 'find', tc: RAPID, ticket: ticket('ub', 'Bob') });
    await vi.advanceTimersByTimeAsync(0);
    lobby.handle(alice, { type: 'unfind' });
    lobby.disconnect(bob);
    lobby.handle(cat, { type: 'find', tc: BLITZ, ticket: ticket('uc', 'Cat') });
    const dan = new FakeConn();
    lobby.handle(dan, { type: 'find', tc: RAPID, ticket: ticket('ud', 'Dan') });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(lobby.rooms.size).toBe(0);
    expect(cat.last('searching').count).toBe(1);
  });
});
