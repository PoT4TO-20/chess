// ─────────────────────────────────────────────────────────────────────────────
//  UI layer: renders the board and turns clicks/drags into engine calls.
//  You don't need to touch this file. It only uses the ChessGame interface,
//  so whatever you do inside game.ts, this keeps working.
// ─────────────────────────────────────────────────────────────────────────────

import './style.css';
import { Game } from '../game';
import { NotImplementedError } from '../todo';
import { type ChessGame, type Color, type GameStatus, type Move, type Piece, type PieceType, type Square, START_FEN } from '../types';
import { OnlineClient } from '../net/client';
import type { ClientMessage, GameResult, GameState, ServerMessage } from '../net/protocol';
import { findMove, moveToUci } from '../net/uci';
import { FILES, squareName, toSan } from './notation';
import {
  type OnlineSession,
  goToSignIn,
  inviteLink,
  ratingText,
  MOBILE,
  readLobbyForm,
  renderAccount,
  renderClocks,
  renderOnlinePanel,
  setGameInUrl,
} from './online';
import { type Account, fetchAccount } from '../net/account';
import { SPEED_NAME, speedOf } from '../net/speed';
import { rankChangeText } from '../net/ranks';

/** The signed-in site account (for rated games), refreshed before creating/joining. */
let account: Account = { kind: 'unavailable' };
async function refreshAccount(): Promise<Account> {
  account = await fetchAccount();
  renderAccount(account);
  return account;
}
const ticketOf = (a: Account) => (a.kind === 'signed-in' ? a.ticket : undefined);

/** A player's name: their account name in online games, the bot and You against a bot, otherwise White/Black. */
const nameOf = (color: Color) =>
  ui.bot ? (color === ui.bot.color ? `${ui.bot.bot.avatar} ${ui.bot.bot.name}` : 'You') : ui.online?.players[color]?.name ?? COLOR_NAME[color];
import { pieceUrl } from './pieces';
import { type Premove, premoveTargets, projectBoard } from './premove';
import { applySlides, clearSlides, queueSlide, setSlidesEnabled } from './slides';
import {
  type MenuScreen,
  applyLook,
  closeMenu,
  menuBack,
  menuKey,
  onCancelSearch,
  openMenu,
  prefs,
  renderMenu,
  setBoardColour,
  togglePref,
} from './menu';
import { type SoundKind, isMuted, playSound, setMuted, unlockAudio } from './sound';
import { KEY_ACTIONS, type KeyAction, actionFor, bindKey, bindings, keyName, keyOf, resetKeys } from './keys';
import {
  askSite,
  markPracticeDone,
  onOpenLessons,
  practiceDoneHere,
  markWelcomed,
  saveLessons,
  saveProgress,
  saveTips,
  savedLessons,
  savedProgress,
  savedTips,
  tellSite,
  welcomedHere,
} from './practice';
import { BASICS, LESSONS, LESSON_BY_ID, type Lesson, TIERS, type Verdict, afterReply, blackReply, judge, spoiled } from './lessons';
import { type RankData, coach } from './coach';
import { engine } from '../bot/engine';
import { BOTS, BOT_BY_ID, type Bot, chooseMove, pickElo, searchFor, thinkDelay } from '../bot/bots';

/** True while a drag-and-drop is being completed: the piece is already where it was dropped, so no slide. */
let droppedByDrag = false;

/** Slide the rook too when castling (or un-castling, with `reverse`). */
function queueMoveSlides(move: Move, reverse = false): void {
  const slide = (a: Square, b: Square) => (reverse ? queueSlide(b, a) : queueSlide(a, b));
  slide(move.from, move.to);
  if (move.flag === 'castle') {
    const kingSide = move.to > move.from;
    slide(kingSide ? move.from + 3 : move.from - 4, kingSide ? move.from + 1 : move.from - 1);
  }
}

const PIECE_NAME: Record<PieceType, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const COLOR_NAME: Record<Color, string> = { w: 'White', b: 'Black' };
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

interface MoveRecord {
  move: Move;
  san: string;
  color: Color;
}

// ── App state (UI only; the chess state lives in your engine) ───────────────

const ui = {
  game: null as ChessGame | null,
  records: [] as MoveRecord[],
  selected: null as Square | null,
  /** True when the selected piece belongs to the side waiting to premove. */
  selectedIsPremove: false,
  flipped: false,
  /** Open promotion picker: the target square and what to do with the chosen piece. */
  promotion: null as { to: Square; pick: (type: PieceType) => void } | null,
  resultDismissed: false,
  /**
   * The color this browser plays online (null = spectating, or hotseat when
   * `online` is null). Opponent moves arrive through commit(move, { remote: true }), and
   * premoves then fire automatically.
   */
  myColor: null as Color | null,
  /** Queued premoves for one color, oldest first. */
  premoves: null as { color: Color; queue: Premove[] } | null,
  /** The online game, or null for local hotseat play. */
  online: null as OnlineSession | null,
  /** Resign needs a second click to confirm. */
  resignArmed: false,
  /** The lesson being played (as White), or null. See "Lessons" below. */
  lesson: null as LessonState | null,
  /** The game against a bot, or null. See "Bots" below. */
  bot: null as BotGame | null,
};

interface BotGame {
  bot: Bot;
  /** Its strength this game (inside the bot's range). */
  elo: number;
  /** The colour the bot plays. */
  color: Color;
  /** What the player picked: their colour, or random. */
  choice: Color | 'random';
  /** The position the game started from (for the engine). */
  fen: string;
  thinking: boolean;
  /** The player took a move back: a win then pays no win bonus. */
  tookBack: boolean;
  /** The engine couldn't load. */
  failed: boolean;
}

interface LessonState {
  lesson: Lesson;
  /** The step (0-based). */
  index: number;
  /** White moves played in this step. */
  whiteMoves: number;
  /** Stars still to collect (square names). */
  stars: Set<string>;
  /** The board is waiting: Black is answering, or the step just ended. */
  busy: boolean;
  /** Black is thinking in a premove step: White may queue a premove. */
  premoveOpen: boolean;
  /** The move being judged came from a premove. */
  viaPremove: boolean;
  /** "Show me" is playing: White's moves still to come. */
  demo: string[] | null;
  /** The lesson is finished (the "Lesson complete" card is up). */
  finished: boolean;
}

// Problems reported by the engine, shown in the notice box.
const todos = new Set<string>();
let actionErrors: string[] = [];
let renderErrors: string[] = [];
let constructorProblem: unknown = null;

function report(err: unknown, bucket: string[]): void {
  if (err instanceof NotImplementedError) {
    todos.add(err.step);
  } else {
    const msg = err instanceof Error ? err.message : String(err);
    if (!bucket.includes(msg)) bucket.push(msg);
    console.error(err);
  }
}

/** Call into the engine without letting an unfinished/buggy engine crash the UI. */
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (err) {
    report(err, renderErrors);
    return fallback;
  }
}

// ── DOM handles ─────────────────────────────────────────────────────────────

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const boardEl = $('#board');
const promotionEl = $('#promotion');
const promotionColumn = $('.promotion-column');
const resultEl = $('#result');
const noticeEl = $('#notice');
const statusEl = $('#status');
const moveListEl = $('#move-list');
const movesEmptyEl = $('#moves-empty');
const undoBtn = $<HTMLButtonElement>('[data-action="undo"]');
const resultPrimaryBtn = $<HTMLButtonElement>('#result-primary');
const soundBtn = $<HTMLButtonElement>('[data-action="sound"]');
const playerTop = $('#player-top');
const playerBottom = $('#player-bottom');

// ── Geometry helpers ────────────────────────────────────────────────────────

/** Screen cell (row 0 = top, col 0 = left) → board square, respecting flip. */
function cellToSquare(row: number, col: number): Square {
  const rank = ui.flipped ? row : 7 - row;
  const file = ui.flipped ? 7 - col : col;
  return rank * 8 + file;
}
function squareToCell(sq: Square): { row: number; col: number } {
  const rank = Math.floor(sq / 8);
  const file = sq % 8;
  return ui.flipped ? { row: rank, col: 7 - file } : { row: 7 - rank, col: file };
}

function pieceEl(piece: Piece, tag = 'span'): HTMLElement {
  const el = document.createElement(tag);
  el.className = 'piece';
  el.dataset.color = piece.color;
  el.style.backgroundImage = `url("${pieceUrl(piece)}")`;
  return el;
}

// ── Engine queries used by rendering ────────────────────────────────────────

function readBoard(g: ChessGame): (Piece | null)[] {
  const out: (Piece | null)[] = new Array(64).fill(null);
  try {
    for (let sq = 0; sq < 64; sq++) out[sq] = g.pieceAt(sq);
  } catch (err) {
    report(err, renderErrors);
  }
  return out;
}

function isOver(status: GameStatus | null): boolean {
  return status !== null && status.kind !== 'playing';
}

// ── Premove helpers ─────────────────────────────────────────────────────────

/** Is the online game ready for moves (both players seated, connected, not over)? */
function onlineReady(): boolean {
  const s = ui.online;
  return !!s && s.conn === 'open' && s.fatal === null && !s.result && s.seated.w && s.seated.b;
}

/** May this browser make a real move for `turn` right now? */
function canMoveNow(turn: Color): boolean {
  if (ui.lesson) return turn === 'w' && !ui.lesson.busy && !ui.lesson.demo && !ui.lesson.finished;
  if (ui.bot) return turn !== ui.bot.color;
  if (!ui.online) return true; // hotseat
  return ui.myColor === turn && onlineReady();
}

/** The color that can queue premoves while `turn` is to move, if any. */
function premoverColor(turn: Color): Color | null {
  if (ui.lesson) return ui.lesson.premoveOpen && !ui.lesson.demo ? 'w' : null;
  if (ui.bot) return turn === ui.bot.color ? other(ui.bot.color) : null; // while the bot thinks
  if (!ui.online) return other(turn); // hotseat: the side that's waiting
  if (ui.myColor === null || ui.myColor === turn || !onlineReady()) return null;
  return ui.myColor;
}

/** Over by the board (mate, draw rules) or by the server (resign, timeout, agreed draw). */
function gameOver(): boolean {
  return !!ui.online?.result || isOver(currentStatus());
}

/** The real board with any queued premoves applied on top. */
function displayBoard(board: (Piece | null)[]): (Piece | null)[] {
  return ui.premoves ? projectBoard(board, ui.premoves.queue) : board;
}

function clearPremoves(): void {
  ui.premoves = null;
  if (ui.selectedIsPremove) {
    ui.selected = null;
    ui.selectedIsPremove = false;
  }
}

