import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ATTACK_SLACK,
  BOARD_MIN_GAP_MS,
  MIN_DUEL_MS,
  SCORE_PER_LINE,
  SCORE_SLACK,
  MIN_RACE_MS,
  COUNTDOWN_MS,
  CHAT_GAP_MS,
  CHAT_KEEP,
  CODE_ALPHABET,
  ROOM_LIST_GAP_MS,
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

/** a room for 2–4 (v: 2): the first player creates it, the others join; nobody has started it yet */
function room(n: number, mode: TetrisMode = 'battle', mods?: string[], lobby = new TetrisLobby()) {
  const conns = Array.from({ length: n }, () => new FakeConn());
  const send = (conn: FakeConn, msg: TetrisClientMessage) => lobby.handle(conn, msg);
  send(conns[0], { type: 't-create', mode, v: 2, mods });
  const { id } = conns[0].last('t-room');
  for (const c of conns.slice(1)) send(c, { type: 't-join', id });
  const begin = () => {
    send(conns[0], { type: 't-begin' });
    vi.advanceTimersByTime(COUNTDOWN_MS);
  };
  /** a board report from conn after the rate limit */
  const report = (conn: FakeConn, lines: number, score: number) => {
    vi.advanceTimersByTime(BOARD_MIN_GAP_MS);
    send(conn, { type: 't-board', b: EMPTY, lines, score });
  };
  return { lobby, conns, id, send, begin, report };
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
    expect(a.last('t-over')).toEqual({ type: 't-over', winner: 0, reason: 'topout', standings: [0, 1], scores: [0, 0] });
    expect(b.last('t-over')).toMatchObject({ winner: 0, reason: 'topout' });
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

describe('Tetris rooms for 2–4', () => {
  it('seats up to four, refuses a fifth, and waits for the host', () => {
    const { lobby, conns, id } = room(4);
    expect(conns[3].last('t-room')).toMatchObject({ seat: 3, maxSeats: 4, autoStart: false, host: 0, phase: 'waiting' });
    expect(conns[0].last('t-presence').names).toEqual(['Guest 1', 'Guest 2', 'Guest 3', 'Guest 4']);
    expect(conns[0].has('t-start')).toBe(false); // full, but only the host starts it
    const e = new FakeConn();
    lobby.handle(e, { type: 't-join', id });
    expect(e.last('t-error')).toMatchObject({ fatal: true, message: 'This room is full (4 players)' });
  });

  it('only the host starts, and only with someone to play', () => {
    const lobby = new TetrisLobby();
    const a = new FakeConn();
    lobby.handle(a, { type: 't-create', mode: 'race', v: 2 });
    lobby.handle(a, { type: 't-begin' });
    expect(a.last('t-error').message).toBe('Wait for someone to join');
    const b = new FakeConn();
    lobby.handle(b, { type: 't-join', id: a.last('t-room').id });
    lobby.handle(b, { type: 't-begin' });
    expect(b.last('t-error').message).toBe('Only the host can start');
    lobby.handle(b, { type: 't-rematch' });
    expect(b.last('t-error').message).toBe('The host starts the next round');
    lobby.handle(a, { type: 't-begin' });
    expect(b.last('t-start')).toMatchObject({ round: 1, players: [0, 1] });
  });

  it('hands the host on when the host leaves', () => {
    const { conns, send } = room(3);
    send(conns[0], { type: 't-leave' });
    expect(conns[1].last('t-presence')).toMatchObject({ host: 1, names: [null, 'Guest 2', 'Guest 3', null] });
    send(conns[1], { type: 't-begin' });
    expect(conns[2].last('t-start').players).toEqual([1, 2]);
  });

  it('plays a four-player battle to the last one standing', () => {
    const { conns, send, begin } = room(4);
    begin();
    send(conns[2], { type: 't-dead' });
    expect(conns[0].last('t-out')).toMatchObject({ seat: 2, reason: 'topout', place: 4 });
    expect(conns[0].has('t-over')).toBe(false);
    send(conns[0], { type: 't-leave' });
    expect(conns[1].last('t-out')).toMatchObject({ seat: 0, reason: 'left', place: 3 });
    send(conns[3], { type: 't-dead' });
    expect(conns[1].last('t-over')).toMatchObject({ winner: 1, reason: 'topout', standings: [1, 3, 0, 2] });
    // the host left: the next round is the new host's (seat 1) to start, with the three still here
    send(conns[1], { type: 't-begin' });
    expect(conns[3].last('t-start')).toMatchObject({ round: 2, players: [1, 2, 3] });
  });

  it('sends garbage only to players still in', () => {
    const { conns, send, begin } = room(3);
    begin();
    send(conns[1], { type: 't-dead' });
    for (let i = 0; i < 3; i++) send(conns[0], { type: 't-attack', n: 4 });
    expect(conns[1].has('t-garbage')).toBe(false);
    expect(conns[0].has('t-garbage')).toBe(false);
    expect(conns[2].all('t-garbage')).toHaveLength(3);
  });

  it('relays each board to everyone else, with whose it is', () => {
    const { conns, begin, report } = room(3);
    begin();
    report(conns[1], 2, 300);
    expect(conns[0].last('t-opp')).toMatchObject({ seat: 1, lines: 2 });
    expect(conns[2].last('t-opp')).toMatchObject({ seat: 1 });
    expect(conns[1].has('t-opp')).toBe(false);
  });

  it('ends a three-player race at 40 lines', () => {
    const { conns, send, begin } = room(3, 'race');
    begin();
    vi.advanceTimersByTime(MIN_RACE_MS);
    send(conns[1], { type: 't-lines', n: 30 });
    send(conns[2], { type: 't-lines', n: 40 });
    expect(conns[0].last('t-over')).toMatchObject({ winner: 2, reason: 'race', standings: [2, 1, 0] });
  });

  it('lets someone who joins during a round play the next one', () => {
    const { lobby, conns, id, begin } = room(2);
    begin();
    const late = new FakeConn();
    lobby.handle(late, { type: 't-join', id });
    expect(late.last('t-room')).toMatchObject({ seat: 2, phase: 'playing', inRound: [true, true, false, false] });
    lobby.handle(conns[1], { type: 't-dead' });
    lobby.handle(conns[0], { type: 't-begin' });
    expect(late.last('t-start').players).toEqual([0, 1, 2]);
  });
});

describe('Infinite duel', () => {
  it('lets the first one out still win, if nobody passes their score', () => {
    const { conns, send, begin, report } = room(2, 'duel');
    begin();
    report(conns[0], 10, 5000);
    send(conns[0], { type: 't-dead', score: 5000 });
    expect(conns[1].last('t-out')).toMatchObject({ seat: 0, score: 5000, place: null });
    expect(conns[1].has('t-over')).toBe(false); // still playing: 5000 to beat
    report(conns[1], 4, 3000);
    send(conns[1], { type: 't-dead', score: 3000 });
    expect(conns[0].last('t-over')).toMatchObject({ winner: 0, reason: 'score', standings: [0, 1], scores: [5000, 3000, 0, 0] });
  });

  it('ends as soon as the last player passes every finished score', () => {
    const { conns, send, begin, report } = room(3, 'duel');
    begin();
    vi.advanceTimersByTime(MIN_DUEL_MS);
    report(conns[0], 10, 4000);
    send(conns[0], { type: 't-dead', score: 4000 });
    send(conns[1], { type: 't-dead', score: 0 });
    report(conns[2], 10, 4000); // a tie isn't enough
    expect(conns[2].has('t-over')).toBe(false);
    report(conns[2], 10, 4100);
    expect(conns[0].last('t-over')).toMatchObject({ winner: 2, reason: 'score', standings: [2, 0, 1] });
  });

  it('gives a tie to whoever lasted longer', () => {
    const { conns, send, begin, report } = room(2, 'duel');
    begin();
    report(conns[1], 5, 2000);
    report(conns[0], 5, 2000);
    send(conns[1], { type: 't-dead', score: 2000 });
    send(conns[0], { type: 't-dead', score: 2000 });
    expect(conns[0].last('t-over')).toMatchObject({ winner: 0, standings: [0, 1] });
  });

  it('ignores a score no cleared lines could earn, and one that goes down', () => {
    const { conns, send, begin, report } = room(2, 'duel');
    begin();
    report(conns[0], 1, SCORE_PER_LINE + SCORE_SLACK + 1); // too much for one line
    report(conns[0], 1, 900);
    report(conns[0], 1, 100); // lower than before: kept at 900
    send(conns[0], { type: 't-dead', score: 99_999_999 });
    expect(conns[1].last('t-out').score).toBe(900);
    send(conns[1], { type: 't-attack', n: 2 });
    expect(conns[1].last('t-error').message).toBe('No attacks in a duel');
  });

  it('keeps the room’s modifiers, known ones only and only in casual duel rooms', () => {
    const { conns } = room(2, 'duel', ['QL', 'bogus', 'FS', 'QL']);
    expect(conns[1].last('t-room').mods).toEqual(['QL', 'FS']);
    const battle = room(2, 'battle', ['QL']);
    expect(battle.conns[0].last('t-room').mods).toEqual([]);
  });
});

describe('Room codes and public rooms', () => {
  const codeRe = new RegExp(`^[${CODE_ALPHABET}]{5}$`);

  it('gives rooms for 2–4 a short code, each one different', () => {
    const lobby = new TetrisLobby();
    const codes = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const c = new FakeConn();
      lobby.handle(c, { type: 't-create', mode: 'battle', v: 2 });
      const { id } = c.last('t-room');
      expect(id).toMatch(codeRe);
      codes.add(id);
    }
    expect(codes.size).toBe(40);
    // old clients' 1v1 rooms keep their link ids
    const old = new FakeConn();
    lobby.handle(old, { type: 't-create', mode: 'battle' });
    expect(old.last('t-room').id).not.toMatch(codeRe);
  });

  it('joins with a code typed in lower case, with spaces', () => {
    const { conns, id, send } = room(1);
    const b = new FakeConn();
    send(b, { type: 't-join', id: `  ${id.toLowerCase()} ` });
    expect(b.last('t-room').id).toBe(id);
    expect(conns[0].last('t-presence').names).toEqual(['Guest 1', 'Guest 2', null, null]);
    const c = new FakeConn();
    send(c, { type: 't-join', id: 'ZZZZZ' });
    expect(c.last('t-error')).toEqual({ type: 't-error', message: 'Match not found', fatal: true });
  });

  it('lists public rooms only, and keeps the list up to date', () => {
    const lobby = new TetrisLobby();
    const send = (conn: FakeConn, msg: TetrisClientMessage) => lobby.handle(conn, msg);
    const priv = new FakeConn();
    send(priv, { type: 't-create', mode: 'battle', v: 2 });
    const host = new FakeConn();
    send(host, { type: 't-create', mode: 'duel', v: 2, mods: ['QL'], public: true });
    const { id, public: isPublic } = host.last('t-room');
    expect(isPublic).toBe(true);
    expect(priv.last('t-room').public).toBe(false);

    const viewer = new FakeConn();
    send(viewer, { type: 't-browse' });
    expect(viewer.last('t-rooms').rooms).toEqual([
      { code: id, mode: 'duel', mods: ['QL'], players: 1, maxSeats: 4, name: '', private: false, full: false, watchers: 0, host: 'Guest 1', phase: 'waiting' },
    ]);

    // someone joins: one update after the gap, however many changes
    const b = new FakeConn();
    send(b, { type: 't-join', id });
    const c = new FakeConn();
    send(c, { type: 't-join', id });
    expect(viewer.all('t-rooms')).toHaveLength(1);
    vi.advanceTimersByTime(ROOM_LIST_GAP_MS);
    expect(viewer.all('t-rooms')).toHaveLength(2);
    expect(viewer.last('t-rooms').rooms[0].players).toBe(3);

    // the round starts: still listed (a joiner watches), as playing
    send(host, { type: 't-begin' });
    vi.advanceTimersByTime(ROOM_LIST_GAP_MS);
    expect(viewer.last('t-rooms').rooms[0].phase).toBe('playing');

    // a full room drops off
    const d = new FakeConn();
    send(d, { type: 't-join', id });
    vi.advanceTimersByTime(ROOM_LIST_GAP_MS);
    expect(viewer.last('t-rooms').rooms).toEqual([]);
  });

  it('drops a room nobody is in', () => {
    const lobby = new TetrisLobby();
    const host = new FakeConn();
    lobby.handle(host, { type: 't-create', mode: 'race', v: 2, public: true });
    const viewer = new FakeConn();
    lobby.handle(viewer, { type: 't-browse' });
    expect(viewer.last('t-rooms').rooms).toHaveLength(1);
    lobby.disconnect(host);
    vi.advanceTimersByTime(ROOM_LIST_GAP_MS);
    expect(viewer.last('t-rooms').rooms).toEqual([]);
  });

  it('stops sending the list after entering a room, unbrowsing or disconnecting', () => {
    const lobby = new TetrisLobby();
    const send = (conn: FakeConn, msg: TetrisClientMessage) => lobby.handle(conn, msg);
    const host = new FakeConn();
    send(host, { type: 't-create', mode: 'battle', v: 2, public: true });
    const { id } = host.last('t-room');
    const joiner = new FakeConn();
    const quitter = new FakeConn();
    const gone = new FakeConn();
    for (const c of [joiner, quitter, gone]) send(c, { type: 't-browse' });
    send(joiner, { type: 't-join', id });
    send(quitter, { type: 't-unbrowse' });
    lobby.disconnect(gone);
    const other = new FakeConn();
    send(other, { type: 't-create', mode: 'battle', v: 2, public: true });
    vi.advanceTimersByTime(ROOM_LIST_GAP_MS);
    for (const c of [joiner, quitter, gone]) expect(c.all('t-rooms')).toHaveLength(1);
  });
});

