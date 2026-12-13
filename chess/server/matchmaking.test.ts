import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryArcadeStore } from './arcade-ratings';
import { ANYONE_AFTER_MS, MatchQueue, type QueueEntry, START_WINDOW, windowFor } from './matchmaking';
import { MIN_CLEAR_MS, SweepLobby, type SweepServerMessage, SWEEP_COUNTDOWN_MS } from './minesweeper';
import { freshRecord } from './ratings';
import { COUNTDOWN_MS, TetrisLobby, type TetrisServerMessage } from './tetris';
import { signTicket } from './tickets';

const SECRET = 'secret';
const ticket = (uid: string, name = uid) => signTicket(SECRET, { uid, name }, Date.now() / 1000 + 3600);
/** let the queue's async rating lookups finish */
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

class Conn<M extends { type: string }> {
  inbox: M[] = [];
  send(msg: M) {
    this.inbox.push(msg);
  }
  last<T extends M['type']>(type: T) {
    const found = this.inbox.filter((m) => m.type === type).at(-1);
    if (!found) throw new Error(`no "${type}" message; got ${this.inbox.map((m) => m.type).join(', ')}`);
    return found as Extract<M, { type: T }>;
  }
  has(type: M['type']) {
    return this.inbox.some((m) => m.type === type);
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('the matchmaking queue', () => {
  const entry = (uid: string, rating: number, since = Date.now()): QueueEntry<string> => ({
    conn: uid,
    who: { uid, name: uid },
    rating,
    since,
  });

  it('widens the rating window while players wait', () => {
    expect(windowFor(0)).toBe(START_WINDOW);
    expect(windowFor(5000)).toBe(START_WINDOW + 50);
    expect(windowFor(ANYONE_AFTER_MS)).toBe(Number.POSITIVE_INFINITY);
  });

  it('pairs close ratings at once and far ones after a wait', () => {
    const pairs: string[][] = [];
    const q = new MatchQueue<string>((a, b) => pairs.push([a.conn, b.conn]));
    q.add(entry('a', 800));
    q.add(entry('b', 850));
    expect(pairs).toEqual([['a', 'b']]);
    q.add(entry('c', 800));
    q.add(entry('d', 1300));
    expect(pairs).toHaveLength(1);
    vi.advanceTimersByTime(ANYONE_AFTER_MS);
    expect(pairs).toEqual([['a', 'b'], ['c', 'd']]);
    expect(q.size).toBe(0);
    q.dispose();
  });

  it('never pairs an account with itself, and searching again replaces the old search', () => {
    const pairs: string[][] = [];
    const q = new MatchQueue<string>((a, b) => pairs.push([a.conn, b.conn]));
    q.add({ ...entry('a', 800), conn: 'tab1' });
    q.add({ ...entry('a', 800), conn: 'tab2' });
    expect(q.size).toBe(1);
    expect(pairs).toEqual([]);
    expect(q.remove('tab2')).toBe(true);
    expect(q.remove('tab2')).toBe(false);
    q.dispose();
  });
});

describe('rated Tetris', () => {
  type M = TetrisServerMessage;

  it('needs a signed-in player', () => {
    const lobby = new TetrisLobby(SECRET);
    const c = new Conn<M>();
    lobby.handle(c, { type: 't-queue', mode: 'battle' });
    expect(c.last('t-error')).toMatchObject({ fatal: true });
    lobby.dispose();
  });

  it('pairs two searchers into a rated room and rates the result', async () => {
    const store = memoryArcadeStore();
    const lobby = new TetrisLobby(SECRET, store);
    const a = new Conn<M>();
    const b = new Conn<M>();
    lobby.handle(a, { type: 't-queue', mode: 'battle', ticket: ticket('ua', 'Ann') });
    await settle();
    expect(a.last('t-queued').searching).toBe(1);
    lobby.handle(b, { type: 't-queue', mode: 'race', ticket: ticket('ub', 'Bob') });
    await settle();
    expect(a.has('t-room')).toBe(false); // different modes don't meet
    lobby.handle(b, { type: 't-queue', mode: 'battle', ticket: ticket('ub', 'Bob') });
    await settle();
    const room = a.last('t-room');
    expect(room).toMatchObject({ rated: true, mode: 'battle', names: ['Ann', 'Bob'] });
    expect(room.ratings).toEqual([
      { r: 800, provisional: true, rank: null, placed: 0 },
      { r: 800, provisional: true, rank: null, placed: 0 },
    ]);
    expect(lobby.queues.battle.size).toBe(0);

    vi.advanceTimersByTime(COUNTDOWN_MS);
    lobby.handle(b, { type: 't-dead' });
    await [...lobby.rooms.values()][0].ratingDone;
    const change = a.last('t-ratings').change;
    expect(change[0].after).toBeGreaterThan(800);
    expect(change[1].after).toBeLessThan(800);
    expect(store.history.get('ua')?.[0]).toMatchObject({ pool: 'tetris-battle', result: 'win', oppName: 'Bob' });
    expect(a.last('t-presence').ratings[0]?.r).toBe(change[0].after);
    lobby.dispose();
  });

  it('rates an Infinite duel on score in its own pool, with no modifiers', async () => {
    const store = memoryArcadeStore();
    const lobby = new TetrisLobby(SECRET, store);
    const a = new Conn<M>();
    const b = new Conn<M>();
    lobby.handle(a, { type: 't-queue', mode: 'duel', ticket: ticket('ua', 'Ann') });
    lobby.handle(b, { type: 't-queue', mode: 'duel', ticket: ticket('ub', 'Bob') });
    await settle();
    expect(a.last('t-room')).toMatchObject({ rated: true, mode: 'duel', maxSeats: 2, autoStart: true, mods: [] });
    vi.advanceTimersByTime(COUNTDOWN_MS + 50);
    lobby.handle(a, { type: 't-board', b: '0'.repeat(200), lines: 8, score: 4000 });
    lobby.handle(a, { type: 't-dead', score: 4000 }); // out first, but with the higher score
    lobby.handle(b, { type: 't-dead', score: 0 });
    await [...lobby.rooms.values()][0].ratingDone;
    expect(b.last('t-over')).toMatchObject({ winner: 0, reason: 'score' });
    expect(store.history.get('ua')?.[0]).toMatchObject({ pool: 'tetris-duel', result: 'win' });
    lobby.dispose();
  });

  it('a match that ends before the countdown is over is not rated', async () => {
    const store = memoryArcadeStore();
    const lobby = new TetrisLobby(SECRET, store);
    const a = new Conn<M>();
    const b = new Conn<M>();
    lobby.handle(a, { type: 't-queue', mode: 'race', ticket: ticket('ua') });
    lobby.handle(b, { type: 't-queue', mode: 'race', ticket: ticket('ub') });
    await settle();
    lobby.handle(a, { type: 't-leave' });
    expect(b.last('t-over')).toMatchObject({ winner: 1, reason: 'left' });
    await settle();
    expect(b.has('t-ratings')).toBe(false);
    expect(store.records.size).toBe(0);
    lobby.dispose();
  });

  it('casual link matches are never rated, and unqueue stops a search', async () => {
    const store = memoryArcadeStore();
    const lobby = new TetrisLobby(SECRET, store);
    const a = new Conn<M>();
    const b = new Conn<M>();
    lobby.handle(a, { type: 't-create', mode: 'battle', ticket: ticket('ua') });
    lobby.handle(b, { type: 't-join', id: a.last('t-room').id, ticket: ticket('ub') });
    expect(a.last('t-room').rated).toBe(false);
    vi.advanceTimersByTime(COUNTDOWN_MS);
    lobby.handle(b, { type: 't-dead' });
    await settle();
    expect(store.records.size).toBe(0);

    const c = new Conn<M>();
    lobby.handle(c, { type: 't-queue', mode: 'battle', ticket: ticket('uc') });
    await settle();
    lobby.handle(c, { type: 't-unqueue' });
    expect(lobby.queues.battle.size).toBe(0);
    lobby.dispose();
  });
});

describe('leagues', () => {
  it('computer and phone players are never paired', async () => {
    const lobby = new TetrisLobby(SECRET);
    const a = new Conn<TetrisServerMessage>();
    const b = new Conn<TetrisServerMessage>();
    const c = new Conn<TetrisServerMessage>();
    lobby.handle(a, { type: 't-queue', mode: 'battle', ticket: ticket('ua') });
    lobby.handle(b, { type: 't-queue', mode: 'battle', ticket: ticket('ub'), mobile: true });
    await settle();
    vi.advanceTimersByTime(ANYONE_AFTER_MS * 2);
    expect(a.has('t-room') || b.has('t-room')).toBe(false);
    lobby.handle(c, { type: 't-queue', mode: 'battle', ticket: ticket('uc'), mobile: true });
    await settle();
    expect(c.last('t-room').names).toEqual(['ub', 'uc']);
    expect(a.has('t-room')).toBe(false);
    lobby.dispose();
  });

  it('Minesweeper too', async () => {
    const lobby = new SweepLobby(SECRET);
    const a = new Conn<SweepServerMessage>();
    const b = new Conn<SweepServerMessage>();
    lobby.handle(a, { type: 'm-queue', ticket: ticket('ua'), mobile: true });
    lobby.handle(b, { type: 'm-queue', ticket: ticket('ub') });
    await settle();
    vi.advanceTimersByTime(ANYONE_AFTER_MS * 2);
    expect(a.has('m-room') || b.has('m-room')).toBe(false);
    lobby.dispose();
  });
});

describe('rated win streaks', () => {
  it('count rated wins in a row per pool, and a loss starts over', async () => {
    const { rateMatch } = await import('./arcade-ratings');
    const store = memoryArcadeStore();
    const ann = { uid: 'ua', name: 'Ann' };
    const bob = { uid: 'ub', name: 'Bob' };
    await rateMatch(store, 'tetris-battle', 'm1', [ann, bob], 0, 'topout');
    await rateMatch(store, 'tetris-battle', 'm2', [bob, ann], 1, 'topout');
    let rec = store.records.get('rank:s1:tetris-battle:player:ua');
    expect([rec?.streak, rec?.bestStreak]).toEqual([2, 2]);
    expect(store.records.get('rank:s1:tetris-battle:player:ub')?.streak).toBe(0);
    await rateMatch(store, 'tetris-battle', 'm3', [ann, bob], 1, 'topout');
    rec = store.records.get('rank:s1:tetris-battle:player:ua');
    expect([rec?.streak, rec?.bestStreak]).toEqual([0, 2]);
    expect(store.records.get('rank:s1:tetris-race:player:ua')).toBeUndefined(); // Race is separate
  });
});

describe('rated Minesweeper', () => {
  type M = SweepServerMessage;

  it('rates the match (not each round) on Intermediate', async () => {
    const store = memoryArcadeStore();
    store.records.set('rank:s1:minesweeper:player:ua', { ...freshRecord(), r: 1000 });
    const lobby = new SweepLobby(SECRET, store);
    const a = new Conn<M>();
    const b = new Conn<M>();
    lobby.handle(a, { type: 'm-queue', ticket: ticket('ua') });
    lobby.handle(b, { type: 'm-queue', ticket: ticket('ub') });
    await settle();
    vi.advanceTimersByTime(ANYONE_AFTER_MS); // 1000 vs 800: paired once the window is wide enough
    const room = a.last('m-room');
    expect(room).toMatchObject({ rated: true, level: 'intermediate' });
    expect(room.ratings[0]?.r).toBe(1000);

    const board = '0'.repeat(256 - 40) + '1'.repeat(40);
    for (let round = 1; round <= 2; round++) {
      lobby.handle(a, { type: 'm-board', round, mines: board, start: [0, 0] });
      vi.advanceTimersByTime(SWEEP_COUNTDOWN_MS + MIN_CLEAR_MS.intermediate);
      lobby.handle(b, { type: 'm-cleared' });
      vi.advanceTimersByTime(3000);
    }
    await [...lobby.rooms.values()][0].ratingDone;
    expect(a.last('m-over').winner).toBe(1);
    expect(store.history.get('ub')).toHaveLength(1);
    const change = b.last('m-ratings').change;
    expect(change[1].after).toBeGreaterThan(change[1].before);
    lobby.dispose();
  });
});
