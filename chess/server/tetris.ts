// ─────────────────────────────────────────────────────────────────────────────
//  Tetris online rooms (for the Tetris game on the portfolio site). No sockets
//  in here, like room.ts: a connection is anything with send(), so it can be
//  unit tested without a network.
//
//  Each player runs their own game in the browser; the server seats them,
//  starts everyone at the same moment with the same piece seed, passes boards
//  and attacks between them and decides who won. It trusts the clients'
//  gameplay, with limits on what they can claim (see the fair-play constants).
//
//  Modes:  battle  clearing lines sends "garbage" rows to an opponent (a random
//                  one still playing); last one standing wins
//          race    everyone plays 40 lines; first to finish wins
//          duel    "Infinite duel": no garbage, Infinite's rules (faster every 4
//                  lines, clears score ×level). Everyone plays until they top
//                  out and the highest score wins: going out first only loses
//                  once someone passes your score
//
//  Casual rooms are made with t-create and joined with t-join. Rooms created
//  with v: 2 get a short code (5 letters and digits, e.g. K7QPX) that players
//  type to join; a public one is also listed to everyone browsing (t-browse →
//  t-rooms, kept up to date). Rooms created with
//  v: 2 hold 2 to 4 players and the host (the first player still there) starts
//  each round with t-begin; a casual duel room can also have Infinite's
//  modifiers, which every player then plays with. Older clients' rooms (no v)
//  are 1v1: they start when both seats are filled, and a rematch needs both.
//  Rooms created with v: 3 are the lobby kind: they have a name and a size (2–4
//  players), the host starts once everyone else is ready (t-ready), the host can
//  change the mode, modifiers, size, name and privacy between rounds
//  (t-settings), the players chat (t-chat, filtered by chat-filter.ts) and
//  anyone can watch (t-watch: every board, no playing; t-sit takes a free seat).
//  They are all listed, private ones without their code and full ones too.
//  Rated matches are 1v1, made by matchmaking (t-queue, see matchmaking.ts),
//  and change both players' ratings (arcade-ratings.ts) once the match has
//  really started.
//
//  Messages all start with "t-" so index.ts can tell them from chess messages.
// ─────────────────────────────────────────────────────────────────────────────

import { randomBytes } from 'node:crypto';
import {
  type ArcadeStore,
  leagueId,
  type Pool,
  type RatingChangeShown,
  type ShownRating,
  memoryArcadeStore,
  rateMatch,
  ratingOf,
  shown,
} from './arcade-ratings';
import { cleanText } from './chat-filter';
import { MatchQueue, type QueueEntry, cleanSkin } from './matchmaking';
import { type Identity, verifyTicket } from './tickets';

export type TetrisMode = 'battle' | 'race' | 'duel';
export const MODES: TetrisMode[] = ['battle', 'race', 'duel'];
export type Phase = 'waiting' | 'countdown' | 'playing' | 'over';
export type Seat = 0 | 1 | 2 | 3;
export type OverReason = 'topout' | 'race' | 'left' | 'score';
/** Infinite's modifiers (the game's MODS), which a casual duel room can play with */
export const MOD_CODES = ['NH', 'NG', 'IN', 'GB', 'NN', 'QL', 'FS', 'CW'] as const;
/** the most players in a casual room */
export const ROOM_SEATS = 4;

export type TetrisClientMessage =
  /** v: 2 makes a room for 2–4 players that the host starts (v: 3 the lobby kind, with a
   *  name and a size); mods: a duel room's modifiers */
  | {
      type: 't-create';
      mode: TetrisMode;
      ticket?: string;
      skin?: string;
      v?: number;
      mods?: string[];
      public?: boolean;
      name?: string;
      size?: number;
    }
  /** id: a room's code (any case) or an old link's id */
  | { type: 't-join'; id: string; token?: string; ticket?: string; skin?: string }
  /** get the public rooms (t-rooms), and updates until t-unbrowse or entering a room */
  | { type: 't-browse' }
  | { type: 't-unbrowse' }
  /** watch a lobby room (id: its code) */
  | { type: 't-watch'; id: string; ticket?: string }
  /** a watcher takes a free seat (they play from the next round) */
  | { type: 't-sit' }
  /** lobby rooms: ready for the next round, or not */
  | { type: 't-ready'; on: boolean }
  /** lobby rooms: the host changes the room between rounds (anything left out stays) */
  | { type: 't-settings'; mode?: TetrisMode; mods?: string[]; public?: boolean; size?: number; name?: string }
  | { type: 't-chat'; text: string }
  /** look for a rated opponent (signed-in players only) */
  | { type: 't-queue'; mode: TetrisMode; ticket?: string; mobile?: boolean; skin?: string }
  | { type: 't-unqueue' }
  /** b: the board, 200 digits (row by row, 0 = empty); p: the falling piece's [row, col] cells */
  | { type: 't-board'; b: string; p?: [number, number][]; lines?: number; score?: number; pending?: number }
  | { type: 't-attack'; n: number }
  | { type: 't-lines'; n: number }
  /** topped out; score: the final score (a duel) */
  | { type: 't-dead'; score?: number }
  /** the host starts the next round (rooms for 2–4) */
  | { type: 't-begin' }
  | { type: 't-rematch' }
  | { type: 't-leave' };

