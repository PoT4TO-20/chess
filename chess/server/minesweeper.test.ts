import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  boardProblem,
  LEVELS,
  PROGRESS_MIN_GAP_MS,
  ROUND_PAUSE_MS,
  type SweepClientMessage,
  type SweepConn,
  SweepLobby,
  type SweepLevel,
  type SweepServerMessage,
  MIN_CLEAR_MS,
  SWEEP_COUNTDOWN_MS,
  SWEEP_FORFEIT_MS,
  SWEEP_IDLE_MS,
} from './minesweeper';
import { signTicket } from './tickets';

class FakeConn implements SweepConn {
  inbox: SweepServerMessage[] = [];
  send(msg: SweepServerMessage) {
    this.inbox.push(msg);
  }
  all<T extends SweepServerMessage['type']>(type: T) {
    return this.inbox.filter((m) => m.type === type) as Extract<SweepServerMessage, { type: T }>[];
  }
  last<T extends SweepServerMessage['type']>(type: T) {
    const found = this.all(type).at(-1);
    if (!found) throw new Error(`no "${type}" message; got ${this.inbox.map((m) => m.type).join(', ')}`);
    return found;
  }
  has(type: SweepServerMessage['type']) {
    return this.inbox.some((m) => m.type === type);
  }
}

/** A valid board for a level: mines from the far end, start in the top-left corner. */
function makeBoard(level: SweepLevel) {
  const { rows, cols, mines } = LEVELS[level];
  const cells = rows * cols;
  return { mines: '0'.repeat(cells - mines) + '1'.repeat(mines), start: [0, 0] as [number, number] };
}

