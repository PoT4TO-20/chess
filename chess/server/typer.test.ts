import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshRecord } from './ratings';
import { memoryArcadeStore } from './arcade-ratings';
import { ANYONE_AFTER_MS } from './matchmaking';
import { signTicket } from './tickets';
import {
  MAX_CHARS_PER_SECOND,
  ROUND_PAUSE_MS,
  TYPER_COUNTDOWN_MS,
  TYPER_FORFEIT_MS,
  type TyperClientMessage,
  type TyperConn,
  TyperLobby,
  type TyperServerMessage,
  racePassage,
} from './typer';
import { RACE_CHARS, SENTENCES } from './typer-core';

class FakeConn implements TyperConn {
  inbox: TyperServerMessage[] = [];
  send(msg: TyperServerMessage) {
    this.inbox.push(msg);
  }
  all<T extends TyperServerMessage['type']>(type: T) {
    return this.inbox.filter((m) => m.type === type) as Extract<TyperServerMessage, { type: T }>[];
  }
  last<T extends TyperServerMessage['type']>(type: T) {
    const found = this.all(type).at(-1);
    if (!found) throw new Error(`no "${type}" message; got ${this.inbox.map((m) => m.type).join(', ')}`);
    return found;
  }
  has(type: TyperServerMessage['type']) {
    return this.inbox.some((m) => m.type === type);
  }
}

const SECRET = 'secret';
const ticket = (uid: string) => signTicket(SECRET, { uid, name: uid.toUpperCase() }, Date.now() / 1000 + 600);
const TEXT = 'The farmer peeled forty potatoes before the sun came up.'; // 56 letters

