import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ATTACK_SLACK,
  BOARD_MIN_GAP_MS,
  MIN_RACE_MS,
  COUNTDOWN_MS,
  FORFEIT_MS,
  TETRIS_IDLE_MS,
  type TetrisClientMessage,
  type TetrisConn,
  TetrisLobby,
  type TetrisMode,
  type TetrisServerMessage,
} from './tetris';
import { signTicket } from './tickets';

class FakeConn implements TetrisConn {
  inbox: TetrisServerMessage[] = [];
  send(msg: TetrisServerMessage) {
    this.inbox.push(msg);
  }
  all<T extends TetrisServerMessage['type']>(type: T) {
    return this.inbox.filter((m) => m.type === type) as Extract<TetrisServerMessage, { type: T }>[];
  }
  last<T extends TetrisServerMessage['type']>(type: T) {
    const found = this.all(type).at(-1);
    if (!found) throw new Error(`no "${type}" message; got ${this.inbox.map((m) => m.type).join(', ')}`);
    return found;
  }
  has(type: TetrisServerMessage['type']) {
    return this.inbox.some((m) => m.type === type);
  }
}

const EMPTY = '0'.repeat(200);

function setup(mode: TetrisMode = 'battle', lobby = new TetrisLobby()) {
  const a = new FakeConn();
  const b = new FakeConn();
  const send = (conn: FakeConn, msg: TetrisClientMessage) => lobby.handle(conn, msg);
  send(a, { type: 't-create', mode });
  const { id, token } = a.last('t-room');
  send(b, { type: 't-join', id });
  const play = () => vi.advanceTimersByTime(COUNTDOWN_MS)
  return { lobby, a, b, id, token, send, play };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Tetris 1v1 rooms', () => {
  it('seats two players and starts both with the same seed', () => {
    const { a, b, id } = setup();
    expect(a.last('t-room')).toMatchObject({ id, seat: 0, mode: 'battle', phase: 'waiting' });
    expect(b.last('t-room')).toMatchObject({ id, seat: 1, phase: 'waiting' });
    const sa = a.last('t-start');
    const sb = b.last('t-start');
    expect(sa.seed).toBe(sb.seed);
    expect(sa).toMatchObject({ countdownMs: COUNTDOWN_MS, round: 1 });
    expect(a.last('t-presence').names).toEqual(['Guest', 'Guest']);
  });

  it("shows each player the other's skin (an unsafe name is dropped)", () => {
    const lobby = new TetrisLobby();
    const a = new FakeConn();
    const b = new FakeConn();
    lobby.handle(a, { type: 't-create', mode: 'battle', skin: 'neon' });
    const { id } = a.last('t-room');
    lobby.handle(b, { type: 't-join', id, skin: '<b>bad</b>' });
    expect(b.last('t-room').skins).toEqual(['neon', null]);
    expect(a.last('t-presence').skins).toEqual(['neon', null]);
  });

  it('uses the signed-in names from tickets', () => {
    const lobby = new TetrisLobby('secret');
    const ticket = signTicket('secret', { uid: 'u1', name: 'Potato' }, Date.now() / 1000 + 60);
    const a = new FakeConn();
    lobby.handle(a, { type: 't-create', mode: 'race', ticket });
    expect(a.last('t-room').names).toEqual(['Potato', null]);
    const b = new FakeConn();
    lobby.handle(b, { type: 't-join', id: a.last('t-room').id, ticket: 'forged.ticket' });
    expect(b.last('t-room').names).toEqual(['Potato', 'Guest']);
  });

  it('refuses a third player and unknown matches', () => {
    const { lobby, id } = setup();
    const c = new FakeConn();
    lobby.handle(c, { type: 't-join', id });
    expect(c.last('t-error')).toMatchObject({ fatal: true });
    lobby.handle(c, { type: 't-join', id: 'nope' });
    expect(c.last('t-error').message).toBe('Match not found');
  });

  it('turns an attack into garbage with a hole for the opponent', () => {
    const { a, b, send, play } = setup();
    send(a, { type: 't-attack', n: 4 }); // still counting down: ignored
    expect(b.has('t-garbage')).toBe(false);
    play();
    send(a, { type: 't-attack', n: 4 });
    const g = b.last('t-garbage');
    expect(g.n).toBe(4);
    expect(g.hole).toBeGreaterThanOrEqual(0);
    expect(g.hole).toBeLessThan(10);
    expect(a.has('t-garbage')).toBe(false);
    send(a, { type: 't-attack', n: 99 });
    expect(a.last('t-error').message).toBe('Bad attack');
  });

  it('relays boards, dropping malformed and too-frequent ones', () => {
    const { a, b, send, play } = setup();
    play();
    send(a, { type: 't-board', b: EMPTY, p: [[0, 4], [0, 5], [1, 4], [99, 99]], lines: 3, score: 500, pending: 2 });
    expect(b.last('t-opp')).toMatchObject({ b: EMPTY, p: [[0, 4], [0, 5], [1, 4]], lines: 3, score: 500, pending: 2 });
    send(a, { type: 't-board', b: EMPTY, lines: 4 });
    expect(b.all('t-opp')).toHaveLength(1); // too soon
    vi.advanceTimersByTime(BOARD_MIN_GAP_MS);
    send(a, { type: 't-board', b: 'x'.repeat(200) });
    expect(a.last('t-error').message).toBe('Bad board');
  });

  it('ends a battle when someone tops out', () => {
    const { a, b, send, play } = setup();
    play();
    send(b, { type: 't-dead' });
    expect(a.last('t-over')).toEqual({ type: 't-over', winner: 0, reason: 'topout' });
    expect(b.last('t-over')).toEqual({ type: 't-over', winner: 0, reason: 'topout' });
    send(a, { type: 't-dead' }); // already over
    expect(a.all('t-over')).toHaveLength(1);
  });

  it('ends a race at 40 lines', () => {
    const { a, b, send, play } = setup('race');
    play();
    send(b, { type: 't-lines', n: 39 });
    expect(a.has('t-over')).toBe(false);
    vi.advanceTimersByTime(MIN_RACE_MS);
    send(b, { type: 't-lines', n: 40 });
    expect(a.last('t-over')).toMatchObject({ winner: 1, reason: 'race' });
    send(a, { type: 't-attack', n: 2 });
    expect(a.last('t-error').message).toBe('No attacks in a race');
  });

  it('ignores a race finish faster than anyone can play', () => {
    const { a, b, send, play } = setup('race');
    play();
    send(b, { type: 't-lines', n: 40 }); // straight away: a cheat
    expect(a.has('t-over')).toBe(false);
    vi.advanceTimersByTime(MIN_RACE_MS);
    send(a, { type: 't-lines', n: 40 });
    expect(a.last('t-over')).toMatchObject({ winner: 0, reason: 'race' });
  });

  it('drops garbage that no cleared lines pay for', () => {
    const { a, b, send, play } = setup();
    play();
    for (let i = 0; i < 10; i++) send(a, { type: 't-attack', n: 4 });
    const sent = () => b.all('t-garbage').reduce((t, g) => t + g.n, 0);
    expect(sent()).toBe(ATTACK_SLACK); // three attacks of 4, then nothing
    vi.advanceTimersByTime(BOARD_MIN_GAP_MS);
    send(a, { type: 't-board', b: EMPTY, lines: 4 }); // cleared 4 lines: more garbage allowed
    send(a, { type: 't-attack', n: 4 });
    expect(sent()).toBe(ATTACK_SLACK + 4);
  });

  it('lets a player reconnect with their token', () => {
    const { lobby, a, b, id, token, play } = setup();
    play();
    lobby.disconnect(a);
    expect(b.last('t-presence').connected).toEqual([false, true]);
    const a2 = new FakeConn();
    lobby.handle(a2, { type: 't-join', id, token });
    expect(a2.last('t-room')).toMatchObject({ seat: 0, phase: 'playing' });
    expect(b.last('t-presence').connected).toEqual([true, true]);
    vi.advanceTimersByTime(FORFEIT_MS * 2);
    expect(b.has('t-over')).toBe(false);
  });

  it('gives the match to the opponent after a long disconnect', () => {
    const { lobby, a, b, play } = setup();
    play();
    lobby.disconnect(b);
    vi.advanceTimersByTime(FORFEIT_MS - 1);
    expect(a.has('t-over')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(a.last('t-over')).toMatchObject({ winner: 0, reason: 'left' });
  });

  it('leaving during a match loses it', () => {
    const { a, b, send, play } = setup();
    play();
    send(a, { type: 't-leave' });
    expect(b.last('t-over')).toMatchObject({ winner: 1, reason: 'left' });
  });

  it('starts a rematch when both ask, with a new round', () => {
    const { a, b, send, play } = setup();
    play();
    send(a, { type: 't-dead' });
    send(a, { type: 't-rematch' });
    expect(b.last('t-rematch').by).toBe(0);
    expect(a.all('t-start')).toHaveLength(1);
    send(b, { type: 't-rematch' });
    expect(a.all('t-start')).toHaveLength(2);
    expect(b.last('t-start').round).toBe(2);
  });

  it('rejects messages from outside a match and bad modes', () => {
    const lobby = new TetrisLobby();
    const c = new FakeConn();
    lobby.handle(c, { type: 't-dead' });
    expect(c.last('t-error').message).toBe('Join a match first');
    lobby.handle(c, { type: 't-create', mode: 'chess' as TetrisMode });
    expect(c.last('t-error').message).toBe('Unknown mode');
  });

  it('cleans up empty rooms', () => {
    const { lobby, a, send } = setup();
    expect(lobby.rooms.size).toBe(1);
    send(a, { type: 't-leave' });
    lobby.disconnect(a);
    const now = Date.now() + TETRIS_IDLE_MS + 1;
    lobby.sweep(now); // b still connected
    expect(lobby.rooms.size).toBe(1);
    const lone = new TetrisLobby();
    const c = new FakeConn();
    lone.handle(c, { type: 't-create', mode: 'race' });
    lone.handle(c, { type: 't-leave' });
    expect(lone.rooms.size).toBe(0); // nobody ever joined: gone at once
  });
});
