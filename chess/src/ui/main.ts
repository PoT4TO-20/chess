// ─────────────────────────────────────────────────────────────────────────────
//  UI layer: renders the board and turns clicks/drags into engine calls.
//  You don't need to touch this file. It only uses the ChessGame interface,
//  so whatever you do inside game.ts, this keeps working.
// ─────────────────────────────────────────────────────────────────────────────

import './style.css';
import { Game } from '../game';
import { NotImplementedError } from '../todo';
import type { ChessGame, Color, GameStatus, Move, Piece, PieceType, Square } from '../types';
import { OnlineClient } from '../net/client';
import type { ClientMessage, GameResult, GameState, ServerMessage } from '../net/protocol';
import { findMove, moveToUci } from '../net/uci';
import { FILES, squareName, toSan } from './notation';
import {
  type OnlineSession,
  goToSignIn,
  inviteLink,
  ratingText,
  readLobbyForm,
  renderAccount,
  renderClocks,
  renderOnlinePanel,
  setGameInUrl,
} from './online';
import { type Account, fetchAccount } from '../net/account';
import { SPEED_NAME, speedOf } from '../net/speed';

/** The signed-in site account (for rated games), refreshed before creating/joining. */
let account: Account = { kind: 'unavailable' };
async function refreshAccount(): Promise<Account> {
  account = await fetchAccount();
  renderAccount(account);
  return account;
}
const ticketOf = (a: Account) => (a.kind === 'signed-in' ? a.ticket : undefined);

/** A player's name: their account name in online games, otherwise White/Black. */
const nameOf = (color: Color) => ui.online?.players[color]?.name ?? COLOR_NAME[color];
import { pieceUrl } from './pieces';
import { type Premove, premoveTargets, projectBoard } from './premove';
import { applySlides, clearSlides, queueSlide } from './slides';
import { type SoundKind, isMuted, playSound, setMuted, unlockAudio } from './sound';
import { KEY_ACTIONS, type KeyAction, actionFor, bindKey, bindings, keyName, keyOf, resetKeys } from './keys';
import {
  PRACTICE,
  askSiteIfDone,
  markPracticeDone,
  markPracticeSkipped,
  practiceDoneHere,
  practiceSkipped,
  tellSite,
} from './practice';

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
  /**
   * Practice: the step (0-based) and what's showing. `wait` blocks the board
   * while a right move moves on or a wrong one is taken back.
   */
  practice: null as { step: number; note: string; tone: '' | 'good' | 'bad'; wait: boolean; finished: boolean } | null,
};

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
  if (ui.practice) return turn === 'w' && !ui.practice.wait && !ui.practice.finished;
  if (!ui.online) return true; // hotseat
  return ui.myColor === turn && onlineReady();
}

/** The color that can queue premoves while `turn` is to move, if any. */
function premoverColor(turn: Color): Color | null {
  if (ui.practice) return null;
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
  renderPractice();
  renderResult(status);
  renderPromotion();
  renderNotice();
  renderOnlinePanel(ui.online, ui.resignArmed);
  renderClocks(ui.online);

  undoBtn.disabled = !g || ui.records.length === 0 || ui.online !== null;
  undoBtn.title = ui.online ? 'Undo is off in online games' : 'Undo (Ctrl+Z)';
  soundBtn.setAttribute('aria-pressed', String(!isMuted()));
  soundBtn.classList.toggle('is-muted', isMuted());
  soundBtn.title = isMuted() ? 'Sound off (M)' : 'Sound on (M)';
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
  el.querySelector('.player-rating')!.textContent = info?.rating !== undefined ? `(${ratingText(info)})` : '';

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
  switch (status.kind) {
    case 'playing':
      if (status.inCheck) {
        statusEl.classList.add('is-check');
        text.innerHTML = `${COLOR_NAME[turn]} to move &middot; <em>check!</em>`;
      } else {
        text.textContent = `${COLOR_NAME[turn]} to move`;
      }
      break;
    case 'checkmate':
      statusEl.classList.add('is-over');
      statusEl.dataset.turn = status.winner;
      text.textContent = `Checkmate · ${COLOR_NAME[status.winner]} wins`;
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

/** "Rapid rating 812 → 821 (+9)" on the result card of a rated game. */
function renderRatingChange(): void {
  const el = resultEl.querySelector<HTMLElement>('.result-rating')!;
  const s = ui.online;
  el.hidden = true;
  if (!s?.rated || !s.result || s.result.reason === 'aborted' || !s.tc) return;
  const speed = SPEED_NAME[speedOf(s.tc)];
  el.hidden = false;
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
      const who = s.you ? `${speed} rating` : nameOf(c);
      return [
        ...(i > 0 ? [' · '] : []),
        `${who} ${ch.before} → ${ch.after}${ch.provisional ? '?' : ''} (`,
        delta,
        ')',
      ];
    }),
  );
}