// ── Rendering ───────────────────────────────────────────────────────────────

function render(): void {
  todos.clear();
  renderErrors = [];
  if (!ui.game && constructorProblem) {
    if (constructorProblem instanceof NotImplementedError) todos.add(constructorProblem.step);
    else renderErrors.push(`new Game() failed: ${(constructorProblem as Error)?.message ?? constructorProblem}`);
  }

  const g = ui.game;
  const realBoard = g ? readBoard(g) : new Array<Piece | null>(64).fill(null);
  const board = displayBoard(realBoard);
  const turn: Color = g ? safe(() => g.turn(), 'w') : 'w';
  const status: GameStatus | null = g ? safe<GameStatus | null>(() => g.status(), null) : null;
  const over = isOver(status) || !!ui.online?.result;
  const premover = premoverColor(turn);

  // Target squares for the selected piece: legal moves, or premove targets.
  let targetSquares = new Set<Square>();
  let captureSquares = new Set<Square>();
  if (g && ui.selected !== null) {
    if (ui.selectedIsPremove) {
      targetSquares = new Set(premoveTargets(board, ui.selected));
    } else {
      const targets = safe(() => g.legalMoves(), [] as Move[]).filter((m) => m.from === ui.selected);
      targetSquares = new Set(targets.map((m) => m.to));
      captureSquares = new Set(targets.filter((m) => m.captured).map((m) => m.to));
    }
  }
  const premoveSquares = new Set(ui.premoves?.queue.flatMap((p) => [p.from, p.to]) ?? []);

  const history = g ? safe(() => g.history(), ui.records.map((r) => r.move)) : [];
  const last = history.at(-1);

  let checkSquare: Square | null = null;
  if (status && ((status.kind === 'playing' && status.inCheck) || status.kind === 'checkmate')) {
    checkSquare = realBoard.findIndex((p) => p?.type === 'k' && p.color === turn);
  }

  // Board squares
  const cells: HTMLElement[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = cellToSquare(row, col);
      const rank = Math.floor(sq / 8);
      const file = sq % 8;
      const piece = board[sq];

      const cell = document.createElement('div');
      cell.className = 'sq ' + ((rank + file) % 2 === 0 ? 'dark' : 'light');
      cell.dataset.square = String(sq);
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute(
        'aria-label',
        squareName(sq) + (piece ? `, ${COLOR_NAME[piece.color].toLowerCase()} ${PIECE_NAME[piece.type]}` : ''),
      );

      if (last && (sq === last.from || sq === last.to)) cell.classList.add('last-move');
      if (sq === ui.selected) cell.classList.add('selected');
      if (sq === checkSquare) cell.classList.add('in-check');
      if (premoveSquares.has(sq)) cell.classList.add('premove');
      if (piece && !over && g && ((piece.color === turn && canMoveNow(turn)) || piece.color === premover)) {
        cell.classList.add('movable');
      }
      if (targetSquares.has(sq)) {
        cell.classList.add('target');
        if (ui.selectedIsPremove) cell.classList.add('premove-target');
        if (captureSquares.has(sq) || piece) cell.classList.add('capture');
        const marker = document.createElement('span');
        marker.className = 'marker';
        cell.append(marker);
      }

      if (ui.lesson) {
        const name = squareName(sq);
        if (ui.lesson.stars.has(name)) cell.classList.add('star');
        if (lessonStep()?.focus?.includes(name)) cell.classList.add('focus');
      }

      if (col === 0) cell.append(coord('rank', String(rank + 1)));
      if (row === 7) cell.append(coord('file', FILES[file]));
      if (piece) cell.append(pieceEl(piece));

      cells.push(cell);
    }
  }
  boardEl.replaceChildren(...cells);
  applySlides((sq) => boardEl.querySelector<HTMLElement>(`[data-square="${sq}"] .piece`), squareToCell);

  renderPlayers(turn, over);
  renderStatus(turn, status);
  renderMoves();
  renderLessonButton();
  renderResult(status);
  renderPromotion();
  renderNotice();
  renderOnlinePanel(ui.online, ui.resignArmed);
  renderClocks(ui.online);

  undoBtn.disabled = !g || ui.records.length === 0 || ui.online !== null || ui.lesson !== null;
  undoBtn.title = ui.online ? 'Undo is off in online games' : 'Undo (Ctrl+Z)';
  soundBtn.setAttribute('aria-pressed', String(!isMuted()));
  soundBtn.classList.toggle('is-muted', isMuted());
  soundBtn.title = isMuted() ? 'Sound off (M)' : 'Sound on (M)';
  renderMenu({ muted: isMuted(), flipped: ui.flipped });
}

function coord(kind: 'rank' | 'file', text: string): HTMLElement {
  const el = document.createElement('span');
  el.className = `coord ${kind}`;
  el.textContent = text;
  return el;
}

function renderPlayers(turn: Color, over: boolean): void {
  const bottomColor: Color = ui.flipped ? 'b' : 'w';
  fillPlayer(playerBottom, bottomColor, turn, over);
  fillPlayer(playerTop, other(bottomColor), turn, over);
}

function fillPlayer(el: HTMLElement, color: Color, turn: Color, over: boolean): void {
  el.dataset.color = color;
  el.classList.toggle('is-active', !!ui.game && !over && turn === color);
  el.querySelector('.player-name')!.textContent = nameOf(color);
  const info = ui.online?.players[color];
  el.querySelector('.player-rating')!.textContent = ui.bot
    ? color === ui.bot.color ? `(${ui.bot.elo})` : ''
    : info?.rating !== undefined ? `(${ui.online?.mixed ? 'unranked' : ratingText(info)})` : '';

  // Pieces this player has taken from the opponent, biggest first.
  const taken = ui.records
    .filter((r) => r.color === color && r.move.captured)
    .map((r) => r.move.captured!)
    .sort((a, b) => VALUE[b] - VALUE[a]);
  const capEl = el.querySelector('.captured')!;
  capEl.replaceChildren(
    ...taken.map((t, i) => {
      const s = document.createElement('span');
      s.className = 'cap';
      s.dataset.color = other(color);
      s.style.backgroundImage = `url("${pieceUrl({ type: t, color: other(color) })}")`;
      s.title = PIECE_NAME[t];
      // small gap between groups of different piece types
      if (i > 0 && taken[i - 1] !== t) s.classList.add('new-group');
      return s;
    }),
  );

  const material = (c: Color) =>
    ui.records.filter((r) => r.color === c && r.move.captured).reduce((s, r) => s + VALUE[r.move.captured!], 0) +
    ui.records.filter((r) => r.color === c && r.move.promotion).reduce((s, r) => s + VALUE[r.move.promotion!] - 1, 0);
  const diff = material(color) - material(other(color));
  el.querySelector('.advantage')!.textContent = diff > 0 ? `+${diff}` : '';
}

function renderStatus(turn: Color, status: GameStatus | null): void {
  const text = statusEl.querySelector('.status-text')!;
  statusEl.classList.remove('is-check', 'is-over');
  statusEl.dataset.turn = ui.game ? turn : '';

  if (!ui.game) {
    text.textContent = 'Engine not ready yet';
    return;
  }
  const result = ui.online?.result;
  if (result) {
    statusEl.classList.add('is-over');
    statusEl.dataset.turn = result.winner ?? '';
    text.textContent = describeResult(result).status;
    return;
  }
  if (ui.online && !(ui.online.seated.w && ui.online.seated.b)) {
    text.textContent = 'Waiting for an opponent';
    return;
  }
  if (!status) {
    text.textContent = `${COLOR_NAME[turn]} to move`;
    return;
  }
  const b = ui.bot;
  switch (status.kind) {
    case 'playing': {
      const who = b
        ? b.failed ? 'The bot couldn’t load (offline?): New game tries again'
        : turn === b.color ? `${b.bot.name} is thinking…` : 'Your move'
        : `${COLOR_NAME[turn]} to move`;
      if (status.inCheck) {
        statusEl.classList.add('is-check');
        text.innerHTML = `${who} &middot; <em>check!</em>`;
      } else {
        text.textContent = who;
      }
      break;
    }
    case 'checkmate':
      statusEl.classList.add('is-over');
      statusEl.dataset.turn = status.winner;
      text.textContent = `Checkmate · ${b ? (status.winner === b.color ? `${b.bot.name} wins` : 'you win') : `${COLOR_NAME[status.winner]} wins`}`;
      break;
    case 'stalemate':
      statusEl.classList.add('is-over');
      statusEl.dataset.turn = '';
      text.textContent = 'Stalemate · draw';
      break;
    case 'draw':
      statusEl.classList.add('is-over');
      statusEl.dataset.turn = '';
      text.textContent = `Draw · ${drawReasonText(status.reason)}`;
      break;
  }
}

function drawReasonText(reason: Extract<GameStatus, { kind: 'draw' }>['reason']): string {
  switch (reason) {
    case 'fifty-move':
      return 'fifty-move rule';
    case 'insufficient-material':
      return 'insufficient material';
    case 'threefold-repetition':
      return 'threefold repetition';
  }
}

function renderMoves(): void {
  const rows: HTMLElement[] = [];
  const recs = ui.records;
  // If Black happened to move first (custom FEN), pad the first row.
  const offset = recs.length > 0 && recs[0].color === 'b' ? 1 : 0;
  const total = recs.length + offset;
  for (let i = 0; i < total; i += 2) {
    const li = document.createElement('li');
    const no = document.createElement('span');
    no.className = 'move-no';
    no.textContent = `${i / 2 + 1}.`;
    li.append(no);
    for (const j of [i, i + 1]) {
      const rec = recs[j - offset];
      const span = document.createElement('span');
      span.className = 'move-san';
      if (j - offset >= 0 && rec) {
        span.textContent = rec.san;
        if (j - offset === recs.length - 1) span.classList.add('is-last');
      } else if (j - offset < 0) {
        span.textContent = '…';
      }
      li.append(span);
    }
    rows.push(li);
  }
  moveListEl.replaceChildren(...rows);
  movesEmptyEl.hidden = recs.length > 0;
  moveListEl.hidden = recs.length === 0;
  moveListEl.scrollTop = moveListEl.scrollHeight;
}