export type TetrisServerMessage =
  | {
      type: 't-room';
      id: string;
      /** '' for a watcher */
      token: string;
      /** null: watching */
      seat: Seat | null;
      mode: TetrisMode;
      phase: Phase;
      rated: boolean;
      /** 2 (1v1) or 4 (a room); the arrays below have this many entries */
      maxSeats: number;
      /** true: a 1v1 that starts by itself; false: the host starts each round */
      autoStart: boolean;
      host: Seat | null;
      mods: string[];
      /** listed in the public rooms */
      public: boolean;
      /** who is playing the round under way (someone who joined during it watches) */
      inRound: boolean[];
      names: (string | null)[];
      /** which seats hold the site's Owner (shown with a 👑) */
      owners: boolean[];
      connected: boolean[];
      ratings: (ShownRating | null)[];
      /** each seat's skin (null: classic) */
      skins: (string | null)[];
      /** the lobby kind (v: 3): ready, chat, a name and a size */
      lobby: boolean;
      name: string;
      /** the most players (lobby rooms: 2–4; otherwise maxSeats) */
      size: number;
      ready: boolean[];
      watchers: number;
      /** the latest chat, oldest first */
      chat: ChatLine[];
    }
  | {
      type: 't-presence';
      names: (string | null)[];
      /** which seats hold the site's Owner (shown with a 👑) */
      owners: boolean[];
      connected: boolean[];
      ratings: (ShownRating | null)[];
      /** each seat's skin (null: classic) */
      skins: (string | null)[];
      host: Seat | null;
      ready: boolean[];
      watchers: number;
    }
  /** the host changed the room */
  | { type: 't-settings'; name: string; mode: TetrisMode; mods: string[]; public: boolean; size: number }
  | ({ type: 't-chat' } & ChatLine)
  /** still looking for a rated opponent; searching = players looking in this mode */
  | { type: 't-queued'; mode: TetrisMode; searching: number }
  /** a rated match was scored: each seat's change */
  | { type: 't-ratings'; change: [RatingChangeShown, RatingChangeShown] }
  /** players: the seats playing this round */
  | { type: 't-start'; seed: number; countdownMs: number; round: number; players: Seat[] }
  /** seat: whose board this is */
  | { type: 't-opp'; seat: Seat; b: string; p: [number, number][]; lines: number; score: number; pending: number }
  | { type: 't-garbage'; n: number; hole: number }
  /** a player is out of the round; place: where they finished (not known yet in a duel) */
  | { type: 't-out'; seat: Seat; reason: 'topout' | 'left'; score: number; place: number | null }
  /** standings: the round's players, best first; scores: each seat's score */
  | { type: 't-over'; winner: Seat; reason: OverReason; standings: Seat[]; scores: number[] }
  | { type: 't-rematch'; by: Seat }
  /** the rooms to show: waiting ones first */
  | { type: 't-rooms'; rooms: RoomListing[] }
  | { type: 't-error'; message: string; fatal?: boolean };

/** a line of room chat; seat null: a watcher */
export interface ChatLine {
  name: string;
  seat: Seat | null;
  text: string;
}

/** a room, as the room list shows it */
export interface RoomListing {
  /** '' for a private room (joining it asks for the code) */
  code: string;
  mode: TetrisMode;
  mods: string[];
  players: number;
  /** the most players */
  maxSeats: number;
  name: string;
  private: boolean;
  full: boolean;
  watchers: number;
  /** the host's name */
  host: string | null;
  phase: 'waiting' | 'playing';
}

export interface TetrisConn {
  send(msg: TetrisServerMessage): void;
}

interface SeatInfo {
  token: string;
  name: string;
  conns: Set<TetrisConn>;
  /** rated matches: the signed-in player and their rating in this mode */
  who: Identity | null;
  rating: ShownRating | null;
  /** the skin they play in, shown to the other players */
  skin: string | null;
}

export const poolOf = (mode: TetrisMode): Pool =>
  mode === 'battle' ? 'tetris-battle' : mode === 'race' ? 'tetris-race' : 'tetris-duel';
/** Rated matches are played in leagues: phone players only meet phone players. */
type QueueKey = TetrisMode | `${TetrisMode}-mobile`;
const QUEUE_KEYS: QueueKey[] = ['battle', 'race', 'duel', 'battle-mobile', 'race-mobile', 'duel-mobile'];