function renderResult(status: GameStatus | null): void {
  const kicker = resultEl.querySelector('.result-kicker')!;
  const title = resultEl.querySelector('.result-title')!;
  renderResultButton();
  renderRatingChange();
  const onlineResult = ui.online?.result;
  if (onlineResult && !ui.resultDismissed) {
    const text = describeResult(onlineResult);
    kicker.textContent = text.kicker;
    title.textContent = text.title;
    resultEl.hidden = false;
    return;
  }
  if (!status || status.kind === 'playing' || ui.resultDismissed || ui.practice) {
    resultEl.hidden = true;
    return;
  }
  if (status.kind === 'checkmate') {
    kicker.textContent = 'Checkmate';
    title.textContent = `${COLOR_NAME[status.winner]} wins`;
  } else if (status.kind === 'stalemate') {
    kicker.textContent = 'Stalemate';
    title.textContent = 'Draw';
  } else {
    kicker.textContent = 'Draw';
    title.textContent = `By ${drawReasonText(status.reason)}`;
  }
  resultEl.hidden = false;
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
  ui.practice = null;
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
  if (!g || ui.records.length === 0 || ui.online || ui.practice) return;
  actionErrors = [];
  try {
    g.undo();
    const undone = ui.records.pop();
    if (undone) {
      queueMoveSlides(undone.move, true);
      playSound('move');
    }
  } catch (err) {
    report(err, actionErrors);
  }
  ui.selected = null;
  ui.selectedIsPremove = false;
  ui.promotion = null;
  ui.premoves = null;
  ui.resultDismissed = false;
  render();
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
  if (ui.practice && !remote) practiceMoved(move, after);
}

// ── Practice ────────────────────────────────────────────────────────────────

const practiceEl = $('#practice');

/** Set up practice step `step` (0-based) on its own position. */
function practiceLoad(step: number, note = '', tone: '' | 'good' | 'bad' = ''): void {
  const fen = PRACTICE[step].fen;
  let game: ChessGame;
  try {
    game = new Game(fen);
  } catch (err) {
    console.error('Practice needs the engine to load positions', err);
    newGame();
    return;
  }
  ui.game = game;
  ui.records = [];
  ui.selected = null;
  ui.selectedIsPremove = false;
  ui.promotion = null;
  ui.premoves = null;
  ui.flipped = false;
  ui.practice = { step, note, tone, wait: false, finished: false };
  clearSlides();
  render();
}

function startPractice(): void {
  if (ui.online) return; // not in the middle of an online game
  newGame();
  practiceLoad(0);
}

const PRACTICE_PAUSE_MS = 900;

function practiceMoved(move: Move, after: GameStatus | null): void {
  const p = ui.practice!;
  const step = PRACTICE[p.step];
  p.wait = true;
  if (step.done(move, after)) {
    p.note = p.step + 1 < PRACTICE.length ? 'Well done!' : '';
    p.tone = 'good';
    render();
    setTimeout(() => {
      if (ui.practice !== p) return; // left practice meanwhile
      if (p.step + 1 < PRACTICE.length) practiceLoad(p.step + 1);
      else finishPractice();
    }, PRACTICE_PAUSE_MS);
  } else {
    p.note = step.retry;
    p.tone = 'bad';
    render();
    setTimeout(() => {
      if (ui.practice !== p) return;
      practiceLoad(p.step, step.retry, 'bad');
    }, PRACTICE_PAUSE_MS);
  }
}

function finishPractice(): void {
  const p = ui.practice;
  if (!p) return;
  p.finished = true;
  p.wait = false;
  markPracticeDone();
  tellSite({ type: 'practice-done' });
  playSound('check');
  render();
}

function skipPractice(): void {
  if (!ui.practice?.finished) markPracticeSkipped();
  newGame();
}