/** a lobby room (v: 3): the first player creates it, the others join */
function lobbyRoom(n: number, opts: { size?: number; public?: boolean; name?: string; mode?: TetrisMode } = {}, lobby = new TetrisLobby()) {
  const conns = Array.from({ length: n }, () => new FakeConn());
  const send = (conn: FakeConn, msg: TetrisClientMessage) => lobby.handle(conn, msg);
  send(conns[0], { type: 't-create', mode: opts.mode ?? 'battle', v: 3, size: opts.size, public: opts.public, name: opts.name });
  const { id } = conns[0].last('t-room');
  for (const c of conns.slice(1)) send(c, { type: 't-join', id });
  return { lobby, conns, id, send };
}

describe('Lobby rooms (v: 3)', () => {
  it('has a name and a size, and refuses players past the size', () => {
    const { conns, id, send } = lobbyRoom(2, { size: 2, name: '  Friday   night ' });
    expect(conns[0].last('t-room')).toMatchObject({ lobby: true, name: 'Friday night', size: 2, ready: [false, false, false, false] });
    const c = new FakeConn();
    send(c, { type: 't-join', id });
    expect(c.last('t-error')).toEqual({ type: 't-error', message: 'This room is full (2 players)', fatal: true });
    // no name: the host's
    const other = lobbyRoom(1);
    expect(other.conns[0].last('t-room').name).toBe('Guest 1’s room');
  });

  it('starts only once everyone but the host is ready, and unreadies everyone for the next round', () => {
    const { lobby, conns, send } = lobbyRoom(3);
    const [host, b, c] = conns;
    const lobbyRoomDisconnect = (conn: FakeConn) => lobby.disconnect(conn);
    send(host, { type: 't-begin' });
    expect(host.last('t-error').message).toBe('Wait until everyone is ready');
    send(b, { type: 't-ready', on: true });
    expect(host.last('t-presence').ready).toEqual([false, true, false, false]);
    send(host, { type: 't-begin' });
    expect(host.has('t-start')).toBe(false);
    send(c, { type: 't-ready', on: true });
    send(host, { type: 't-begin' });
    expect(host.last('t-start').players).toEqual([0, 1, 2]);
    vi.advanceTimersByTime(COUNTDOWN_MS);
    send(b, { type: 't-dead' });
    send(c, { type: 't-dead' });
    expect(host.has('t-over')).toBe(true);
    send(host, { type: 't-begin' });
    expect(host.last('t-error').message).toBe('Wait until everyone is ready');
    // someone away doesn't hold the room up
    send(b, { type: 't-ready', on: true });
    lobbyRoomDisconnect(c);
    send(host, { type: 't-begin' });
    expect(host.last('t-start').round).toBe(2);
  });

  it('lets the host change the room between rounds, and nobody else', () => {
    const { conns, send } = lobbyRoom(3);
    const [host, b] = conns;
    send(b, { type: 't-settings', mode: 'race' });
    expect(b.last('t-error').message).toBe('Only the host can change the room');
    send(b, { type: 't-ready', on: true });
    send(host, { type: 't-settings', mode: 'duel', mods: ['QL', 'XX'], size: 3, public: true, name: 'Duels' });
    expect(b.last('t-settings')).toEqual({ type: 't-settings', name: 'Duels', mode: 'duel', mods: ['QL'], public: true, size: 3 });
    expect(b.last('t-presence').ready).toEqual([false, false, false, false]);
    send(host, { type: 't-settings', size: 2 });
    expect(host.last('t-error').message).toBe('More players are here already');
    // modifiers only in a duel
    send(host, { type: 't-settings', mode: 'battle' });
    expect(b.last('t-settings').mods).toEqual([]);
  });

  it('relays chat, filtered and not too often, and keeps the latest for newcomers', () => {
    const { conns, id, send } = lobbyRoom(2);
    const [host, b] = conns;
    send(b, { type: 't-chat', text: '  gg   you shit ' });
    expect(host.last('t-chat')).toEqual({ type: 't-chat', name: 'Guest 2', seat: 1, text: 'gg you s***' });
    send(b, { type: 't-chat', text: 'again' });
    expect(b.last('t-error').message).toBe('Slow down a little');
    send(b, { type: 't-chat', text: 'x'.repeat(300) });
    for (let i = 0; i < CHAT_KEEP + 5; i++) {
      vi.advanceTimersByTime(CHAT_GAP_MS);
      send(host, { type: 't-chat', text: `line ${i}` });
    }
    const late = new FakeConn();
    send(late, { type: 't-join', id });
    const { chat } = late.last('t-room');
    expect(chat).toHaveLength(CHAT_KEEP);
    expect(chat.at(-1)).toEqual({ name: 'Guest 1', seat: 0, text: `line ${CHAT_KEEP + 4}` });
  });

  it('lists private and full rooms, private ones without their code', () => {
    const lobby = new TetrisLobby();
    const priv = lobbyRoom(2, { size: 2, name: 'Secret' }, lobby);
    const open = lobbyRoom(1, { public: true }, lobby);
    const viewer = new FakeConn();
    lobby.handle(viewer, { type: 't-browse' });
    const rooms = viewer.last('t-rooms').rooms;
    expect(rooms.map((r) => [r.name, r.code, r.private, r.full, r.players, r.maxSeats])).toEqual([
      ['Guest 1’s room', open.id, false, false, 1, 4],
      ['Secret', '', true, true, 2, 2],
    ]);
    expect(priv.id).not.toBe('');
  });

  it('lets anyone watch: every board, no playing, and a seat when one is free', () => {
    const { conns, id, send } = lobbyRoom(2, { size: 2 });
    const [host, b] = conns;
    const w = new FakeConn();
    send(w, { type: 't-watch', id: id.toLowerCase() });
    expect(w.last('t-room')).toMatchObject({ seat: null, token: '', names: ['Guest 1', 'Guest 2', null, null] });
    expect(host.last('t-presence').watchers).toBe(1);
    send(b, { type: 't-ready', on: true });
    send(host, { type: 't-begin' });
    expect(w.last('t-start').players).toEqual([0, 1]);
    vi.advanceTimersByTime(COUNTDOWN_MS);
    send(host, { type: 't-board', b: EMPTY, lines: 0 });
    vi.advanceTimersByTime(BOARD_MIN_GAP_MS);
    send(b, { type: 't-board', b: EMPTY, lines: 0 });
    expect(w.all('t-opp').map((m) => m.seat)).toEqual([0, 1]);
    // a watcher can't play, but can chat
    send(w, { type: 't-attack', n: 4 });
    send(w, { type: 't-dead' });
    expect(host.has('t-out')).toBe(false);
    send(w, { type: 't-chat', text: 'nice' });
    expect(host.last('t-chat')).toEqual({ type: 't-chat', name: 'Watcher', seat: null, text: 'nice' });
    // no seat free yet; then b leaves and the watcher sits down
    send(w, { type: 't-sit' });
    expect(w.last('t-error').message).toBe('No free seat');
    send(b, { type: 't-leave' });
    send(host, { type: 't-dead' });
    send(w, { type: 't-sit' });
    expect(w.last('t-room')).toMatchObject({ seat: 1, names: ['Guest 1', 'Guest 2', null, null] });
    expect(host.last('t-presence').watchers).toBe(0);
  });

  it('refuses to watch older rooms and unknown ones', () => {
    const lobby = new TetrisLobby();
    const old = room(1, 'battle', undefined, lobby);
    const w = new FakeConn();
    lobby.handle(w, { type: 't-watch', id: old.id });
    expect(w.last('t-error')).toEqual({ type: 't-error', message: 'This room can’t be watched', fatal: true });
    lobby.handle(w, { type: 't-watch', id: 'ZZZZZ' });
    expect(w.last('t-error').message).toBe('Room not found');
  });
});