const newId = (bytes: number) => randomBytes(bytes).toString('base64url');
/** room codes: no 0/O or 1/I, so a code read aloud or off a screen is typed right */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
/** 32 letters, so each random byte picks one evenly */
const newCode = () => Array.from(randomBytes(CODE_LENGTH), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
/** The room list is sent at most this often while rooms change. */
export const ROOM_LIST_GAP_MS = 500;
export const ROOM_LIST_MAX = 50;
/** room chat: the longest line, the gap between one player's lines, the lines kept for newcomers */
export const CHAT_MAX = 120;
export const CHAT_GAP_MS = 900;
export const CHAT_KEEP = 30;
export const ROOM_NAME_MAX = 24;
const int = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null;
/** the known modifier codes in a list, each once, in the game's order */
export const cleanMods = (v: unknown): string[] =>
  Array.isArray(v) ? MOD_CODES.filter((code) => v.includes(code)) : [];

export const COUNTDOWN_MS = 3000;
/** A player who stays disconnected this long during a round is out of it. */
export const FORFEIT_MS = 30_000;
/** Rooms with nobody connected are removed after this long without activity. */
export const TETRIS_IDLE_MS = 30 * 60 * 1000;
export const RACE_LINES = 40;
/** Fair play: no one clears 40 lines faster than this (the world record is about 14 s), so an earlier claim is ignored. */
export const MIN_RACE_MS = 12_000;
/** Fair play: garbage a seat may send, per line it has cleared, plus a little slack (the board report can trail the attack). */
export const ATTACK_PER_LINE = 10;
export const ATTACK_SLACK = 12;
/** the most one attack can send (a long combo multiplies a big clear's garbage) */
export const MAX_ATTACK = 30;
/** Fair play: a duel score can't be more than this per cleared line (a perfect-clear
 *  Tetris at level 30 with every modifier is well under it), plus slack for drop points. */
export const SCORE_PER_LINE = 60_000;
export const SCORE_SLACK = 20_000;
/** Fair play: a duel isn't won on score before this much play. */
export const MIN_DUEL_MS = 5_000;
/** Board updates closer together than this are dropped (about 20 a second at most). */
export const BOARD_MIN_GAP_MS = 45;
const COLS = 10;
const ROWS = 20;
const BOARD_RE = new RegExp(`^[0-8]{${COLS * ROWS}}$`);

type Timer = ReturnType<typeof setTimeout>;

export class TetrisRoom {
  /** 2 (a 1v1) or ROOM_SEATS (a room the host starts) */
  readonly maxSeats: number;
  /** a 1v1 that starts when both seats are filled, with a rematch both ask for */
  readonly autoStart: boolean;
  /** the modifiers everyone plays with (casual duel rooms only) */
  mods: string[];
  /** listed for everyone browsing, with its code (casual rooms only) */
  isPublic: boolean;
  /** the lobby kind (v: 3): a name, a size, ready, settings, chat and watchers */
  readonly lobby: boolean;
  name: string;
  /** the most players (lobby rooms: 2–4) */
  size: number;
  ready: boolean[];
  /** watchers' connections and names */
  readonly watchers = new Map<TetrisConn, string>();
  chat: ChatLine[] = [];
  private lastChatAt = new WeakMap<TetrisConn, number>();
  /** called when what the room list shows may have changed (set by the lobby) */
  onChange: (() => void) | null = null;
  seats: (SeatInfo | null)[];
  phase: Phase = 'waiting';
  seed = 0;
  round = 0;
  winner: Seat | null = null;
  lastActivity = Date.now();
  /** Resolves when a finished rated match's ratings are saved (for tests). */
  ratingDone: Promise<void> | null = null;
  /** this round got past the countdown (a rated round only counts then) */
  private played = false;
  private rematch: boolean[];
  private lastBoardAt: number[];
  /** fair play: when the round's play began, and each seat's cleared lines, garbage sent and score (as reported) */
  private playingAt = 0;
  private linesSeen: number[];
  private attackSent: number[];
  private scoreSeen: number[];
  /** this round: who plays it, who is still in, the order players went out in, and their final scores */
  private inRound: boolean[];
  private alive: boolean[];
  private out: Seat[] = [];
  private final: (number | null)[];
  /** players who left a room during a round: their seat is freed when it ends */
  private leaving = new Set<Seat>();
  private startTimer: Timer | null = null;
  private forfeitTimers: (Timer | null)[];

  constructor(
    readonly id: string,
    public mode: TetrisMode,
    readonly rated = false,
    private store: ArcadeStore | null = null,
    /** rated matches: phones' league */
    readonly mobile = false,
    /** rooms: 2–4 players, the host starts (casual only); mods: a duel room's modifiers */
    options: { rooms?: boolean; mods?: unknown; public?: boolean; lobby?: boolean; name?: unknown; size?: unknown } = {},
  ) {
    const rooms = !rated && (options.rooms === true || options.lobby === true);
    this.maxSeats = rooms ? ROOM_SEATS : 2;
    this.autoStart = !rooms;
    this.mods = rooms && mode === 'duel' ? cleanMods(options.mods) : [];
    this.isPublic = rooms && options.public === true;
    this.lobby = rooms && options.lobby === true;
    this.name = this.lobby ? cleanText(options.name, ROOM_NAME_MAX) : '';
    this.size = this.lobby ? (int(options.size, 2, ROOM_SEATS) ?? ROOM_SEATS) : this.maxSeats;
    this.seats = this.fresh(null);
    this.ready = this.fresh(false);
    this.rematch = this.fresh(false);
    this.lastBoardAt = this.fresh(0);
    this.linesSeen = this.fresh(0);
    this.attackSent = this.fresh(0);
    this.scoreSeen = this.fresh(0);
    this.inRound = this.fresh(false);
    this.alive = this.fresh(false);
    this.final = this.fresh(null);
    this.forfeitTimers = this.fresh(null);
  }

  private fresh<T>(v: T): T[] {
    return Array.from({ length: this.maxSeats }, () => v);
  }

  /** every seat number, taken or not */
  private all(): Seat[] {
    return this.seats.map((_, s) => s as Seat);
  }

  private get active(): boolean {
    return this.phase === 'countdown' || this.phase === 'playing';
  }

  /** Take a free seat; returns its token, or null if the room is full. */
  addSeat(name: string, who: Identity | null = null, rating: ShownRating | null = null): { seat: Seat; token: string } | null {
    const free = this.seats.findIndex((s) => !s);
    if (free < 0 || this.players() >= this.size) return null;
    const seat = free as Seat;
    const token = newId(12);
    // a room's guests are told apart by their seat: Guest 1, Guest 2…
    if (!this.autoStart && !who && name === 'Guest') name = `Guest ${seat + 1}`;
    this.seats[seat] = { token, name, conns: new Set(), who, rating, skin: null };
    this.ready[seat] = false;
    if (this.lobby && !this.name) this.name = cleanText(`${name}’s room`, ROOM_NAME_MAX);
    return { seat, token };
  }

  /** seats taken */
  players(): number {
    return this.seats.filter(Boolean).length;
  }

  isWatching(conn: TetrisConn): boolean {
    return this.watchers.has(conn);
  }

  /** Watch the room (lobby rooms): every board and message, no playing. */
  watch(conn: TetrisConn, name: string): void {
    this.watchers.set(conn, name);
    this.lastActivity = Date.now();
    conn.send(this.roomMessage(null, ''));
    this.broadcastPresence();
    this.changed();
  }

  seatOf(conn: TetrisConn): Seat | null {
    const found = this.seats.findIndex((s) => s?.conns.has(conn));
    return found < 0 ? null : (found as Seat);
  }

  seatByToken(token: unknown): Seat | null {
    if (typeof token !== 'string') return null;
    const found = this.seats.findIndex((s) => s?.token === token);
    return found < 0 ? null : (found as Seat);
  }

  /** who starts the rounds: the first seat with someone connected (else the first taken) */
  host(): Seat | null {
    if (this.autoStart) return null;
    const here = this.seats.findIndex((s) => s && s.conns.size > 0);
    if (here >= 0) return here as Seat;
    const taken = this.seats.findIndex((s) => s);
    return taken < 0 ? null : (taken as Seat);
  }

  attach(conn: TetrisConn, seat: Seat): void {
    const info = this.seats[seat]!;
    const wasAway = info.conns.size === 0;
    info.conns.add(conn);
    this.lastActivity = Date.now();
    const timer = this.forfeitTimers[seat];
    if (timer) clearTimeout(timer);
    this.forfeitTimers[seat] = null;
    conn.send(this.roomMessage(seat, info.token));
    if (wasAway) {
      this.broadcastPresence();
      this.changed();
    }
    // a 1v1's seats taken for the first time: start the first round
    if (this.autoStart && this.phase === 'waiting' && this.seats.every(Boolean)) this.start();
  }

  /** the t-room message for a seat (null: a watcher) */
  private roomMessage(seat: Seat | null, token: string): TetrisServerMessage {
    return {
      type: 't-room',
      id: this.id,
      token,
      seat,
      mode: this.mode,
      phase: this.phase,
      rated: this.rated,
      maxSeats: this.maxSeats,
      autoStart: this.autoStart,
      host: this.host(),
      mods: this.mods,
      public: this.isPublic,
      inRound: this.inRound.slice(),
      names: this.names(),
      owners: this.owners(),
      connected: this.connected(),
      ratings: this.ratings(),
      skins: this.skins(),
      lobby: this.lobby,
      name: this.name,
      size: this.size,
      ready: this.ready.slice(),
      watchers: this.watchers.size,
      chat: this.chat.slice(),
    };
  }

  detach(conn: TetrisConn): void {
    if (this.watchers.delete(conn)) {
      this.lastActivity = Date.now();
      this.broadcastPresence();
      this.changed();
      return;
    }
    const seat = this.seatOf(conn);
    if (seat === null) return;
    const info = this.seats[seat]!;
    info.conns.delete(conn);
    this.lastActivity = Date.now();
    if (info.conns.size > 0) return;
    this.broadcastPresence();
    this.changed();
    if (this.active && this.inRound[seat] && this.alive[seat]) this.forfeitClock(seat);
  }

  /** someone playing or watching is connected */
  hasConnections(): boolean {
    return this.watchers.size > 0 || this.seats.some((s) => s && s.conns.size > 0);
  }

  /** the room as the public list shows it */
  listing(): RoomListing {
    const host = this.host();
    return {
      code: this.isPublic ? this.id : '',
      mode: this.mode,
      mods: this.mods,
      players: this.players(),
      maxSeats: this.size,
      name: this.name,
      private: !this.isPublic,
      full: this.players() >= this.size,
      watchers: this.watchers.size,
      host: host === null ? null : (this.seats[host]?.name ?? null),
      phase: this.phase === 'waiting' || this.phase === 'over' ? 'waiting' : 'playing',
    };
  }

  /** listed: someone here, and a lobby room (private and full ones too) or a public one with a seat free */
  listed(): boolean {
    if (!this.hasConnections()) return false;
    return this.lobby || (this.isPublic && this.players() < this.size);
  }

  private changed(): void {
    this.onChange?.();
  }

  names(): (string | null)[] {
    return this.seats.map((s) => s?.name ?? null);
  }

  owners(): boolean[] {
    return this.seats.map((s) => Boolean(s?.who?.owner));
  }

  connected(): boolean[] {
    return this.seats.map((s) => Boolean(s?.conns.size));
  }

  skins(): (string | null)[] {
    return this.seats.map((s) => s?.skin ?? null);
  }

  /** the skin a seat's player uses (from their latest connection) */
  setSkin(seat: Seat, skin: string | null): void {
    const info = this.seats[seat];
    if (info && skin) info.skin = skin;
  }

  ratings(): (ShownRating | null)[] {
    return this.seats.map((s) => s?.rating ?? null);
  }

  // ── actions (each returns an error message, or null) ──

  board(seat: Seat, msg: Extract<TetrisClientMessage, { type: 't-board' }>, now = Date.now()): string | null {
    if (this.phase !== 'playing' && this.phase !== 'over') return null; // stale update: ignore quietly
    if (now - this.lastBoardAt[seat] < BOARD_MIN_GAP_MS) return null;
    if (typeof msg.b !== 'string' || !BOARD_RE.test(msg.b)) return 'Bad board';
    const cells: [number, number][] = [];
    if (Array.isArray(msg.p)) {
      for (const cell of msg.p.slice(0, 4)) {
        const r = Array.isArray(cell) ? int(cell[0], -4, ROWS - 1) : null;
        const c = Array.isArray(cell) ? int(cell[1], 0, COLS - 1) : null;
        if (r !== null && c !== null) cells.push([r, c]);
      }
    }
    this.lastBoardAt[seat] = now;
    this.noteLines(seat, msg.lines);
    if (this.phase === 'playing' && this.alive[seat]) this.noteScore(seat, msg.score);
    const update: TetrisServerMessage = {
      type: 't-opp',
      seat,
      b: msg.b,
      p: cells,
      lines: int(msg.lines, 0, 100_000) ?? 0,
      score: int(msg.score, 0, 100_000_000) ?? 0,
      pending: int(msg.pending, 0, 999) ?? 0,
    };
    for (const other of this.all()) if (other !== seat) this.sendTo(other, update);
    for (const conn of this.watchers.keys()) conn.send(update);
    if (this.mode === 'duel') this.check(now);
    return null;
  }

  attack(seat: Seat, n: unknown): string | null {
    if (this.mode !== 'battle') return this.mode === 'race' ? 'No attacks in a race' : 'No attacks in a duel';
    if (this.phase !== 'playing' || !this.alive[seat]) return null;
    const lines = int(n, 1, MAX_ATTACK);
    if (lines === null) return 'Bad attack';
    // fair play: garbage has to come from cleared lines; more than that is dropped quietly
    if (this.attackSent[seat] + lines > this.linesSeen[seat] * ATTACK_PER_LINE + ATTACK_SLACK) return null;
    const targets = this.living().filter((s) => s !== seat);
    if (targets.length === 0) return null;
    this.attackSent[seat] += lines;
    const target = targets[Math.floor(Math.random() * targets.length)];
    this.sendTo(target, { type: 't-garbage', n: lines, hole: Math.floor(Math.random() * COLS) });
    return null;
  }

  lines(seat: Seat, n: unknown, now = Date.now()): string | null {
    if (this.phase !== 'playing') return null;
    const count = int(n, 0, 100_000);
    if (count === null) return 'Bad line count';
    this.noteLines(seat, count);
    // fair play: a finish faster than anyone can play is ignored
    if (this.mode === 'race' && this.alive[seat] && count >= RACE_LINES && now - this.playingAt >= MIN_RACE_MS) {
      this.finish(seat, 'race');
    }
    return null;
  }

  /** the most lines a seat has reported (boards and line counts) */
  private noteLines(seat: Seat, n: unknown): void {
    const count = int(n, 0, 100_000);
    if (count !== null && count > this.linesSeen[seat]) this.linesSeen[seat] = count;
  }

  /** a duel score, if it's believable: it never goes down, and it's paid for by cleared lines */
  private noteScore(seat: Seat, n: unknown): void {
    const value = int(n, 0, 100_000_000);
    if (value === null || value < this.scoreSeen[seat]) return;
    if (value > this.linesSeen[seat] * SCORE_PER_LINE + SCORE_SLACK) return;
    this.scoreSeen[seat] = value;
  }

  dead(seat: Seat, score?: unknown): string | null {
    if (!this.active || !this.inRound[seat]) return null;
    if (this.mode === 'duel') this.noteScore(seat, score);
    this.knockOut(seat, 'topout');
    return null;
  }

  /** A room's host starts the next round. */
  begin(seat: Seat): string | null {
    if (this.autoStart) return 'This match starts by itself';
    if (this.active) return 'A round is already on';
    if (seat !== this.host()) return 'Only the host can start';
    if (this.connected().filter(Boolean).length < 2) return 'Wait for someone to join';
    if (this.lobby && this.all().some((s) => s !== seat && this.seats[s]?.conns.size && !this.ready[s])) {
      return 'Wait until everyone is ready';
    }
    this.start();
    return null;
  }

  /** Lobby rooms: ready for the next round, or not. */
  setReady(seat: Seat, on: unknown): string | null {
    if (!this.lobby) return 'This room has no ready';
    if (this.active) return null;
    this.ready[seat] = on === true;
    this.broadcastPresence();
    return null;
  }

  /** Lobby rooms: the host changes the room between rounds. Everyone is unready again. */
  settings(seat: Seat, msg: Extract<TetrisClientMessage, { type: 't-settings' }>): string | null {
    if (!this.lobby) return 'This room can’t be changed';
    if (seat !== this.host()) return 'Only the host can change the room';
    if (this.active) return 'Wait for the round to end';
    if (msg.mode !== undefined) {
      if (!MODES.includes(msg.mode)) return 'Unknown mode';
      this.mode = msg.mode;
    }
    if (msg.size !== undefined) {
      const size = int(msg.size, 2, ROOM_SEATS);
      if (size === null) return 'Rooms are for 2 to 4 players';
      if (size < this.players()) return 'More players are here already';
      this.size = size;
    }
    if (msg.name !== undefined) this.name = cleanText(msg.name, ROOM_NAME_MAX) || this.name;
    if (msg.public !== undefined) this.isPublic = msg.public === true;
    this.mods = this.mode === 'duel' ? (msg.mods !== undefined ? cleanMods(msg.mods) : this.mods) : [];
    this.ready = this.fresh(false);
    this.broadcast({ type: 't-settings', name: this.name, mode: this.mode, mods: this.mods, public: this.isPublic, size: this.size });
    this.broadcastPresence();
    this.changed();
    return null;
  }

  /** Lobby rooms: a line of chat from a player or a watcher (filtered, and not too often). */
  say(conn: TetrisConn, text: unknown, now = Date.now()): string | null {
    if (!this.lobby) return 'This room has no chat';
    const seat = this.seatOf(conn);
    const name = seat !== null ? this.seats[seat]!.name : this.watchers.get(conn);
    if (name === undefined) return null;
    const line = cleanText(text, CHAT_MAX);
    if (!line) return null;
    if (now - (this.lastChatAt.get(conn) ?? -Infinity) < CHAT_GAP_MS) return 'Slow down a little';
    this.lastChatAt.set(conn, now);
    const said: ChatLine = { name, seat, text: line };
    this.chat.push(said);
    if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
    this.broadcast({ type: 't-chat', ...said });
    return null;
  }

  askRematch(seat: Seat): string | null {
    if (!this.autoStart) return 'The host starts the next round';
    if (this.phase !== 'over') return 'The match isn’t over';
    this.rematch[seat] = true;
    const taken = this.all().filter((s) => this.seats[s]);
    if (taken.every((s) => this.rematch[s])) this.start();
    else for (const s of taken) if (s !== seat) this.sendTo(s, { type: 't-rematch', by: seat });
    return null;
  }

  /** Leaving during a round puts you out of it; in a room, your seat is freed for someone else. */
  leave(seat: Seat): void {
    if (this.active && this.inRound[seat]) this.knockOut(seat, 'left');
    if (this.autoStart) return;
    if (this.active) this.leaving.add(seat);
    else this.release(seat);
  }

  dispose(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    for (const t of this.forfeitTimers) if (t) clearTimeout(t);
    this.startTimer = null;
    this.forfeitTimers = this.fresh(null);
  }

  // ── internals ──

  private start(): void {
    this.round += 1;
    this.ready = this.fresh(false);
    this.seed = Math.floor(Math.random() * 0x7fffffff);
    this.phase = 'countdown';
    this.winner = null;
    this.rematch = this.fresh(false);
    this.lastBoardAt = this.fresh(0);
    this.linesSeen = this.fresh(0);
    this.attackSent = this.fresh(0);
    this.scoreSeen = this.fresh(0);
    this.final = this.fresh(null);
    this.out = [];
    // a 1v1 plays both seats (someone away has their clock running); a room plays whoever is here
    this.inRound = this.seats.map((s) => Boolean(s) && (this.autoStart || s!.conns.size > 0));
    this.alive = this.inRound.slice();
    this.played = false;
    this.changed();
    const players = this.all().filter((s) => this.inRound[s]);
    this.broadcast({ type: 't-start', seed: this.seed, countdownMs: COUNTDOWN_MS, round: this.round, players });
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      if (this.phase === 'countdown') {
        this.phase = 'playing';
        this.playingAt = Date.now();
        this.played = true;
      }
    }, COUNTDOWN_MS);
    // someone already gone when the round starts: their clock to come back runs now
    for (const seat of players) {
      if (this.seats[seat]?.conns.size === 0 && !this.forfeitTimers[seat]) this.forfeitClock(seat);
    }
  }

  private forfeitClock(seat: Seat): void {
    const timer = this.forfeitTimers[seat];
    if (timer) clearTimeout(timer);
    this.forfeitTimers[seat] = setTimeout(() => {
      this.forfeitTimers[seat] = null;
      if (this.seats[seat]?.conns.size === 0) this.knockOut(seat, 'left');
    }, FORFEIT_MS);
  }

  /** the round's players still in it */
  private living(): Seat[] {
    return this.all().filter((s) => this.inRound[s] && this.alive[s]);
  }

  private knockOut(seat: Seat, reason: 'topout' | 'left'): void {
    if (!this.active || !this.inRound[seat] || !this.alive[seat]) return;
    this.alive[seat] = false;
    this.out.push(seat);
    this.final[seat] = this.scoreSeen[seat];
    const timer = this.forfeitTimers[seat];
    if (timer) clearTimeout(timer);
    this.forfeitTimers[seat] = null;
    const left = this.living().length;
    this.broadcast({
      type: 't-out',
      seat,
      reason,
      score: this.scoreSeen[seat],
      place: this.mode === 'duel' ? null : left + 1,
    });
    this.check(Date.now(), reason);
  }

  /** has the round been decided? */
  private check(now: number, reason: OverReason = 'topout'): void {
    if (!this.active) return;
    const living = this.living();
    if (this.mode !== 'duel') {
      // last one standing (or, everyone out at once, the last to go)
      if (living.length <= 1) this.finish(living[0] ?? this.out[this.out.length - 1], reason);
      return;
    }
    if (living.length === 0) {
      this.finish(this.duelOrder()[0], 'score');
      return;
    }
    // one player left, and already past every finished score: no need to wait for them
    if (living.length === 1 && this.out.length > 0 && this.phase === 'playing' && now - this.playingAt >= MIN_DUEL_MS) {
      const best = Math.max(...this.out.map((s) => this.final[s] ?? 0));
      if (this.scoreSeen[living[0]] > best) this.finish(living[0], 'score');
    }
  }

  /** a duel's players, best first: the higher score, and on a tie whoever lasted longer */
  private duelOrder(): Seat[] {
    const lasted = (s: Seat) => (this.alive[s] ? Infinity : this.out.indexOf(s));
    const score = (s: Seat) => this.final[s] ?? this.scoreSeen[s];
    return this.all()
      .filter((s) => this.inRound[s])
      .sort((a, b) => score(b) - score(a) || lasted(b) - lasted(a));
  }

  /** the round's players, best first */
  private standings(winner: Seat): Seat[] {
    if (this.mode === 'duel') return [winner, ...this.duelOrder().filter((s) => s !== winner)];
    // still playing when it ended (a race won): more lines first; then those out, the last out first
    const still = this.living()
      .filter((s) => s !== winner)
      .sort((a, b) => this.linesSeen[b] - this.linesSeen[a]);
    const gone = [...this.out].reverse().filter((s) => s !== winner);
    return [winner, ...still, ...gone];
  }

  private finish(winner: Seat, reason: OverReason): void {
    if (!this.active) return;
    this.phase = 'over';
    this.winner = winner;
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    for (const t of this.forfeitTimers) if (t) clearTimeout(t);
    this.forfeitTimers = this.fresh(null);
    this.broadcast({ type: 't-over', winner, reason, standings: this.standings(winner), scores: this.scoreSeen.slice() });
    for (const seat of this.leaving) this.release(seat);
    this.leaving.clear();
    this.changed();
    if (this.rated && this.played) this.ratingDone = this.rate(winner, reason);
  }

  /** a room's seat is free again (its player left) */
  private release(seat: Seat): void {
    if (!this.seats[seat]) return;
    this.seats[seat] = null;
    this.rematch[seat] = false;
    this.ready[seat] = false;
    this.broadcastPresence();
    this.changed();
  }

  /** Rate the match, save both players and tell them. */
  private async rate(winner: Seat, reason: OverReason): Promise<void> {
    const a = this.seats[0]?.who;
    const b = this.seats[1]?.who;
    if (!this.store || !a || !b || a.uid === b.uid || winner > 1) return;
    try {
      const { change, after } = await rateMatch(
        this.store,
        leagueId(poolOf(this.mode), this.mobile),
        this.id,
        [a, b],
        winner as 0 | 1,
        reason,
      );
      this.seats[0]!.rating = shown(after[0]);
      this.seats[1]!.rating = shown(after[1]);
      this.broadcast({ type: 't-ratings', change });
      this.broadcastPresence();
    } catch (err) {
      console.error(`Saving ratings for Tetris match ${this.id} failed`, err);
    }
  }

  private sendTo(seat: Seat, msg: TetrisServerMessage): void {
    for (const conn of this.seats[seat]?.conns ?? []) conn.send(msg);
  }

  /** to every player and watcher */
  private broadcast(msg: TetrisServerMessage): void {
    for (const seat of this.all()) this.sendTo(seat, msg);
    for (const conn of this.watchers.keys()) conn.send(msg);
  }

  private broadcastPresence(): void {
    this.broadcast({
      type: 't-presence',
      names: this.names(),
      owners: this.owners(),
      connected: this.connected(),
      ratings: this.ratings(),
      skins: this.skins(),
      host: this.host(),
      ready: this.ready.slice(),
      watchers: this.watchers.size,
    });
  }
}