/** Text for a finished online game, for the status bar and the result card. */
function describeResult(r: GameResult): { kicker: string; title: string; status: string } {
  const winner = r.winner ? `${nameOf(r.winner)} wins` : 'Draw';
  switch (r.reason) {
    case 'checkmate':
      return { kicker: 'Checkmate', title: winner, status: `Checkmate · ${winner}` };
    case 'stalemate':
      return { kicker: 'Stalemate', title: 'Draw', status: 'Stalemate · draw' };
    case 'resign':
      return { kicker: `${nameOf(other(r.winner!))} resigned`, title: winner, status: `Resignation · ${winner}` };
    case 'timeout':
      return r.winner
        ? { kicker: `${nameOf(other(r.winner))} ran out of time`, title: winner, status: `Time out · ${winner}` }
        : { kicker: 'Time out', title: 'Draw', status: 'Time out vs. lone king · draw' };
    case 'agreed':
      return { kicker: 'Draw', title: 'By agreement', status: 'Draw by agreement' };
    case 'aborted':
      return { kicker: 'Game aborted', title: 'No result', status: 'Aborted · a first move took too long' };
    default:
      return { kicker: 'Draw', title: `By ${drawReasonText(r.reason)}`, status: `Draw · ${drawReasonText(r.reason)}` };
  }
}

function renderResultButton(): void {
  const s = ui.online;
  if (!s || s.you === null) {
    resultPrimaryBtn.dataset.action = 'new';
    resultPrimaryBtn.textContent = 'New game';
    resultPrimaryBtn.disabled = false;
    return;
  }
  const offeredBy = s.offers.rematch;
  resultPrimaryBtn.dataset.action = 'rematch';
  resultPrimaryBtn.textContent =
    offeredBy === s.you ? 'Rematch offered…' : offeredBy ? 'Accept rematch' : 'Rematch';
  resultPrimaryBtn.disabled = offeredBy === s.you || s.conn !== 'open' || !s.connected[other(s.you)];
  if (!s.connected[other(s.you)]) resultPrimaryBtn.textContent = 'Opponent left';
}

/** "Rapid: Division up! Wedge III (+12)" or "Placement 3/5" on the result card of a rated game. */
function renderRatingChange(): void {
  const el = resultEl.querySelector<HTMLElement>('.result-rating')!;
  const s = ui.online;
  el.hidden = true;
  if (!s?.rated || !s.result || s.result.reason === 'aborted' || !s.tc) return;
  const speed = SPEED_NAME[speedOf(s.tc)];
  el.hidden = false;
  if (s.mixed) {
    el.textContent = 'Computer vs phone: this game didn’t count for ranks.';
    return;
  }
  if (!s.ratingChange) {
    el.textContent = 'Updating ratings…';
    return;
  }
  const show = s.you ? [s.you] : (['w', 'b'] as Color[]);
  el.replaceChildren(
    ...show.flatMap((c, i) => {
      const ch = s.ratingChange![c];
      const diff = ch.after - ch.before;
      const delta = document.createElement('span');
      delta.className = diff >= 0 ? 'up' : 'down';
      delta.textContent = `${diff >= 0 ? '+' : '−'}${Math.abs(diff)}`;
      const who = s.you ? speed : nameOf(c);
      return [...(i > 0 ? [' · '] : []), `${who}: ${rankChangeText(ch) || ch.after} (`, delta, ')'];
    }),
  );
}

function renderResult(status: GameStatus | null): void {
  countGameEnd();
  const kicker = resultEl.querySelector('.result-kicker')!;
  const title = resultEl.querySelector('.result-title')!;
  renderResultButton();
  renderRatingChange();
  const onlineResult = ui.online?.result;
  // Show board hid the result: a button brings it back
  const finished = !!onlineResult || (!!status && status.kind !== 'playing');
  document.getElementById('result-again')!.hidden = !(finished && ui.resultDismissed && !ui.lesson);
  if (onlineResult && !ui.resultDismissed) {
    const text = describeResult(onlineResult);
    kicker.textContent = text.kicker;
    title.textContent = text.title;
    resultEl.hidden = false;
    return;
  }
  if (!status || status.kind === 'playing' || ui.resultDismissed || ui.lesson) {
    resultEl.hidden = true;
    return;
  }
  renderBotResult(status);
  if (status.kind === 'checkmate') {
    kicker.textContent = 'Checkmate';
    title.textContent = ui.bot ? (status.winner === ui.bot.color ? `${ui.bot.bot.name} wins` : 'You win!') : `${COLOR_NAME[status.winner]} wins`;
  } else if (status.kind === 'stalemate') {
    kicker.textContent = 'Stalemate';
    title.textContent = 'Draw';
  } else {
    kicker.textContent = 'Draw';
    title.textContent = `By ${drawReasonText(status.reason)}`;
  }
  resultEl.hidden = false;
}

/** The result card's line in a bot game: the XP, or why there was no win bonus. */
function renderBotResult(status: GameStatus): void {
  const b = ui.bot;
  if (!b) return;
  const el = resultEl.querySelector<HTMLElement>('.result-rating')!;
  const won = status.kind === 'checkmate' && status.winner !== b.color;
  el.hidden = false;
  el.textContent =
    ui.records.length < LOCAL_MIN_MOVES ? 'A short game: no XP (games of 10+ moves count).'
    : won && b.tookBack ? `You took moves back: +${XP_BOT} XP, but no win bonus. Beat ${b.bot.name} without takebacks for +${b.bot.winXp}.`
    : won ? `You beat ${b.bot.name} (${b.elo})! +${XP_BOT + b.bot.winXp} XP`
    : status.kind === 'checkmate' ? `+${XP_BOT} XP for the game. New game for a rematch.`
    : `+${XP_BOT + XP_BOT_DRAW} XP for the draw.`;
}

function renderPromotion(): void {
  const pending = ui.promotion;
  if (!pending) {
    promotionEl.hidden = true;
    return;
  }
  const { to } = pending;
  const color: Color = Math.floor(to / 8) === 7 ? 'w' : 'b';
  const { row, col } = squareToCell(to);
  const fromTop = row === 0;

  promotionColumn.className = 'promotion-column ' + (fromTop ? 'from-top' : 'from-bottom');
  promotionColumn.style.left = `${col * 12.5}%`;

  const order: PieceType[] = ['q', 'n', 'r', 'b'];
  if (!fromTop) order.reverse();
  promotionColumn.replaceChildren(
    ...order.map((type) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-btn';
      btn.title = `Promote to ${PIECE_NAME[type]}`;
      btn.append(pieceEl({ type, color }));
      btn.addEventListener('click', () => {
        ui.promotion = null;
        pending.pick(type);
      });
      return btn;
    }),
  );
  promotionEl.hidden = false;
  (promotionColumn.querySelector(fromTop ? '.promo-btn' : '.promo-btn:last-child') as HTMLElement | null)?.focus();
}

function renderNotice(): void {
  const errors = [...actionErrors, ...renderErrors];
  if (todos.size === 0 && errors.length === 0) {
    noticeEl.hidden = true;
    return;
  }
  noticeEl.hidden = false;
  noticeEl.classList.toggle('is-error', errors.length > 0);
  noticeEl.replaceChildren();

  if (errors.length > 0) {
    const h = document.createElement('strong');
    h.textContent = 'Engine error';
    const ul = document.createElement('ul');
    for (const e of errors.slice(0, 3)) {
      const li = document.createElement('li');
      li.textContent = e;
      ul.append(li);
    }
    const tip = document.createElement('div');
    tip.textContent = 'Full stack trace is in the browser console.';
    tip.style.marginTop = '6px';
    tip.style.color = 'var(--muted)';
    noticeEl.append(h, ul, tip);
    return;
  }

  // Show the earliest unfinished step first.
  const stepNo = (s: string) => Number(/Step\s+(\d+)/i.exec(s)?.[1] ?? 99);
  const next = [...todos].sort((a, b) => stepNo(a) - stepNo(b))[0];
  const h = document.createElement('strong');
  h.textContent = 'Next up';
  const body = document.createElement('div');
  body.textContent = next;
  noticeEl.append(h, body);
}

// ── Interaction ─────────────────────────────────────────────────────────────

function newGame(): void {
  leaveOnline();
  endLesson();
  endBot();
  actionErrors = [];
  ui.records = [];
  ui.selected = null;
  ui.selectedIsPremove = false;
  ui.promotion = null;
  ui.premoves = null;
  ui.resultDismissed = false;
  constructorProblem = null;
  try {
    // Open the page as  http://localhost:5173/?fen=<FEN>  to start from any position.
    const fen = new URLSearchParams(location.search).get('fen');
    ui.game = fen ? new Game(fen) : new Game();
  } catch (err) {
    ui.game = null;
    constructorProblem = err;
    if (!(err instanceof NotImplementedError)) console.error(err);
  }
  clearSlides();
  render();
}

function undo(): void {
  const g = ui.game;
  if (!g || ui.records.length === 0 || ui.online || ui.lesson) return;
  actionErrors = [];
  const b = ui.bot;
  if (b) {
    stopBotThinking();
    b.tookBack = true;
  }
  try {
    // against a bot: back to the player's turn (the bot's reply and the player's move)
    do {
      g.undo();
      const undone = ui.records.pop();
      if (undone) queueMoveSlides(undone.move, true);
    } while (b && ui.records.length > 0 && g.turn() === b.color);
    playSound('move');
  } catch (err) {
    report(err, actionErrors);
  }
  ui.selected = null;
  ui.selectedIsPremove = false;
  ui.promotion = null;
  ui.premoves = null;
  ui.resultDismissed = false;
  render();
  void botTurn(); // (the bot plays White and everything was taken back)
}

function flip(): void {
  ui.flipped = !ui.flipped;
  render();
}

function currentStatus(): GameStatus | null {
  const g = ui.game;
  if (!g) return null;
  try {
    return g.status();
  } catch {
    return null; // not implemented yet; treat as "still playing"
  }
}

function legalFrom(sq: Square): Move[] {
  const g = ui.game;
  if (!g) return [];
  try {
    return g.legalMoves().filter((m) => m.from === sq);
  } catch (err) {
    report(err, actionErrors);
    return [];
  }
}

/** Can the piece on `sq` be picked up, and if so, for a real move or a premove? */
function canPickUp(sq: Square): 'move' | 'premove' | null {
  const g = ui.game;
  if (!g || gameOver()) return null;
  try {
    const turn = g.turn();
    const real = g.pieceAt(sq);
    if (real && real.color === turn && canMoveNow(turn)) return 'move';
    const shown = displayBoard(readBoard(g))[sq];
    if (shown && shown.color === premoverColor(turn)) return 'premove';
    return null;
  } catch {
    return null;
  }
}