function setup(level: SweepLevel = 'beginner', lobby = new SweepLobby()) {
  const a = new FakeConn();
  const b = new FakeConn();
  const send = (conn: FakeConn, msg: SweepClientMessage) => lobby.handle(conn, msg);
  send(a, { type: 'm-create', level });
  const { id, token } = a.last('m-room');
  send(b, { type: 'm-join', id });
  /** seat 0 sends the board for the current round, then the countdown runs out */
  const play = () => {
    const round = a.last('m-need-board').round;
    send(a, { type: 'm-board', round, ...makeBoard(level) });
    vi.advanceTimersByTime(SWEEP_COUNTDOWN_MS + MIN_CLEAR_MS[level]); // past the fastest clear allowed
  };
  return { lobby, a, b, id, token, send, play };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Minesweeper 1v1 races', () => {
  it('seats two players and asks seat 0 for a board', () => {
    const { a, b, id } = setup('expert');
    expect(a.last('m-room')).toMatchObject({ id, seat: 0, level: 'expert', phase: 'waiting' });
    expect(b.last('m-room')).toMatchObject({ id, seat: 1 });
    expect(a.last('m-need-board')).toEqual({ type: 'm-need-board', round: 1, rows: 16, cols: 30, mines: 99, maker: 0 });
    expect(b.last('m-need-board').maker).toBe(0);
    expect(a.last('m-presence').names).toEqual(['Guest', 'Guest']);
  });

  it('uses the signed-in names from tickets', () => {
    const lobby = new SweepLobby('secret');
    const ticket = signTicket('secret', { uid: 'u1', name: 'Potato' }, Date.now() / 1000 + 60);
    const a = new FakeConn();
    lobby.handle(a, { type: 'm-create', level: 'beginner', ticket });
    expect(a.last('m-room').names).toEqual(['Potato', null]);
  });

  it('checks the boards it relays', () => {
    expect(boardProblem('beginner', makeBoard('beginner').mines, [0, 0])).toBeNull();
    expect(boardProblem('beginner', '0'.repeat(81), [0, 0])).toBe('Bad board'); // no mines
    expect(boardProblem('beginner', makeBoard('beginner').mines.slice(1), [0, 0])).toBe('Bad board');
    expect(boardProblem('beginner', makeBoard('beginner').mines, [8, 8])).toBe('Bad start cell'); // on a mine
    expect(boardProblem('beginner', makeBoard('beginner').mines, [9, 0])).toBe('Bad start cell');
    const { a, b, send } = setup();
    send(b, { type: 'm-board', round: 1, ...makeBoard('beginner') });
    expect(b.last('m-error').message).toBe('Only the match creator builds boards');
    send(a, { type: 'm-board', round: 1, mines: 'x', start: [0, 0] });
    expect(a.last('m-error').message).toBe('Bad board');
    send(a, { type: 'm-board', round: 7, ...makeBoard('beginner') }); // wrong round: ignored
    expect(b.has('m-start')).toBe(false);
  });

  it('starts both players on the same board', () => {
    const { a, b, send } = setup();
    const board = makeBoard('beginner');
    send(a, { type: 'm-board', round: 1, ...board });
    const sa = a.last('m-start');
    expect(sa).toEqual(b.last('m-start'));
    expect(sa).toMatchObject({ round: 1, rows: 9, cols: 9, mines: board.mines, start: [0, 0], countdownMs: SWEEP_COUNTDOWN_MS });
  });

  it('relays progress, only while playing and not too often', () => {
    const { a, b, send, play } = setup();
    send(a, { type: 'm-progress', pct: 10 });
    expect(b.has('m-opp')).toBe(false); // still building
    play();
    send(a, { type: 'm-progress', pct: 10 });
    expect(b.last('m-opp').pct).toBe(10);
    send(a, { type: 'm-progress', pct: 20 });
    expect(b.all('m-opp')).toHaveLength(1);
    vi.advanceTimersByTime(PROGRESS_MIN_GAP_MS);
    send(a, { type: 'm-progress', pct: 101 });
    expect(a.last('m-error').message).toBe('Bad progress');
  });

  it('a clear wins the round, a mine loses it, best of 3', () => {
    const { a, b, send, play } = setup();
    send(a, { type: 'm-boom' }); // not playing yet: ignored
    play();
    send(a, { type: 'm-cleared' });
    expect(b.last('m-round')).toEqual({ type: 'm-round', round: 1, winner: 0, reason: 'clear', score: [1, 0] });
    send(b, { type: 'm-cleared' }); // round already decided
    expect(b.all('m-round')).toHaveLength(1);

    vi.advanceTimersByTime(ROUND_PAUSE_MS);
    expect(a.last('m-need-board').round).toBe(2);
    play();
    send(a, { type: 'm-boom' });
    expect(a.last('m-round')).toMatchObject({ round: 2, winner: 1, reason: 'boom', score: [1, 1] });

    vi.advanceTimersByTime(ROUND_PAUSE_MS);
    play();
    send(b, { type: 'm-cleared' });
    expect(a.last('m-over')).toEqual({ type: 'm-over', winner: 1, reason: 'clear', score: [1, 2] });
    expect(a.all('m-round')).toHaveLength(2); // the deciding round is announced by m-over
  });

  it('asks a returning creator for the board again and catches players up', () => {
    const { lobby, a, b, id, token, send } = setup();
    lobby.disconnect(a);
    expect(b.last('m-presence').connected).toEqual([false, true]);
    const a2 = new FakeConn();
    lobby.handle(a2, { type: 'm-join', id, token });
    expect(a2.last('m-room')).toMatchObject({ seat: 0, phase: 'building', round: 1 });
    expect(a2.last('m-need-board').round).toBe(1);
    send(a2, { type: 'm-board', round: 1, ...makeBoard('beginner') });
    vi.advanceTimersByTime(1000);
    const b2 = new FakeConn();
    lobby.disconnect(b);
    lobby.handle(b2, { type: 'm-join', id, token: b.last('m-room').token });
    expect(b2.last('m-start').countdownMs).toBe(SWEEP_COUNTDOWN_MS - 1000);
  });

  it('gives the match to the opponent after a long disconnect', () => {
    const { lobby, a, b, play } = setup();
    play();
    lobby.disconnect(b);
    vi.advanceTimersByTime(SWEEP_FORFEIT_MS - 1);
    expect(a.has('m-over')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(a.last('m-over')).toMatchObject({ winner: 0, reason: 'left' });
  });

  it('leaving during a match loses it', () => {
    const { a, b, send } = setup();
    send(b, { type: 'm-leave' });
    expect(a.last('m-over')).toMatchObject({ winner: 0, reason: 'left' });
  });

  it('starts a rematch from 0-0 when both ask', () => {
    const { a, b, send, play } = setup();
    for (let i = 0; i < 2; i++) {
      play();
      send(a, { type: 'm-cleared' });
      vi.advanceTimersByTime(ROUND_PAUSE_MS);
    }
    expect(a.last('m-over').winner).toBe(0);
    send(b, { type: 'm-rematch' });
    expect(a.last('m-rematch').by).toBe(1);
    send(a, { type: 'm-rematch' });
    expect(b.last('m-need-board').round).toBe(1);
    play();
    expect(b.last('m-start').score).toEqual([0, 0]);
  });

  it('rejects bad levels, strangers and cleans up', () => {
    const lobby = new SweepLobby();
    const c = new FakeConn();
    lobby.handle(c, { type: 'm-boom' });
    expect(c.last('m-error').message).toBe('Join a match first');
    lobby.handle(c, { type: 'm-create', level: 'toString' as SweepLevel });
    expect(c.last('m-error').message).toBe('Unknown level');
    lobby.handle(c, { type: 'm-create', level: 'beginner' });
    lobby.handle(c, { type: 'm-leave' });
    expect(lobby.rooms.size).toBe(0);

    const { lobby: full, id } = setup();
    const third = new FakeConn();
    full.handle(third, { type: 'm-join', id });
    expect(third.last('m-error')).toMatchObject({ fatal: true });
    full.sweep(Date.now() + SWEEP_IDLE_MS + 1);
    expect(full.rooms.size).toBe(1); // players still connected
  });
});

describe('Minesweeper 1v1 fair play', () => {
  it('ignores a clear faster than anyone can play the level', () => {
    const { a, b, send } = setup('expert');
    const round = a.last('m-need-board').round;
    send(a, { type: 'm-board', round, ...makeBoard('expert') });
    vi.advanceTimersByTime(SWEEP_COUNTDOWN_MS + 1000);
    send(b, { type: 'm-cleared' }); // 1 s into Expert: a cheat
    expect(a.has('m-round')).toBe(false);
    vi.advanceTimersByTime(MIN_CLEAR_MS.expert);
    send(a, { type: 'm-cleared' });
    expect(a.last('m-round')).toMatchObject({ winner: 0 });
  });
});