// ── Lobby: all Tetris rooms, and which room each connection is in ───────────

export class TetrisLobby {
  readonly rooms = new Map<string, TetrisRoom>();
  private where = new Map<TetrisConn, TetrisRoom>();
  /** the skin each connection reported (create / join / queue): the other players see it */
  private skinOf = new WeakMap<TetrisConn, string>();
  readonly queues: Record<QueueKey, MatchQueue<TetrisConn>>;
  /** what each searching player's rating looks like (shown in the match) */
  private searching = new Map<TetrisConn, { key: QueueKey; rating: ShownRating | null }>();
  /** connections looking at the public room list, and the pending update */
  private browsers = new Set<TetrisConn>();
  private listTimer: Timer | null = null;

  constructor(
    private ticketSecret?: string,
    readonly store: ArcadeStore = memoryArcadeStore(),
  ) {
    const queue = (mode: TetrisMode, mobile: boolean) =>
      new MatchQueue<TetrisConn>(
        (a, b) => this.startRated(mode, mobile, a, b),
        (entries) => {
          for (const e of entries) e.conn.send({ type: 't-queued', mode, searching: entries.length });
        },
      );
    this.queues = {
      battle: queue('battle', false),
      race: queue('race', false),
      duel: queue('duel', false),
      'battle-mobile': queue('battle', true),
      'race-mobile': queue('race', true),
      'duel-mobile': queue('duel', true),
    };
  }