/** Try to move selected piece to `to`. Returns true if something happened. */
function tryMoveTo(from: Square, to: Square): boolean {
  if (ui.selectedIsPremove) return tryPremove(from, to);

  const options = legalFrom(from).filter((m) => m.to === to);
  if (options.length === 0) return false;
  if (options.length > 1 && options.every((m) => m.promotion)) {
    ui.promotion = {
      to,
      pick: (type) => {
        const move = options.find((m) => m.promotion === type);
        // The pawn is still drawn on its old square while the picker is open, so slide it.
        if (move) commit(move, { animate: true });
        else render();
      },
    };
    ui.selected = null;
    render();
    return true;
  }
  commit(options[0], { animate: !droppedByDrag });
  return true;
}

/** Queue a premove for the selected piece. Returns true if it was queued (or the picker opened). */
function tryPremove(from: Square, to: Square): boolean {
  const g = ui.game;
  if (!g) return false;
  const board = displayBoard(readBoard(g));
  const piece = board[from];
  if (!piece || !premoveTargets(board, from).includes(to)) return false;

  const queue = (premove: Premove, animate: boolean) => {
    if (!ui.premoves || ui.premoves.color !== piece.color) ui.premoves = { color: piece.color, queue: [] };
    ui.premoves.queue.push(premove);
    if (animate) queueSlide(from, to);
    render();
    flushPremove(); // no-op unless it's already this color's turn
  };

  ui.selected = null;
  ui.selectedIsPremove = false;
  const lastRank = piece.color === 'w' ? 7 : 0;
  if (piece.type === 'p' && Math.floor(to / 8) === lastRank) {
    ui.promotion = { to, pick: (promotion) => queue({ from, to, promotion }, true) };
    render();
  } else {
    queue({ from, to }, !droppedByDrag);
  }
  return true;
}

/** If it's now the premoving side's turn, play the next queued premove (or drop the queue if it's illegal). */
function flushPremove(): void {
  const g = ui.game;
  const pending = ui.premoves;
  if (!g || !pending || pending.queue.length === 0) return;
  let turn: Color;
  try {
    turn = g.turn();
  } catch {
    return;
  }
  if (pending.color !== turn) return;
  if (gameOver()) {
    ui.premoves = null;
    render();
    return;
  }

  const next = pending.queue.shift()!;
  if (pending.queue.length === 0) ui.premoves = null;
  const move = legalFrom(next.from).find((m) => m.to === next.to && m.promotion === next.promotion);
  if (move) {
    if (ui.lesson) ui.lesson.viaPremove = true;
    commit(move, { animate: false }); // already drawn on its premove square
  } else {
    ui.premoves = null; // the position changed under it: drop the whole queue
    render();
  }
}

/** The sound for a move that was just played (check wins over capture over castle). */
function soundFor(move: Move, after: GameStatus | null): SoundKind {
  if (after && ((after.kind === 'playing' && after.inCheck) || after.kind === 'checkmate')) return 'check';
  if (move.captured) return 'capture';
  if (move.flag === 'castle') return 'castle';
  return 'move';
}

/**
 * Play a move on the board.
 * - `remote`: it came from the server (the opponent's move); otherwise it's ours,
 *   and in an online game it is sent to the server.
 * - `animate`: slide the piece from its old square (off for drag-and-drop and
 *   premoves, where the piece is already drawn on its new square).
 */
function commit(move: Move, { remote = false, animate = true }: { remote?: boolean; animate?: boolean } = {}): void {
  const g = ui.game;
  if (!g) return;
  actionErrors = [];

  let before: Move[] = [];
  let color: Color = 'w';
  try {
    before = g.legalMoves();
    color = g.turn();
    g.makeMove(move);
  } catch (err) {
    report(err, actionErrors);
    ui.selected = null;
    render();
    return;
  }
  const after = currentStatus();
  const ply = ui.records.length;
  ui.records.push({ move, san: toSan(move, before, after), color });
  if (animate) queueMoveSlides(move);
  playSound(soundFor(move, after));

  const s = ui.online;
  if (s && !remote) {
    s.client.send({ type: 'move', uci: moveToUci(move), ply });
    // Stop our clock right away; the server's echo brings the exact times.
    s.clocks[color] = Math.max(0, s.clocks[color] - (s.running === color ? performance.now() - s.receivedAt : 0));
    s.running = ui.records.length >= 2 ? other(color) : null;
    s.receivedAt = performance.now();
    s.moves = ui.records.length;
  }

  if (remote) {
    // A piece picked up as a premove can now simply be moved: keep it selected.
    ui.selectedIsPremove = false;
  } else {
    ui.selected = null;
    ui.selectedIsPremove = false;
  }
  ui.resultDismissed = false;
  render();
  flushPremove();
  if (ui.bot && !remote) void botTurn();
  if (ui.lesson && !remote) lessonMoved(move, after);
  else if (!ui.lesson) tipsAfterMove(move, after, remote);
}

// ── Bots ────────────────────────────────────────────────────────────────────
// Play › Bots: a game against Stockfish (bot/engine.ts) playing as one of the
// bots in bot/bots.ts. The bot's moves come in like an opponent's
// (commit(…, { remote: true })), so premoves work while it thinks. Takeback
// goes back to your turn. Beaten bots are kept in this browser.

/** Your side against the bots (Play › Bots): White, Black or random. */
let botSide: Color | 'random' = (() => {
  const v = localStorage.getItem('chess:bot-side');
  return v === 'w' || v === 'b' ? v : 'random';
})();
const beaten = new Set<string>(safe(() => JSON.parse(localStorage.getItem('chess:bots-beaten') || '[]') as string[], []));
const saveBeaten = () => localStorage.setItem('chess:bots-beaten', JSON.stringify([...beaten]));
/** Changes whenever a bot's pending move must be dropped (new game, takeback, leaving). */
let botToken = 0;

function startBot(bot: Bot, choice: Color | 'random'): void {
  newGame();
  const you: Color = choice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : choice;
  ui.bot = {
    bot,
    elo: pickElo(bot),
    color: other(you),
    choice,
    fen: new URLSearchParams(location.search).get('fen') ?? START_FEN,
    thinking: false,
    tookBack: false,
    failed: false,
  };
  ui.flipped = you === 'b';
  engine.newGame();
  render();
  void botTurn();
}

function stopBotThinking(): void {
  botToken++;
  engine.cancel();
  if (ui.bot) ui.bot.thinking = false;
}

function endBot(): void {
  if (!ui.bot) return;
  stopBotThinking();
  ui.bot = null;
}

/** If it's the bot's turn: let the engine think, wait a natural moment, then play its move. */
async function botTurn(): Promise<void> {
  const b = ui.bot;
  const g = ui.game;
  if (!b || !g || b.thinking || gameOver() || safe(() => g.turn(), 'w') !== b.color) return;
  const token = ++botToken;
  b.thinking = true;
  b.failed = false;
  render();
  const started = performance.now();
  const legal = safe(() => g.legalMoves(), [] as Move[]);
  const status = currentStatus();
  let uci: string | null = null;
  try {
    const lines = await engine.search(b.fen, ui.records.map((r) => moveToUci(r.move)), searchFor(b.elo));
    if (lines?.length) uci = chooseMove(b.elo, lines, legal.map(moveToUci));
  } catch (err) {
    console.error(err);
    if (token === botToken) b.failed = true;
  }
  const wait = thinkDelay(legal.length, status?.kind === 'playing' && status.inCheck) - (performance.now() - started);
  if (wait > 0) await new Promise((done) => setTimeout(done, wait));
  if (token !== botToken || ui.bot !== b || ui.game !== g) return; // taken back, or another game
  b.thinking = false;
  const move = uci ? findMove(g, uci) : undefined;
  if (move) commit(move, { remote: true });
  else render();
}

/** The Bots screen: a button per bot (✓ once beaten), and your side. */
function renderBots(): void {
  const list = document.getElementById('bot-list');
  if (!list) return;
  list.replaceChildren(
    ...BOTS.map((bot, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-choice bot-choice' + (beaten.has(bot.id) ? ' is-beaten' : '');
      btn.dataset.action = 'menu-bot';
      btn.dataset.bot = bot.id;
      if (i < 9) btn.dataset.key = String(i + 1);
      const name = document.createElement('span');
      name.className = 'menu-name';
      const left = document.createElement('span');
      left.textContent = `${bot.avatar} ${bot.name}${beaten.has(bot.id) ? ' ✓' : ''}`;
      const right = document.createElement('span');
      right.className = 'bot-elo';
      right.textContent = `${bot.elo[0]}–${bot.elo[1]}`;
      if (i < 9) {
        const kbd = document.createElement('kbd');
        kbd.textContent = String(i + 1);
        right.append(' ', kbd);
      }
      name.append(left, right);
      const about = document.createElement('span');
      about.className = 'menu-about';
      about.textContent = `${bot.about} · beat it for +${bot.winXp} XP`;
      btn.append(name, about);
      return btn;
    }),
  );
  for (const el of document.querySelectorAll<HTMLElement>('[data-action="bot-side"]')) {
    el.classList.toggle('is-on', el.dataset.side === botSide);
    el.setAttribute('aria-pressed', String(el.dataset.side === botSide));
  }
}

// ── Lessons ─────────────────────────────────────────────────────────────────
// The tutorials (ui/lessons.ts has their positions and goals), played as White.
// Each step waits for what it asks; a wrong move is taken back. Black answers
// by itself. "Show me" plays the step first. Finished lessons, XP and the rank
// goals are kept in this browser and, through the website, on the player's
// account. The look (bar, lists, cards, tips) is ui/coach.ts.

const lessonHost = $('#practice');
coach.init(lessonHost);