function setup(lobby = new TyperLobby(undefined, undefined, () => TEXT)) {
  const a = new FakeConn();
  const b = new FakeConn();
  const send = (conn: FakeConn, msg: TyperClientMessage) => lobby.handle(conn, msg);
  send(a, { type: 'k-create' });
  const { id, token } = a.last('k-room');
  send(b, { type: 'k-join', id });
  /** the round's countdown runs out, then `ms` more */
  const go = (ms = 0) => vi.advanceTimersByTime(TYPER_COUNTDOWN_MS + ms);
  /** a player reports everything typed */
  const finish = (conn: FakeConn) => send(conn, { type: 'k-progress', round: conn.last('k-start').round, chars: TEXT.length });
  return { lobby, a, b, id, token, send, go, finish };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('passages', () => {
  it('are made of the game’s sentences', () => {
    const p = racePassage(7);
    expect(p.length).toBeGreaterThanOrEqual(RACE_CHARS);
    expect(SENTENCES.some((s) => p.startsWith(s))).toBe(true);
    expect(racePassage(7)).toBe(p);
  });
});

describe('a casual race', () => {
  it('starts when the second player joins, with the same passage for both', () => {
    const { a, b } = setup();
    expect(a.last('k-room')).toMatchObject({ seat: 0, phase: 'waiting', rated: false });
    expect(b.last('k-room')).toMatchObject({ seat: 1 });
    expect(a.last('k-start')).toEqual({ type: 'k-start', round: 1, text: TEXT, countdownMs: TYPER_COUNTDOWN_MS, score: [0, 0] });
    expect(b.last('k-start').text).toBe(TEXT);
  });

  it('the first to type the passage wins the round; two rounds win the match', () => {
    const { a, b, go, finish } = setup();
    go(5000);
    finish(b);
    expect(a.last('k-round')).toMatchObject({ round: 1, winner: 1, score: [0, 1] });
    vi.advanceTimersByTime(ROUND_PAUSE_MS);
    expect(a.last('k-start').round).toBe(2);
    go(5000);
    finish(b);
    expect(a.last('k-over')).toEqual({ type: 'k-over', winner: 1, reason: 'finish', score: [0, 2] });
  });

  it('never believes more than a person can type', () => {
    const { a, b, send, go, finish } = setup();
    go(1000); // one second in: at most 25 letters
    finish(a);
    expect(a.has('k-round')).toBe(false);
    vi.advanceTimersByTime(POS_GAP);
    send(b, { type: 'k-progress', round: 1, chars: 3 });
    expect(b.last('k-pos').pos).toEqual([MAX_CHARS_PER_SECOND, 3]);
    // later the same report is believed
    vi.advanceTimersByTime(2000);
    finish(a);
    expect(b.last('k-round').winner).toBe(0);
  });

  it('ignores progress before the start, from an old round, or that makes no sense', () => {
    const { a, send, finish } = setup();
    finish(a); // still counting down
    expect(a.has('k-round')).toBe(false);
    vi.advanceTimersByTime(TYPER_COUNTDOWN_MS + 10_000);
    send(a, { type: 'k-progress', round: 7, chars: TEXT.length });
    expect(a.has('k-round')).toBe(false);
    send(a, { type: 'k-progress', round: 1, chars: TEXT.length + 1 });
    expect(a.last('k-error').message).toBe('Bad progress');
  });

  it('a rematch starts once both ask', () => {
    const { a, b, send, go, finish } = setup();
    for (let i = 0; i < 2; i++) {
      go(5000);
      finish(a);
      vi.advanceTimersByTime(ROUND_PAUSE_MS);
    }
    expect(a.last('k-over').winner).toBe(0);
    send(a, { type: 'k-rematch' });
    expect(b.last('k-rematch').by).toBe(0);
    send(b, { type: 'k-rematch' });
    expect(a.last('k-start')).toMatchObject({ round: 1, score: [0, 0] });
  });

  it('leaving, or staying away, loses the match', () => {
    const one = setup();
    one.go(1000);
    one.send(one.a, { type: 'k-leave' });
    expect(one.b.last('k-over')).toMatchObject({ winner: 1, reason: 'left' });

    const two = setup();
    two.go(1000);
    two.lobby.disconnect(two.b);
    expect(two.a.last('k-presence').connected).toEqual([true, false]);
    vi.advanceTimersByTime(TYPER_FORFEIT_MS);
    expect(two.a.last('k-over')).toMatchObject({ winner: 0, reason: 'left' });
  });

  it('a player who comes back gets the round in progress', () => {
    const { lobby, b, id, token, send, go } = setup();
    go(2000);
    lobby.disconnect(new FakeConn()); // someone else: nothing happens
    const again = new FakeConn();
    send(again, { type: 'k-join', id, token });
    expect(again.last('k-room').seat).toBe(0);
    expect(again.last('k-start')).toMatchObject({ round: 1, text: TEXT, countdownMs: 0 });
    expect(b.has('k-over')).toBe(false);
  });

  it('a third player is turned away', () => {
    const { id, send } = setup();
    const c = new FakeConn();
    send(c, { type: 'k-join', id });
    expect(c.last('k-error')).toMatchObject({ fatal: true });
  });
});

const POS_GAP = 100;

describe('rated races', () => {
  it('need a sign-in', () => {
    const lobby = new TyperLobby(SECRET);
    const a = new FakeConn();
    lobby.handle(a, { type: 'k-queue' });
    expect(a.last('k-error')).toMatchObject({ fatal: true });
    lobby.dispose();
  });

  it('rate the match in the typer league', async () => {
    const store = memoryArcadeStore();
    store.records.set('rank:s1:typer:player:ua', { ...freshRecord(), r: 1000 });
    const lobby = new TyperLobby(SECRET, store, () => TEXT);
    const a = new FakeConn();
    const b = new FakeConn();
    lobby.handle(a, { type: 'k-queue', ticket: ticket('ua') });
    lobby.handle(b, { type: 'k-queue', ticket: ticket('ub') });
    await vi.advanceTimersByTimeAsync(0);
    vi.advanceTimersByTime(ANYONE_AFTER_MS);
    expect(a.last('k-room')).toMatchObject({ rated: true, names: ['UA', 'UB'] });
    for (let round = 1; round <= 2; round++) {
      vi.advanceTimersByTime(TYPER_COUNTDOWN_MS + 5000);
      lobby.handle(b, { type: 'k-progress', round, chars: TEXT.length });
      vi.advanceTimersByTime(ROUND_PAUSE_MS);
    }
    await [...lobby.rooms.values()][0].ratingDone;
    expect(a.last('k-over').winner).toBe(1);
    expect(store.history.get('ub')?.[0]).toMatchObject({ pool: 'typer', league: 'typer' });
    const change = b.last('k-ratings').change;
    expect(change[1].after).toBeGreaterThan(change[1].before);
    lobby.dispose();
  });

  it('phones race phones', async () => {
    const store = memoryArcadeStore();
    const lobby = new TyperLobby(SECRET, store, () => TEXT);
    const a = new FakeConn();
    const b = new FakeConn();
    lobby.handle(a, { type: 'k-queue', ticket: ticket('ua'), mobile: true });
    lobby.handle(b, { type: 'k-queue', ticket: ticket('ub') });
    await vi.advanceTimersByTimeAsync(0);
    vi.advanceTimersByTime(ANYONE_AFTER_MS + 1000);
    expect(a.has('k-room')).toBe(false);
    lobby.dispose();
  });
});