  private who(ticket: unknown): Identity | null {
    return verifyTicket(ticket, this.ticketSecret);
  }

  /** Look for a rated opponent. */
  private async enqueue(conn: TetrisConn, mode: TetrisMode, ticket: unknown, mobile: boolean): Promise<void> {
    if (!MODES.includes(mode)) return conn.send({ type: 't-error', message: 'Unknown mode' });
    const who = this.who(ticket);
    if (!who) return conn.send({ type: 't-error', message: 'Sign in on the site to play rated games.', fatal: true });
    this.disconnect(conn); // out of any room or other search
    const key: QueueKey = mobile ? `${mode}-mobile` : mode;
    this.searching.set(conn, { key, rating: null });
    let rating = 800;
    try {
      const rec = await ratingOf(this.store, who.uid, leagueId(poolOf(mode), mobile));
      rating = rec.r;
      const wanted = this.searching.get(conn);
      if (wanted?.key !== key) return; // cancelled meanwhile
      wanted.rating = shown(rec);
    } catch (err) {
      console.error('Loading a rating failed', err);
      if (this.searching.get(conn)?.key !== key) return;
    }
    this.queues[key].add({ conn, who, rating, since: Date.now() });
  }

  private startRated(mode: TetrisMode, mobile: boolean, a: QueueEntry<TetrisConn>, b: QueueEntry<TetrisConn>): void {
    let id = newId(6);
    while (this.rooms.has(id)) id = newId(6);
    const room = new TetrisRoom(id, mode, true, this.store, mobile);
    this.rooms.set(id, room);
    room.addSeat(a.who.name, a.who, this.searching.get(a.conn)?.rating ?? null);
    room.addSeat(b.who.name, b.who, this.searching.get(b.conn)?.rating ?? null);
    this.searching.delete(a.conn);
    this.searching.delete(b.conn);
    this.enter(a.conn, room, 0);
    this.enter(b.conn, room, 1);
  }