// ── Ranks ──
// Everyone starts as a Sprout and earns Spud, Hot Potato and up to Cosmic Tater, by meeting every
// goal of the rank: lessons, online games and XP. The rank is never stored or
// picked: rank() works it out. Keep in step with the website's src/lessons.js.
const RANKS = [
  { emoji: '🌱', label: 'Sprout' },
  { emoji: '🥔', label: 'Spud' },
  { emoji: '🔥', label: 'Hot Potato' },
  { emoji: '🌟', label: 'Super Spud' },
  { emoji: '🧙', label: 'Spud Sage' },
  { emoji: '👑', label: 'Tater Royalty' },
  { emoji: '🛰️', label: 'Spudnik' },
  { emoji: '🌌', label: 'Cosmic Tater' },
];
type Goal = { tier: Lesson['tier'] } | { key: 'games' | 'wins'; need: number; text: string } | { xp: number };
const RANK_GOALS: Goal[][] = [
  [{ tier: 'basics' }, { key: 'games', need: 5, text: 'Online games finished' }, { xp: 750 }],
  [{ tier: 'smarter' }, { key: 'games', need: 25, text: 'Online games finished' }, { key: 'wins', need: 10, text: 'Online wins' }, { xp: 5000 }],
  [{ tier: 'advanced' }, { key: 'games', need: 50, text: 'Online games finished' }, { key: 'wins', need: 25, text: 'Online wins' }, { xp: 10_000 }],
  [{ key: 'games', need: 100, text: 'Online games finished' }, { key: 'wins', need: 50, text: 'Online wins' }, { xp: 20_000 }],
  [{ key: 'games', need: 200, text: 'Online games finished' }, { key: 'wins', need: 100, text: 'Online wins' }, { xp: 35_000 }],
  [{ key: 'games', need: 350, text: 'Online games finished' }, { key: 'wins', need: 175, text: 'Online wins' }, { xp: 60_000 }],
  [{ key: 'games', need: 500, text: 'Online games finished' }, { key: 'wins', need: 250, text: 'Online wins' }, { xp: 100_000 }],
];
const TIER_NAMES: Record<string, string> = { basics: 'Basics', smarter: 'Play smarter', advanced: 'Advanced' };
/** Which tiers each rank is pointed to first (from Hot Potato on: Advanced first). */
const RANK_TIERS: Lesson['tier'][][] = [
  ['basics', 'smarter', 'advanced'],
  ['smarter', 'advanced', 'basics'],
  ...RANKS.slice(2).map((): Lesson['tier'][] => ['advanced', 'smarter', 'basics']),
];
const LESSON_XP = 50;
/** XP from games: an online game, and on top for a win or a draw; a local game of 10+ moves. */
const XP_ONLINE = 50;
const XP_WIN = 100;
const XP_DRAW = 40;
const XP_LOCAL = 10;
/** A bot game of 10+ moves; a draw adds a little, a win the bot's own bonus (bots.ts). */
const XP_BOT = 30;
const XP_BOT_DRAW = 20;
const LOCAL_MIN_MOVES = 10;
const STEP_PAUSE_MS = 900;
const RETRY_PAUSE_MS = 1600;

const lessonsDone = new Set(savedLessons().filter((id) => id in LESSON_BY_ID));
const progress = savedProgress();
/** The rank the page shows: a higher rank() is a rank-up to announce. */
let shownRank = 0;
/** Online games (by id) and local games already counted. */
const counted = new Set<string>();
const countedLocal = new WeakSet<object>();
const tipsSeen = new Set(savedTips());
let lessonTimer: ReturnType<typeof setTimeout> | undefined;
let demoTimer: ReturnType<typeof setTimeout> | undefined;

/** Leave the lesson (if any) without touching the board. */
function endLesson(): void {
  if (!ui.lesson) return;
  ui.lesson = null;
  clearTimeout(lessonTimer);
  clearTimeout(demoTimer);
  coach.hideBar();
  coach.close();
}

function lessonStep() {
  const l = ui.lesson;
  return l ? l.lesson.steps[l.index] : null;
}

function startLesson(id: string): void {
  const lesson = LESSON_BY_ID[id];
  if (!lesson) return;
  coach.close();
  newGame(); // leaves any online game and the lesson before
  ui.lesson = {
    lesson,
    index: 0,
    whiteMoves: 0,
    stars: new Set(),
    busy: false,
    premoveOpen: false,
    viaPremove: false,
    demo: null,
    finished: false,
  };
  loadStep();
}

/** Set up the current step on its own position (again). */
function loadStep(note = '', good = false): void {
  const l = ui.lesson;
  if (!l) return;
  clearTimeout(lessonTimer);
  clearTimeout(demoTimer);
  const step = l.lesson.steps[l.index];
  try {
    ui.game = new Game(step.fen);
  } catch (err) {
    console.error('Lessons need the engine to load positions', err);
    newGame();
    return;
  }
  ui.records = [];
  ui.selected = null;
  ui.selectedIsPremove = false;
  ui.promotion = null;
  ui.premoves = null;
  ui.flipped = false;
  l.whiteMoves = 0;
  l.stars = new Set(step.check.kind === 'stars' ? step.check.stars : []);
  l.busy = false;
  l.premoveOpen = false;
  l.viaPremove = false;
  l.demo = null;
  clearSlides();
  coach.bar(
    { lesson: l.lesson.title, step: l.index + 1, steps: l.lesson.steps.length, goal: step.goal, why: step.why, demo: step.demo.length > 0 },
    onCoach,
  );
  render();
  if (note) (good ? coach.good : coach.bad)(note);
}

function onCoach(action: string): void {
  if (action === 'demo') startDemo();
  else if (action === 'restart') loadStep();
  else if (action === 'exit') exitLesson();
}

/** A White move in a lesson (by the player, a premove or "Show me"). */
function lessonMoved(move: Move, after: GameStatus | null): void {
  const l = ui.lesson!;
  const step = l.lesson.steps[l.index];
  l.whiteMoves++;
  const viaPremove = l.viaPremove;
  l.viaPremove = false;
  const verdict = judge(step, move, after, ui.game!, l.whiteMoves, l.stars, viaPremove);
  if (verdict.kind !== 'go-on') {
    stepOver(verdict);
    return;
  }
  // Black answers (in a premove step it "thinks" a while, so you can queue one)
  const premoveStep = step.check.kind === 'premove';
  l.busy = true;
  l.premoveOpen = premoveStep;
  render();
  lessonTimer = setTimeout(blackAnswers, premoveStep ? 2400 : 550);
  if (l.demo && premoveStep) demoTimer = setTimeout(demoTick, 900);
}

/** The step ended (done or failed), after White's move or Black's answer. */
function stepOver(verdict: Verdict): void {
  const l = ui.lesson!;
  l.busy = true;
  l.premoveOpen = false;
  if (l.demo) {
    // "Show me" is over: the player's turn
    lessonTimer = setTimeout(() => loadStep('Your turn!', true), 1300);
  } else if (verdict.kind === 'done') {
    coach.good(['Nice!', 'Well done!', 'Great!', 'That’s it!'][Math.floor(Math.random() * 4)]);
    lessonTimer = setTimeout(nextStep, STEP_PAUSE_MS);
  } else if (verdict.kind === 'fail') {
    coach.bad(verdict.note);
    lessonTimer = setTimeout(() => loadStep(verdict.note), RETRY_PAUSE_MS);
  }
  render();
}

function blackAnswers(): void {
  const l = ui.lesson;
  const g = ui.game;
  if (!l || !g) return;
  const step = l.lesson.steps[l.index];
  const reply = blackReply(step, g, l.whiteMoves);
  if (!reply) {
    loadStep('Black has no moves left. Try again.');
    return;
  }
  const ruined = spoiled(step, reply);
  l.busy = !!ruined;
  l.premoveOpen = false;
  commit(reply, { remote: true }); // (a queued premove plays right after it)
  if (ruined) {
    coach.bad(ruined);
    lessonTimer = setTimeout(() => loadStep(ruined), RETRY_PAUSE_MS);
    return;
  }
  const verdict = afterReply(step, g, l.whiteMoves);
  if (verdict.kind !== 'go-on') {
    stepOver(verdict);
    return;
  }
  if (ui.lesson === l && l.demo && !l.busy) demoTimer = setTimeout(demoTick, 700);
}

function nextStep(): void {
  const l = ui.lesson;
  if (!l) return;
  if (l.index + 1 < l.lesson.steps.length) {
    l.index++;
    loadStep();
  } else {
    finishLesson();
  }
}

// ── "Show me" ──
function startDemo(): void {
  const l = ui.lesson;
  if (!l) return;
  loadStep();
  l.demo = [...l.lesson.steps[l.index].demo];
  coach.good('Watch…');
  render();
  demoTimer = setTimeout(demoTick, 700);
}

/** Show the next demo move: pick the piece up, then play it (or queue it as a premove). */
function demoTick(): void {
  const l = ui.lesson;
  const g = ui.game;
  if (!l?.demo || !g) return;
  const text = l.demo.shift();
  if (!text) {
    loadStep('Your turn!', true);
    return;
  }
  const from = sqOf(text.slice(0, 2));
  const to = sqOf(text.slice(2, 4));
  const promotion = (text[4] as PieceType | undefined) ?? undefined;
  if (l.premoveOpen) {
    // Black is thinking: queue it, like a player dragging a premove
    ui.premoves = { color: 'w', queue: [{ from, to, promotion }] };
    queueSlide(from, to);
    render();
    return;
  }
  ui.selected = from;
  render();
  demoTimer = setTimeout(() => {
    if (ui.lesson !== l || ui.game !== g) return;
    const move = legalFrom(from).find((m) => m.to === to && (m.promotion ?? undefined) === promotion);
    ui.selected = null;
    if (move) commit(move);
    else loadStep('Your turn!', true);
  }, 650);
}

const sqOf = (name: string): Square => (Number(name[1]) - 1) * 8 + FILES.indexOf(name[0]);

// ── Finishing, the lessons list and the rank cards ──
function finishLesson(): void {
  const l = ui.lesson;
  if (!l) return;
  l.finished = true;
  l.busy = true;
  coach.hideBar();
  const id = l.lesson.id;
  const before = shownRank;
  lessonsDone.add(id);
  const after = rank();
  renderRankLine();
  saveLessons(lessonsDone);
  tellSite({ type: 'lesson-done', id });
  if (BASICS.every((b) => lessonsDone.has(b))) {
    markPracticeDone();
    tellSite({ type: 'practice-done' });
  }
  playSound('check');
  render();
  const next = nextLesson(id);
  coach.complete({ title: l.lesson.title, next: next ? { title: next.title } : null, promoted: after > before ? RANKS[after] : null }, (action) => {
    coach.close();
    if (action === 'next' && next) startLesson(next.id);
    else if (action === 'lessons') openLessons();
    else newGame();
  });
}

/** The first lesson not done yet, in the order that suits the rank; right after one, its tier first. */
function nextLesson(after?: string): Lesson | null {
  let tiers = RANK_TIERS[rank()];
  if (after) {
    const tier = LESSON_BY_ID[after].tier;
    tiers = [tier, ...tiers.filter((t) => t !== tier)];
  }
  for (const tier of tiers) {
    const found = LESSONS.find((x) => x.tier === tier && !lessonsDone.has(x.id) && x.id !== after);
    if (found) return found;
  }
  return null;
}

function exitLesson(): void {
  newGame();
  openLessons();
}