function renderPractice(): void {
  const p = ui.practice;
  practiceEl.hidden = !p;
  const practiceBtn = document.querySelector<HTMLButtonElement>('[data-action="practice"]');
  if (practiceBtn) practiceBtn.hidden = !!ui.online || !!p;
  if (!p) return;
  const stepEl = practiceEl.querySelector('.practice-step')!;
  const textEl = practiceEl.querySelector('.practice-text')!;
  const exitBtn = practiceEl.querySelector<HTMLButtonElement>('[data-action="practice-exit"]')!;
  const skipBtn = practiceEl.querySelector<HTMLButtonElement>('[data-action="practice-skip"]')!;
  if (p.finished) {
    stepEl.textContent = 'PRACTICE COMPLETE';
    textEl.textContent = 'You know the moves: pawns, captures, castling and checkmate. Now play a real game!';
    textEl.className = 'practice-text is-good';
  } else {
    stepEl.textContent = `STEP ${p.step + 1} OF ${PRACTICE.length}`;
    const task = PRACTICE[p.step].text;
    textEl.textContent = p.note && p.wait ? p.note : p.note ? `${p.note} ${task}` : task;
    textEl.className = `practice-text${p.tone ? ` is-${p.tone}` : ''}`;
  }
  exitBtn.hidden = !p.finished;
  skipBtn.hidden = p.finished;
}

/** On first visit, open practice by itself (unless done here, on the account, or skipped this visit). */
async function maybeStartPractice(): Promise<void> {
  if (practiceDoneHere()) {
    tellSite({ type: 'practice-done' }); // finished while signed out: the site saves it once signed in
    return;
  }
  if (practiceSkipped()) return;
  const doneOnAccount = await askSiteIfDone();
  if (doneOnAccount || ui.online || ui.records.length > 0) return;
  startPractice();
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

/** Start an online session. `hello` is the first message (create or join). */
function startOnline(hello: ClientMessage, gameId: string | null): void {
  leaveOnline();
  const session: OnlineSession = {
    client: null!,
    gameId,
    rated: hello.type === 'create' && hello.rated === true,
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
      applyState(s, msg);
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
        if (p) s.players[c] = { ...p, rating: msg.change[c].after, provisional: msg.change[c].provisional };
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

    case 'presence':
      s.connected[msg.color] = msg.connected;
      if (msg.connected) s.seated[msg.color] = true;
      render();
      break;

    case 'rematch':
      saveToken(msg.gameId, msg.token);
      startOnline({ type: 'join', gameId: msg.gameId, token: msg.token }, msg.gameId);
      break;

    case 'error':
      if (msg.fatal) {
        s.fatal = msg.message;
        s.client.stop();
      } else {
        actionErrors = [msg.message];
        console.warn('Server:', msg.message);
      }
      render();
      break;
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
  const action = (e.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action;
  switch (action) {
    case 'practice':
      startPractice();
      break;
    case 'practice-skip':
      skipPractice();
      break;
    case 'practice-exit':
      newGame();
      break;
    case 'keys-reset':
      capturing = null;
      resetKeys();
      renderKeys('Back to the default keys.');
      break;
    case 'new':
      newGame();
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
  if ((e.target as HTMLElement).closest('input, select, textarea')) return;
  if ((e.ctrlKey || e.metaKey) && keyOf(e) === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const action = actionFor(keyOf(e));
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

/** Create an online game; rated ones carry a fresh ticket proving who you are. */
async function createOnline(): Promise<void> {
  const { tc, color, rated } = readLobbyForm();
  const createBtn = document.querySelector<HTMLButtonElement>('[data-action="create-online"]')!;
  createBtn.disabled = true;
  try {
    const acct = await refreshAccount();
    const ticket = ticketOf(acct);
    if (rated && !ticket) {
      actionErrors = ['Sign in on the site to play rated games.'];
      render();
      return;
    }
    startOnline({ type: 'create', tc, color, rated, ticket }, null);
  } finally {
    createBtn.disabled = false;
  }
}

// Changing the time control changes which rating the lobby shows.
document.querySelector('#online-tc')?.addEventListener('change', () => renderAccount(account));

// Start: a local game, or join the online game in the link (?game=<id>).
const linkedGame = new URLSearchParams(location.search).get('game');
newGame();
renderKeys();
void (async () => {
  const acct = await refreshAccount(); // also shows the Rated switch if the site has accounts
  if (linkedGame) {
    startOnline({ type: 'join', gameId: linkedGame, token: loadToken(linkedGame), ticket: ticketOf(acct) }, linkedGame);
  }
})();
if (!linkedGame && !new URLSearchParams(location.search).get('fen')) void maybeStartPractice();