  private nameFrom(ticket: unknown): string {
    const who: Identity | null = verifyTicket(ticket, this.ticketSecret);
    return who?.name ?? 'Guest';
  }

  handle(conn: TetrisConn, msg: TetrisClientMessage): void {
    if ('skin' in msg) {
      const skin = cleanSkin(msg.skin);
      if (skin) this.skinOf.set(conn, skin);
    }
    switch (msg.type) {
      case 't-queue':
        void this.enqueue(conn, msg.mode, msg.ticket, msg.mobile === true);
        return;
      case 't-unqueue':
        this.stopSearching(conn);
        return;
      case 't-create': {
        if (!MODES.includes(msg.mode)) return conn.send({ type: 't-error', message: 'Unknown mode' });
        // rooms for 2–4 get a code to type; old clients' 1v1s keep a link id
        const lobby = msg.v === 3;
        const rooms = msg.v === 2 || lobby;
        const make = rooms ? newCode : () => newId(6);
        let id = make();
        while (this.rooms.has(id)) id = make();
        const room = new TetrisRoom(id, msg.mode, false, null, false, {
          rooms,
          lobby,
          mods: msg.mods,
          public: msg.public === true,
          name: msg.name,
          size: msg.size,
        });
        this.rooms.set(id, room);
        if (rooms) room.onChange = () => this.roomsChanged();
        const { seat } = room.addSeat(this.nameFrom(msg.ticket))!;
        this.enter(conn, room, seat);
        return;
      }
      case 't-join': {
        // a typed code may be in lower case or have spaces around it
        const id = typeof msg.id === 'string' ? msg.id.trim() : '';
        const room = this.rooms.get(id) ?? this.rooms.get(id.toUpperCase());
        if (!room) return conn.send({ type: 't-error', message: 'Match not found', fatal: true });
        let seat = room.seatByToken(msg.token);
        if (seat === null) {
          const taken = room.addSeat(this.nameFrom(msg.ticket));
          if (!taken) {
            const message = room.maxSeats === 2 ? 'This match already has two players' : `This room is full (${room.size} players)`;
            return conn.send({ type: 't-error', message, fatal: true });
          }
          seat = taken.seat;
        }
        this.enter(conn, room, seat);
        return;
      }
      case 't-browse':
        this.browsers.add(conn);
        conn.send({ type: 't-rooms', rooms: this.publicRooms() });
        return;
      case 't-unbrowse':
        this.browsers.delete(conn);
        return;
      case 't-watch': {
        const id = typeof msg.id === 'string' ? msg.id.trim().toUpperCase() : '';
        const room = this.rooms.get(id);
        if (!room) return conn.send({ type: 't-error', message: 'Room not found', fatal: true });
        if (!room.lobby) return conn.send({ type: 't-error', message: 'This room can’t be watched', fatal: true });
        this.leaveAll(conn);
        this.where.set(conn, room);
        const who = this.who(msg.ticket);
        room.watch(conn, who?.name ?? 'Watcher');
        return;
      }
    }

    const room = this.where.get(conn);
    if (room?.isWatching(conn)) {
      // watchers chat, take a seat or go
      room.lastActivity = Date.now();
      if (msg.type === 't-chat') {
        const error = room.say(conn, msg.text);
        if (error) conn.send({ type: 't-error', message: error });
      } else if (msg.type === 't-sit') {
        const name = room.watchers.get(conn)!;
        const taken = room.addSeat(name === 'Watcher' ? 'Guest' : name);
        if (!taken) return conn.send({ type: 't-error', message: 'No free seat' });
        this.enter(conn, room, taken.seat);
      } else if (msg.type === 't-leave') {
        this.disconnect(conn);
        if (!room.hasConnections() && room.phase === 'waiting') this.remove(room);
      }
      return;
    }
    const seat = room?.seatOf(conn) ?? null;
    if (!room || seat === null) return conn.send({ type: 't-error', message: 'Join a match first' });
    room.lastActivity = Date.now();

    let error: string | null = null;
    switch (msg.type) {
      case 't-board':
        error = room.board(seat, msg);
        break;
      case 't-attack':
        error = room.attack(seat, msg.n);
        break;
      case 't-lines':
        error = room.lines(seat, msg.n);
        break;
      case 't-dead':
        error = room.dead(seat, msg.score);
        break;
      case 't-begin':
        error = room.begin(seat);
        break;
      case 't-rematch':
        error = room.askRematch(seat);
        break;
      case 't-ready':
        error = room.setReady(seat, msg.on);
        break;
      case 't-settings':
        error = room.settings(seat, msg);
        break;
      case 't-chat':
        error = room.say(conn, msg.text);
        break;
      case 't-sit':
        break; // already seated
      case 't-leave':
        room.leave(seat);
        this.disconnect(conn);
        if (room.phase === 'waiting' && !room.hasConnections()) this.remove(room);
        break;
      default:
        error = 'Unknown message';
    }
    if (error) conn.send({ type: 't-error', message: error });
  }