function openLessons(): void {
  if (ui.online) return; // not in the middle of an online game
  closeMenu();
  const next = nextLesson();
  coach.lessons(
    {
      game: 'Chess',
      rank: RANKS[rank()],
      next: next ? { id: next.id, title: next.title } : null,
      tiers: TIERS.map(([tier, name, blurb]) => ({
        name,
        blurb,
        lessons: LESSONS.filter((x) => x.tier === tier).map((x) => ({ id: x.id, title: x.title, done: lessonsDone.has(x.id) })),
      })),
    },
    (action) => {
      if (action.startsWith('start:')) startLesson(action.slice(6));
      else if (action === 'rank') openRank(true);
      else {
        coach.close();
        if (!ui.lesson) openMenu('play'); // closed the list: back to the menu it came from
      }
    },
  );
}

const totalXp = () => progress.xp + LESSON_XP * lessonsDone.size;

function goalMet(g: Goal): boolean {
  if ('tier' in g) return LESSONS.filter((x) => x.tier === g.tier).every((x) => lessonsDone.has(x.id));
  if ('xp' in g) return totalXp() >= g.xp;
  return progress[g.key] >= g.need;
}

/** 0 Sprout, 1 Spud, 2 Hot Potato … 7 Cosmic Tater. */
function rank(): number {
  let r = 0;
  for (const goals of RANK_GOALS) {
    if (!goals.every(goalMet)) break;
    r++;
  }
  return r;
}

function rankData(): RankData {
  const r = rank();
  const goals = RANK_GOALS[r] ?? [];
  const xpGoal = goals.find((g): g is { xp: number } => 'xp' in g);
  return {
    game: 'Chess',
    rank: RANKS[r],
    xp: totalXp(),
    next: r < RANK_GOALS.length ? { ...RANKS[r + 1], xp: xpGoal?.xp ?? null } : null,
    goals: goals.map((g) => {
      if ('tier' in g) {
        const ids = LESSONS.filter((x) => x.tier === g.tier);
        const have = ids.filter((x) => lessonsDone.has(x.id)).length;
        return { text: `${TIER_NAMES[g.tier]} lessons`, have, need: ids.length, done: have >= ids.length };
      }
      if ('xp' in g) return { text: 'XP', have: totalXp(), need: g.xp, done: totalXp() >= g.xp };
      return { text: g.text, have: progress[g.key], need: g.need, done: progress[g.key] >= g.need };
    }),
  };
}

function renderRankLine(): void {
  shownRank = Math.max(shownRank, rank());
  const d = rankData();
  for (const id of ['rank-line', 'menu-rank']) {
    const host = document.getElementById(id);
    if (host) coach.rankLine(host, { rank: d.rank, xp: d.xp, next: d.next?.xp ?? null }, () => openRank(false));
  }
}

function openRank(fromLessons: boolean): void {
  if (ui.online && !ui.online.result) return; // not in the middle of an online game
  coach.rank(rankData(), (action) => {
    coach.close();
    if (action === 'lessons' || fromLessons) openLessons();
  });
}

/** A game ended: count it once (online: finished and won games; local: 10+ moves). */
function countGameEnd(): void {
  if (ui.lesson) return;
  const s = ui.online;
  let amount = 0;
  const counts: Record<string, number> = {};
  if (s) {
    if (!s.result || !s.gameId || ui.myColor === null || counted.has(s.gameId)) return;
    counted.add(s.gameId);
    amount = XP_ONLINE + (s.result.winner === ui.myColor ? XP_WIN : s.result.winner ? 0 : XP_DRAW);
    progress.games += 1;
    counts.games = 1;
    if (s.result.winner === ui.myColor) {
      progress.wins += 1;
      counts.wins = 1;
    }
  } else {
    const g = ui.game;
    if (!g || !isOver(currentStatus()) || countedLocal.has(g) || ui.records.length < LOCAL_MIN_MOVES) return;
    countedLocal.add(g);
    const b = ui.bot;
    const st = currentStatus();
    if (b && st) {
      const won = st.kind === 'checkmate' && st.winner !== b.color;
      amount = XP_BOT + (won && !b.tookBack ? b.bot.winXp : st.kind !== 'checkmate' ? XP_BOT_DRAW : 0);
      counts.botgames = 1;
      if (won && !b.tookBack) {
        counts.botwins = 1;
        beaten.add(b.bot.id);
        saveBeaten();
      }
    } else {
      amount = XP_LOCAL;
    }
  }
  const before = shownRank;
  progress.xp += amount;
  saveProgress(progress);
  tellSite({ type: 'xp', amount, counts });
  coach.xp(amount);
  if (rank() > before) {
    const r = rank();
    setTimeout(() => {
      coach.rankUp({ game: 'Chess', rank: RANKS[r] }, (action) => {
        coach.close();
        if (action === 'rank') openRank(false);
      });
    }, 1200);
  }
  renderRankLine();
}

function showWelcome(): void {
  markWelcomed();
  closeMenu();
  coach.welcome({ game: 'Chess', ranks: RANKS }, (action) => {
    coach.close();
    const first = action === 'start' ? nextLesson() : null;
    if (first) startLesson(first.id);
    else openMenu(); // "Just play": pick what to play
  });
}

function renderLessonButton(): void {
  const btn = document.querySelector<HTMLButtonElement>('[data-action="lessons"]');
  if (btn) btn.hidden = !!ui.online;
}

/**
 * At start-up: send progress made while signed out, bring in the account's,
 * then the first time someone plays, welcome them (they start as a Sprout).
 */
async function maybeStartLessons(): Promise<void> {
  for (const id of lessonsDone) tellSite({ type: 'lesson-done', id });
  if (practiceDoneHere()) tellSite({ type: 'practice-done' });
  const account = await askSite();
  if (account) {
    for (const id of account.lessons) if (id in LESSON_BY_ID) lessonsDone.add(id);
    saveLessons(lessonsDone);
    progress.games = Math.max(progress.games, account.games);
    progress.wins = Math.max(progress.wins, account.wins);
    if (account.xp !== null) {
      // played while signed out (or offline): the account gets it now (200 a report at most)
      let extra = progress.xp - account.xp;
      while (extra > 0) {
        tellSite({ type: 'xp', amount: Math.min(extra, 200) });
        extra -= 200;
      }
      progress.xp = Math.max(progress.xp, account.xp);
    }
    saveProgress(progress);
  }
  renderRankLine();
  const welcomed = welcomedHere() || lessonsDone.size > 0 || progress.xp > 0;
  if (wantLessons) {
    wantLessons = false;
    openLessons();
  } else if (!welcomed && !ui.online && ui.records.length === 0 && !coach.isOpen()) {
    showWelcome();
  }
}

/** "Open the lessons" from the game page (now, or once the start-up check is done). */
let wantLessons = onOpenLessons(() => {
  if (!ui.online) openLessons();
});

// ── Tips during a real game (Sprout and Spud players, each tip once) ──
function tip(id: string, text: string): void {
  if (tipsSeen.has(id) || rank() === 2 || ui.lesson) return;
  tipsSeen.add(id);
  saveTips(tipsSeen);
  coach.tip(text);
}

/** After a move in a real game: check, and a piece left hanging. */
function tipsAfterMove(move: Move, after: GameStatus | null, remote: boolean): void {
  const g = ui.game;
  if (!g || !after || after.kind !== 'playing') return;
  const me = ui.online ? ui.myColor : null;
  if (after.inCheck && (me === null || safe(() => g.turn(), 'w') === me)) {
    tip('check', 'You’re in check! Only moves that get your king out are allowed: move the king, block the attack, or take the attacker.');
  }
  // the side that just moved: did it leave a piece (knight or better) where it can be taken for free?
  if (remote || tipsSeen.has('hanging')) return;
  const mover = safe(() => g.pieceAt(move.to)?.color, undefined);
  if (!mover) return;
  for (const capture of safe(() => g.legalMoves(), [] as Move[])) {
    if (!capture.captured || VALUE[capture.captured] < 3) continue;
    let defended = false;
    try {
      g.makeMove(capture);
      defended = g.legalMoves().some((m) => m.to === capture.to);
      g.undo();
    } catch {
      return;
    }
    if (!defended) {
      tip('hanging', `Careful: your ${PIECE_NAME[capture.captured]} on ${squareName(capture.to)} can be taken for free. Before each move, check what your opponent can capture.`);
      return;
    }
  }
}

// ── Keys ────────────────────────────────────────────────────────────────────

/** Waiting for the new key of a shortcut (from the "Change keys" list). */
let capturing: { action: KeyAction; slot: number } | null = null;

function kbds(action: KeyAction): string {
  return bindings[action].map((k) => `<kbd>${escapeHtml(keyName(k))}</kbd>`).join(' ');
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function renderKeys(note?: string): void {
  const hint = document.querySelector('#hint');
  if (hint) {
    const parts = ['Click or drag to move', '<kbd>Ctrl</kbd>+<kbd>Z</kbd> undo'];
    if (bindings.flip.length) parts.push(`${kbds('flip')} flip`);
    if (bindings.sound.length) parts.push(`${kbds('sound')} mute`);
    hint.innerHTML = parts.join(' &middot; ');
  }
  const flipBtn = document.querySelector<HTMLElement>('[data-action="flip"]');
  if (flipBtn) flipBtn.title = bindings.flip.length ? `Flip board (${keyName(bindings.flip[0])})` : 'Flip board';
  const binds = document.querySelector('#binds');
  if (!binds) return;
  binds.innerHTML = KEY_ACTIONS.map(({ action, label }) => {
    const cells = [0, 1].map((slot) => {
      const key = bindings[action][slot];
      const waiting = capturing?.action === action && capturing.slot === slot;
      const text = waiting ? '…' : key ? escapeHtml(keyName(key)) : '+';
      return `<button type="button" class="btn${waiting ? ' is-waiting' : ''}" data-bind="${action}:${slot}">${text}</button>`;
    });
    return `<div class="bind"><span>${label}</span>${cells.join('')}</div>`;
  }).join('');
  if (note !== undefined) document.querySelector('#bind-note')!.textContent = note;
}

// ── Online play ─────────────────────────────────────────────────────────────

const TOKEN_KEY = (gameId: string) => `chess:token:${gameId}`;
/** Fallback when localStorage is unavailable, so reconnects (without a refresh) still work. */
const memoryTokens = new Map<string, string>();

function loadToken(gameId: string): string | undefined {
  try {
    return localStorage.getItem(TOKEN_KEY(gameId)) ?? memoryTokens.get(gameId);
  } catch {
    return memoryTokens.get(gameId);
  }
}

function saveToken(gameId: string, token: string): void {
  memoryTokens.set(gameId, token);
  try {
    localStorage.setItem(TOKEN_KEY(gameId), token);
  } catch {
    // Private mode etc.: reconnecting after a refresh won't work, everything else will.
  }
}

function clockTip(): void {
  tip('clock', 'Online, your clock only runs on your turn. While you wait, you can drag your next move: it’s queued as a premove and plays the moment your opponent has moved.');
}

/** Start an online session. `hello` is the first message (create or join). */
function startOnline(hello: ClientMessage, gameId: string | null): void {
  leaveOnline();
  endLesson();
  endBot();
  const session: OnlineSession = {
    client: null!,
    gameId,
    rated: (hello.type === 'create' && hello.rated === true) || hello.type === 'find',
    searching: hello.type === 'find' ? { since: Date.now(), count: 0 } : undefined,
    mixed: false,
    players: { w: null, b: null },
    ratingChange: null,
    tc: null,
    you: null,
    moves: 0,
    clocks: { w: 0, b: 0 },
    running: null,
    receivedAt: performance.now(),
    result: null,
    offers: {},
    seated: { w: false, b: false },
    connected: { w: false, b: false },
    conn: 'connecting',
    fatal: null,
  };
  ui.online = session;
  ui.myColor = null;
  if (hello.type !== 'find') clockTip(); // (a search shows it once matched)
  ui.premoves = null;
  ui.resultDismissed = false;
  ui.resignArmed = false;
  session.client = new OnlineClient(
    () => hello,
    (msg) => {
      if (ui.online === session) onServerMessage(session, msg);
    },
    (state) => {
      if (ui.online !== session) return;
      session.conn = state;
      if (state !== 'open') ui.premoves = null;
      render();
    },
  );
  render();
}

function leaveOnline(): void {
  if (!ui.online) return;
  ui.online.client.stop();
  ui.online = null;
  ui.myColor = null;
  ui.premoves = null;
  ui.resignArmed = false;
  setGameInUrl(null);
}

function onServerMessage(s: OnlineSession, msg: ServerMessage): void {
  switch (msg.type) {
    case 'state':
      if (s.searching) {
        // matched: the rated game is on
        s.searching = undefined;
        stopSearchTimer();
        closeMenu();
        clockTip();
      }
      applyState(s, msg);
      break;

    case 'searching':
      if (s.searching) s.searching.count = msg.count;
      renderSearch();
      break;

    case 'move': {
      s.clocks = msg.clocks;
      s.running = msg.running;
      s.receivedAt = performance.now();
      if (msg.ply < ui.records.length) {
        // The echo of a move we already played (or a duplicate): just the clocks.
        render();
        break;
      }
      const move = msg.ply === ui.records.length && ui.game ? findMove(ui.game, msg.uci) : undefined;
      if (!move) {
        resync(s);
        break;
      }
      s.moves = msg.ply + 1;
      commit(move, { remote: true });
      break;
    }

    case 'offer':
      s.offers[msg.kind] = msg.by;
      render();
      break;

    case 'offer-cleared':
      delete s.offers[msg.kind];
      render();
      break;

    case 'over':
      s.result = msg.result;
      s.clocks = msg.clocks;
      s.running = null;
      s.receivedAt = performance.now();
      ui.premoves = null;
      ui.resignArmed = false;
      ui.resultDismissed = false;
      render();
      break;

    case 'players':
      s.players = msg.players;
      render();
      break;

    case 'ratings':
      s.ratingChange = msg.change;
      for (const c of ['w', 'b'] as Color[]) {
        const p = s.players[c];
        const ch = msg.change[c];
        if (p) s.players[c] = { ...p, rating: ch.after, provisional: ch.provisional, rank: ch.rankAfter ?? p.rank, placed: ch.placement ?? p.placed };
      }
      render();
      void refreshAccount(); // so the lobby shows your new rating
      // Tell the portfolio page (if we're embedded in it) to refresh its ratings panel.
      try {
        if (window.parent !== window) window.parent.postMessage({ type: 'chess-rated' }, location.origin);
      } catch {
        // not embedded on our own site: nothing to tell
      }
      break;

    case 'mixed':
      s.mixed = true;
      render();
      break;

    case 'presence':
      s.connected[msg.color] = msg.connected;
      if (msg.connected) s.seated[msg.color] = true;
      render();
      break;

    case 'rematch':
      saveToken(msg.gameId, msg.token);
      startOnline({ type: 'join', gameId: msg.gameId, token: msg.token, mobile: MOBILE }, msg.gameId);
      break;

    case 'error':
      if (s.searching) {
        // couldn't search (signed out, server without accounts...): back to the setup
        cancelSearch();
        showMenuError(serverError(msg.message, s));
        break;
      }
      if (msg.fatal) {
        s.fatal = serverError(msg.message, s);
        s.client.stop();
      } else {
        actionErrors = [serverError(msg.message, s)];
        console.warn('Server:', msg.message);
      }
      render();
      break;
  }
}

/** The server's short errors, said so a player knows what happened and what to do. */
function serverError(message: string, s: OnlineSession): string {
  switch (message) {
    case 'Game not found':
      // we were in this game: the server restarted (an update, or it slept) and games live in its memory
      return s.you !== null || s.moves > 0
        ? 'The game server restarted, so this game ended. Start a new one from Menu.'
        : 'This game no longer exists: the link is old, or the server restarted. Start a new one from Menu.';
    case 'Unknown message':
    case 'Join a game first': // (what older servers said to anything they didn't know)
      return 'The game server is being updated. Try again in a minute.';
    case 'Not in a game':
      return 'You’re not in a game right now. Start one from Menu.';
    default:
      return message;
  }
}

/** Ask the server for a fresh snapshot (rejoining does exactly that). */
function resync(s: OnlineSession): void {
  if (!s.gameId) return;
  s.client.send({ type: 'join', gameId: s.gameId, token: loadToken(s.gameId) });
}

/** Rebuild the whole game from a server snapshot. */
function applyState(s: OnlineSession, state: GameState): void {
  const firstState = s.gameId !== state.gameId || s.tc === null;
  s.gameId = state.gameId;
  s.tc = state.tc;
  s.you = state.you;
  s.clocks = state.clocks;
  s.running = state.running;
  s.receivedAt = performance.now();
  s.result = state.result;
  s.offers = { ...state.offers };
  s.seated = state.seated;
  s.connected = state.connected;
  // (?? defaults: an older game server doesn't send these yet)
  s.rated = state.rated ?? false;
  s.mixed = state.mixed ?? false;
  s.players = state.players ?? { w: null, b: null };
  s.ratingChange = state.ratingChange ?? null;
  s.moves = state.moves.length;

  if (state.token) saveToken(state.gameId, state.token);
  // From now on, (re)connecting means re-joining this game with our token.
  s.client.setHello(() => ({ type: 'join', gameId: state.gameId, token: loadToken(state.gameId) }));
  setGameInUrl(state.gameId);

  // Replay the moves, unless our board already matches (a plain reconnect).
  const ours = ui.records.map((r) => moveToUci(r.move));
  const same = !firstState && ours.length === state.moves.length && ours.every((u, i) => u === state.moves[i]);
  if (!same) {
    const g = new Game();
    const records: MoveRecord[] = [];
    for (const uci of state.moves) {
      const move = findMove(g, uci);
      if (!move) {
        console.error('Server sent a move the engine rejects:', uci);
        break;
      }
      const before = g.legalMoves();
      const color = g.turn();
      g.makeMove(move);
      records.push({ move, san: toSan(move, before, g.status()), color });
    }
    ui.game = g;
    ui.records = records;
    ui.selected = null;
    ui.selectedIsPremove = false;
    ui.promotion = null;
    ui.premoves = null;
    clearSlides(); // a rebuilt position appears as-is
  }

  ui.myColor = state.you;
  if (firstState) ui.flipped = state.you === 'b';
  ui.resultDismissed = false;
  constructorProblem = null;
  render();
}

// Pointer handling: supports both click-click and drag-and-drop.
let press: {
  sq: Square;
  x: number;
  y: number;
  wasSelected: boolean;
  ghost: HTMLElement | null;
  hover: HTMLElement | null;
} | null = null;

function squareFromPoint(x: number, y: number): Square | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.sq');
  return el && boardEl.contains(el) ? Number(el.dataset.square) : null;
}

boardEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || ui.promotion) return;
  const cell = (e.target as HTMLElement).closest<HTMLElement>('.sq');
  if (!cell) return;
  const sq = Number(cell.dataset.square);
  actionErrors = [];

  // Clicking a highlighted target square completes a click-click move (or premove).
  if (ui.selected !== null && ui.selected !== sq && tryMoveTo(ui.selected, sq)) return;

  const pickUp = canPickUp(sq);
  if (pickUp) {
    const wasSelected = ui.selected === sq;
    ui.selected = sq;
    ui.selectedIsPremove = pickUp === 'premove';
    render();
    press = { sq, x: e.clientX, y: e.clientY, wasSelected, ghost: null, hover: null };
    boardEl.setPointerCapture(e.pointerId);
    e.preventDefault();
  } else {
    ui.selected = null;
    ui.selectedIsPremove = false;
    render();
  }
});

// Right-click on the board cancels all premoves.
boardEl.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!ui.premoves && !ui.selectedIsPremove) return;
  clearPremoves();
  render();
});

boardEl.addEventListener('pointermove', (e) => {
  if (!press) return;
  const dx = e.clientX - press.x;
  const dy = e.clientY - press.y;
  if (!press.ghost && Math.hypot(dx, dy) < 5) return;

  if (!press.ghost) {
    const g = ui.game;
    const piece = g ? displayBoard(readBoard(g))[press.sq] : null;
    if (!piece) return;
    const cell = boardEl.querySelector<HTMLElement>(`[data-square="${press.sq}"]`)!;
    const size = cell.getBoundingClientRect().width;
    const ghost = pieceEl(piece, 'div');
    ghost.className = 'drag-ghost';
    ghost.style.width = ghost.style.height = `${size}px`;
    document.body.append(ghost);
    document.body.classList.add('is-dragging');
    cell.classList.add('drag-origin');
    press.ghost = ghost;
  }

  const r = press.ghost.getBoundingClientRect();
  press.ghost.style.transform = `translate(${e.clientX - r.width / 2}px, ${e.clientY - r.height / 2}px)`;

  const overSq = squareFromPoint(e.clientX, e.clientY);
  const overEl = overSq === null ? null : boardEl.querySelector<HTMLElement>(`[data-square="${overSq}"]`);
  if (overEl !== press.hover) {
    press.hover?.classList.remove('drop-hover');
    if (overEl?.classList.contains('target')) overEl.classList.add('drop-hover');
    press.hover = overEl;
  }
});