  disconnect(conn: TetrisConn): void {
    this.browsers.delete(conn);
    this.stopSearching(conn);
    this.where.get(conn)?.detach(conn);
    this.where.delete(conn);
  }

  private stopSearching(conn: TetrisConn): void {
    this.searching.delete(conn);
    for (const key of QUEUE_KEYS) this.queues[key].remove(conn);
  }

  dispose(): void {
    for (const key of QUEUE_KEYS) this.queues[key].dispose();
    for (const room of this.rooms.values()) room.dispose();
    if (this.listTimer) clearTimeout(this.listTimer);
    this.listTimer = null;
  }

  /** the listed rooms (see TetrisRoom.listed): waiting ones first, then the newest */
  publicRooms(): RoomListing[] {
    const listed = [...this.rooms.values()].filter((r) => r.listed()).reverse();
    const waiting = listed.filter((r) => r.phase === 'waiting' || r.phase === 'over');
    const playing = listed.filter((r) => !waiting.includes(r));
    return [...waiting, ...playing].slice(0, ROOM_LIST_MAX).map((r) => r.listing());
  }

  /** a public room changed: send the list to everyone browsing (at most every ROOM_LIST_GAP_MS) */
  private roomsChanged(): void {
    if (this.listTimer || this.browsers.size === 0) return;
    this.listTimer = setTimeout(() => {
      this.listTimer = null;
      const rooms = this.publicRooms();
      for (const conn of this.browsers) conn.send({ type: 't-rooms', rooms });
    }, ROOM_LIST_GAP_MS);
  }

  /** Remove rooms nobody has been in for a while. */
  sweep(now = Date.now()): void {
    for (const room of this.rooms.values()) {
      if (!room.hasConnections() && now - room.lastActivity > TETRIS_IDLE_MS) this.remove(room);
    }
  }

  private remove(room: TetrisRoom): void {
    room.dispose();
    this.rooms.delete(room.id);
    if (room.onChange) this.roomsChanged();
  }

  /** out of the room list, any search and any room (or watching) */
  private leaveAll(conn: TetrisConn): void {
    this.browsers.delete(conn);
    this.stopSearching(conn);
    this.where.get(conn)?.detach(conn);
    this.where.delete(conn);
  }

  private enter(conn: TetrisConn, room: TetrisRoom, seat: Seat): void {
    this.leaveAll(conn);
    this.where.set(conn, room);
    room.setSkin(seat, this.skinOf.get(conn) ?? null);
    room.attach(conn, seat);
  }
}