function endPress(e: PointerEvent, cancelled: boolean): void {
  if (!press) return;
  const p = press;
  press = null;
  document.body.classList.remove('is-dragging');
  p.ghost?.remove();

  if (p.ghost) {
    const to = cancelled ? null : squareFromPoint(e.clientX, e.clientY);
    droppedByDrag = true;
    try {
      if (to !== null && to !== p.sq && tryMoveTo(p.sq, to)) return;
    } finally {
      droppedByDrag = false;
    }
    render(); // dropped somewhere invalid: piece snaps back, stays selected
    return;
  }
  // It was a plain click on an already-selected piece: toggle selection off.
  if (p.wasSelected && !cancelled) {
    ui.selected = null;
    ui.selectedIsPremove = false;
    render();
  }
}
boardEl.addEventListener('pointerup', (e) => endPress(e, false));
boardEl.addEventListener('pointercancel', (e) => endPress(e, true));

// Buttons
document.addEventListener('click', (e) => {
  const bind = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-bind]');
  if (bind) {
    const [action, slot] = bind.dataset.bind!.split(':');
    capturing = { action: action as KeyAction, slot: Number(slot) };
    bind.blur();
    renderKeys('');
    return;
  }
  const actionEl = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
  const action = actionEl?.dataset.action;
  switch (action) {
    // ── The menu (ui/menu.ts) ──
    case 'menu':
      openMenu();
      break;
    case 'menu-go':
      openMenu(actionEl!.dataset.to as MenuScreen);
      break;
    case 'menu-back':
      menuBack();
      break;
    case 'cancel-search':
      cancelSearch();
      break;
    case 'menu-close':
      closeMenu();
      break;
    case 'menu-local':
      closeMenu();
      newGame();
      break;
    case 'menu-bots':
      renderBots();
      openMenu('bots');
      break;
    case 'bot-side':
      botSide = (actionEl!.dataset.side as Color | 'random') ?? 'random';
      localStorage.setItem('chess:bot-side', botSide);
      renderBots();
      break;
    case 'menu-bot': {
      const bot = BOT_BY_ID[actionEl!.dataset.bot ?? ''];
      if (!bot) break;
      closeMenu();
      startBot(bot, botSide);
      break;
    }
    case 'menu-online':
      wantRated = actionEl!.dataset.rated === '1';
      document.getElementById('online-title')!.textContent = wantRated ? 'Rated game' : 'Casual game';
      document.getElementById('online-crumbs')!.textContent = `Online › ${wantRated ? 'Rated' : 'Casual'}`;
      document.getElementById('online-color-label')!.hidden = wantRated;
      document.getElementById('online-go')!.textContent = wantRated ? '🔍 Find opponent' : 'Create game';
      document.getElementById('online-note')!.textContent = wantRated
        ? 'We find someone near your rating who wants the same time control. Colours are random.'
        : 'You get a link to send your opponent.';
      showMenuError('');
      openMenu('online-setup');
      void refreshAccount();
      break;
    case 'board':
      setBoardColour(actionEl!.dataset.board ?? '');
      render();
      break;
    case 'pref':
      togglePref(actionEl!.dataset.pref ?? '');
      setSlidesEnabled(prefs.anim);
      render();
      break;
    case 'lessons':
      openLessons();
      break;
    case 'keys-reset':
      capturing = null;
      resetKeys();
      renderKeys('Back to the default keys.');
      break;
    case 'new':
      if (ui.bot) startBot(ui.bot.bot, ui.bot.choice); // a rematch, same colour choice
      else newGame();
      break;
    case 'undo':
      undo();
      break;
    case 'flip':
      flip();
      break;
    case 'sound':
      toggleSound();
      break;
    case 'dismiss':
      ui.resultDismissed = true;
      render();
      break;
    case 'result-again':
      ui.resultDismissed = false;
      render();
      break;
    case 'cancel-promotion':
      ui.promotion = null;
      render();
      break;

    // ── Online ──
    case 'create-online':
      void createOnline();
      break;
    case 'signin':
      e.preventDefault();
      goToSignIn();
      break;
    case 'copy-invite': {
      const s = ui.online;
      if (!s?.gameId) break;
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button')!;
      navigator.clipboard
        ?.writeText(inviteLink(s.gameId))
        .then(() => {
          btn.textContent = 'Copied!';
          setTimeout(() => (btn.textContent = 'Copy'), 1500);
        })
        .catch(() => document.querySelector<HTMLInputElement>('#invite-link')?.select());
      break;
    }
    case 'resign':
      if (!ui.online) break;
      if (!ui.resignArmed) {
        ui.resignArmed = true;
        setTimeout(() => {
          ui.resignArmed = false;
          render();
        }, 3000);
      } else {
        ui.resignArmed = false;
        ui.online.client.send({ type: 'resign' });
      }
      render();
      break;
    case 'draw-offer':
      ui.online?.client.send({ type: 'draw-offer' });
      break;
    case 'offer-accept':
      ui.online?.client.send({ type: 'draw-accept' });
      break;
    case 'offer-decline':
      ui.online?.client.send({ type: 'draw-decline' });
      break;
    case 'rematch': {
      const s = ui.online;
      if (!s || s.you === null) break;
      s.client.send({ type: s.offers.rematch && s.offers.rematch !== s.you ? 'rematch-accept' : 'rematch-offer' });
      break;
    }
  }
});

function toggleSound(): void {
  setMuted(!isMuted());
  unlockAudio();
  if (!isMuted()) playSound('move'); // a little confirmation tap
  render();
}

// Browsers only allow sound after the first click or key press on the page.
document.addEventListener('pointerdown', unlockAudio, { capture: true });
document.addEventListener('keydown', unlockAudio, { capture: true });

// Tick the running clock between server updates.
setInterval(() => {
  if (ui.online?.running) renderClocks(ui.online);
}, 100);

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (capturing) {
    e.preventDefault();
    if (e.repeat) return;
    const { action, slot } = capturing;
    capturing = null;
    renderKeys(e.key === 'Escape' ? '' : bindKey(action, slot, keyOf(e)));
    return;
  }
  if (menuKey(e)) return;
  if ((e.target as HTMLElement).closest('input, select, textarea')) return;
  if ((e.ctrlKey || e.metaKey) && keyOf(e) === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const action = actionFor(keyOf(e));
  if (keyOf(e) === 'b' && !e.repeat && (!resultEl.hidden || !document.getElementById('result-again')!.hidden)) {
    // Show board / back to the result
    ui.resultDismissed = !resultEl.hidden;
    render();
    return;
  }
  if (action === 'flip') {
    flip();
  } else if (action === 'sound') {
    toggleSound();
  } else if (action === 'close') {
    if (ui.promotion) ui.promotion = null;
    else if (ui.premoves) clearPremoves();
    else if (!resultEl.hidden) ui.resultDismissed = true;
    else {
      ui.selected = null;
      ui.selectedIsPremove = false;
    }
    render();
  }
});

/** Rated or Casual, picked in the menu (Play › Online). */
let wantRated = false;

function showMenuError(text: string): void {
  const el = document.getElementById('menu-error');
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
}

/** Create an online game; rated ones carry a fresh ticket proving who you are. */
async function createOnline(): Promise<void> {
  const { tc, color } = readLobbyForm();
  const rated = wantRated;
  const createBtn = document.querySelector<HTMLButtonElement>('[data-action="create-online"]')!;
  createBtn.disabled = true;
  try {
    const acct = await refreshAccount();
    const ticket = ticketOf(acct);
    if (rated && !ticket) {
      showMenuError(
        acct.kind === 'unavailable'
          ? 'Rated games need the site’s accounts. Play a casual game instead.'
          : 'Sign in on the site to play rated games (the link above), or play a casual game.',
      );
      return;
    }
    showMenuError('');
    if (rated) {
      // rated games are matchmade: wait on the searching screen until the server pairs us
      startOnline({ type: 'find', tc, ticket, mobile: MOBILE }, null);
      openMenu('searching');
      renderSearch();
      stopSearchTimer();
      searchTimer = setInterval(renderSearch, 1000);
      return;
    }
    closeMenu();
    startOnline({ type: 'create', tc, color, rated, ticket, mobile: MOBILE }, null);
  } finally {
    createBtn.disabled = false;
  }
}

let searchTimer: ReturnType<typeof setInterval> | null = null;
function stopSearchTimer(): void {
  if (searchTimer) clearInterval(searchTimer);
  searchTimer = null;
}

/** The searching screen's line: who else is looking, and for how long we have. */
function renderSearch(): void {
  const el = document.getElementById('search-status');
  const search = ui.online?.searching;
  if (!el || !search) return;
  const secs = Math.floor((Date.now() - search.since) / 1000);
  const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const others = Math.max(0, search.count - 1);
  const who = search.count === 0 ? 'Connecting…' : others === 0 ? 'Waiting for another player' : `${others} other ${others === 1 ? 'player' : 'players'} searching`;
  el.textContent = `${who} · ${time}`;
}

/** Stop looking for a rated opponent and go back to the setup screen. */
function cancelSearch(): void {
  stopSearchTimer();
  if (ui.online?.searching) {
    ui.online.client.send({ type: 'unfind' });
    leaveOnline();
  }
  openMenu('online-setup');
  render();
}
onCancelSearch(cancelSearch);

// Changing the time control changes which rating the lobby shows.
document.querySelector('#online-tc')?.addEventListener('change', () => renderAccount(account));

// Start: a local game, or join the online game in the link (?game=<id>).
const linkedGame = new URLSearchParams(location.search).get('game');
applyLook();
setSlidesEnabled(prefs.anim);
newGame();
renderKeys();
// the start menu, unless the link says what to open (a game, a position, the lessons)
if (!linkedGame && !new URLSearchParams(location.search).get('fen') && !wantLessons) openMenu();
void (async () => {
  const acct = await refreshAccount(); // also shows the Rated switch if the site has accounts
  if (linkedGame) {
    startOnline({ type: 'join', gameId: linkedGame, token: loadToken(linkedGame), ticket: ticketOf(acct), mobile: MOBILE }, linkedGame);
  }
})();
if (!linkedGame && !new URLSearchParams(location.search).get('fen')) void maybeStartLessons();
