// ─────────────────────────────────────────────────────────────────────────────
//  UI layer: renders the board and turns clicks/drags into engine calls.
//  You don't need to touch this file. It only uses the ChessGame interface,
//  so whatever you do inside game.ts, this keeps working.
// ─────────────────────────────────────────────────────────────────────────────

import { boardsStale, boardsAction, renderBoards } from './boards';
import './emoji.css';
import './style.css';
import './menus.css';
import './review.css';
import { closeReview, openReview, reviewKey } from './review';
import { parseGame, scoreOf, type Score } from '../pgn';
import { movesOf, savedGames, saveGame, sideOf } from './history';
import { askTotals, renderTotals, startGrades } from './grades';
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
  ui.bot ? (color === ui.bot.color ? ui.bot.bot.name : 'You') : ui.online?.players[color]?.name ?? COLOR_NAME[color];
import { PIECE_SETS, outlineUrl, pieceSet, pieceUrl, setPieceSet } from './pieces';
import { type Premove, premoveTargets, projectBoard } from './premove';
import { applySlides, clearSlides, queueSlide, setSlidesEnabled } from './slides';
import {
  BOARD_COLOURS,
  BOARD_SWATCHES,
  type MenuScreen,
  applyLook,
  closeMenu,
  cycleFx,
  menuBack,
  menuKey,
  menuOpen,
  menuScreen,
  onCancelSearch,
  onMenuClose,
  onScreenOpen,
  openMenu,
  openTab,
  prefs,
  renderMenu,
  setBoardColour,
  togglePref,
} from './menu';
import { dressButtons, enterScreen, launchFrom, startFall } from './menu-art';
import { GOLD, PIECE_COLORS, burst, popout, shake } from './fx';
import {
  DAILY_FIRST,
  FAILED,
  LEVELS,
  SOLVED_LATER,
  SOLVED_ON_THE_DAY,
  dailyPuzzles,
  dailyXp,
  dayLabel,
  marksOf,
  monthGrid,
  readRecord,
  setMark,
  shiftDay,
  streak as dailyStreak,
  today,
} from './daily';
import { type SoundKind, isMuted, playSound, setMuted, unlockAudio } from './sound';
import { KEY_ACTIONS, type KeyAction, actionFor, bindKey, bindings, keyName, keyOf, resetKeys } from './keys';
import {
  askSite,
  onOpenPuzzles,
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
import {
  type Puzzle,
  done as puzzlesDone,
  loadBand,
  loadIndex,
  path as puzzlePath,
  puzzleById,
  savePath,
  pickPuzzle,
  puzzleGoal,
  puzzleXp,
  ratingAfter,
  saveDone,
  saveSeen,
  saveStats as savePuzzleStats,
  seen as puzzlesSeen,
  stats as puzzleStats,
  themeName,
} from '../puzzles';
import { type RankData, coach } from './coach';
import { engine } from '../bot/engine';
import { BOTS, BOT_BY_ID, BUILTIN_BOTS, type Bot, type BotMoment, type MoveTraits, applyBotChanges, botLine, chooseMove, nextRandomLine, openingMoves, pickElo, plainSan, searchFor, thinkDelay } from '../bot/bots';
import { type Arrow, hasMarks, markColor, marksSvg, newMarks, squareFill, toggleMark } from './marks';
import './look.css'; // the cave: last, it goes over the others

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
  /** The puzzle being played, or null. See "Puzzles" below. */
  puzzle: null as PuzzleRun | null,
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

interface PuzzleRun {
  p: Puzzle;
  /** The index in p.moves of the next move to be played. */
  step: number;
  /** The side you play. */
  solver: Color;
  state: 'starting' | 'playing' | 'solved' | 'failed';
  /** A wrong move is still on the board (taken back in a moment). */
  wrong: boolean;
  /** The square Hint marks now, or null (cleared once that move is played). */
  hint: Square | null;
  /** Hint was used: a solve then doesn't raise the rating and pays half XP. */
  hinted: boolean;
  /** Show solution is playing (or played). */
  shown: boolean;
  /** Not rated: a retry, or a puzzle you've been given before. */
  practice: boolean;
  /** The rating change, once it's over (null: not rated). */
  change: number | null;
  xp: number;
  /** A daily puzzle (Daily tab): its day and level (0 easy, 1 medium, 2 hard). Not rated. */
  daily: { day: string; level: number } | null;
  /** Its place on the path (Puzzles screen, 0 = puzzle 1), or null (a daily). */
  node: number | null;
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
const marksEl = $('#marks');
const promotionEl = $('#promotion');
const promotionColumn = $('.promotion-column');
const resultEl = $('#result');
const noticeEl = $('#notice');
const statusEl = $('#status');
const moveListEl = $('#move-list');
const movesEmptyEl = $('#moves-empty');
const undoBtn = $<HTMLButtonElement>('[data-action="undo"]');
const resultPrimaryBtn = $<HTMLButtonElement>('#result-primary');
const reviewBtn = $<HTMLButtonElement>('#result-review');
const soundBtn = $<HTMLButtonElement>('[data-action="sound"]');
const playerTop = $('#player-top');
const playerBottom = $('#player-bottom');

// ── Arrows and highlighted squares (marks.ts) ───────────────────────────────

let marks = newMarks();
let marksGame: unknown = null; // a new game starts with a clean board
/** A right-drag in progress: where it started, where the pointer is, the colour. */
let drawing: Arrow | null = null;

function renderMarks(): void {
  marksEl.innerHTML = marksSvg(marks, squareToCell, drawing);
}
function clearMarks(): boolean {
  if (!hasMarks(marks)) return false;
  marks = newMarks();
  return true;
}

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
  if (ui.puzzle) return ui.puzzle.state === 'playing' && !ui.puzzle.wrong && turn === ui.puzzle.solver;
  if (ui.bot) return turn !== ui.bot.color;
  if (!ui.online) return true; // hotseat
  return ui.myColor === turn && onlineReady();
}

/** The color that can queue premoves while `turn` is to move, if any. */
function premoverColor(turn: Color): Color | null {
  if (ui.puzzle) return null;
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
  if (g !== marksGame) {
    marksGame = g;
    marks = newMarks();
    drawing = null;
  }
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
      if (sq === checkSquare && status?.kind === 'checkmate') cell.classList.add('is-mated');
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

      if (ui.puzzle?.hint === sq) cell.classList.add('focus');
      const mark = marks.squares.get(sq);
      if (mark) {
        cell.classList.add('marked');
        cell.style.setProperty('--mark', squareFill(mark));
      }

      if (col === 0) cell.append(coord('rank', String(rank + 1)));
      if (row === 7) cell.append(coord('file', FILES[file]));
      if (piece) cell.append(pieceEl(piece));

      cells.push(cell);
    }
  }
  boardEl.replaceChildren(...cells);
  renderMarks();
  applySlides((sq) => boardEl.querySelector<HTMLElement>(`[data-square="${sq}"] .piece`), squareToCell);

  renderPlayers(turn, over);
  renderStatus(turn, status);
  renderMoves();
  renderResult(status);
  renderPromotion();
  renderNotice();
  renderOnlinePanel(ui.online, ui.resignArmed);
  renderClocks(ui.online);

  undoBtn.disabled = !g || ui.records.length === 0 || ui.online !== null || ui.puzzle !== null;
  undoBtn.title = ui.online ? 'Undo is off in online games' : 'Undo (Ctrl+Z)';
  soundBtn.setAttribute('aria-pressed', String(!isMuted()));
  soundBtn.classList.toggle('is-muted', isMuted());
  soundBtn.title = isMuted() ? 'Sound off (M)' : 'Sound on (M)';
  renderMenu({ muted: isMuted(), flipped: ui.flipped });
  renderBackCard();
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
  // the site's Owner plays online with a 👑 after their name
  const owner = !ui.bot && ui.online?.players[color]?.owner;
  el.querySelector('.player-name')!.textContent = nameOf(color) + (owner ? ' 👑' : '');
  // the bot's picture by its name
  const botHere = ui.bot && color === ui.bot.color ? ui.bot.bot : null;
  let pic = el.querySelector<HTMLElement>('.player-pic');
  if (botHere && pic?.dataset.bot !== botHere.id) {
    pic?.remove();
    pic = botFace(botHere, 'player-pic');
    pic.dataset.bot = botHere.id;
    el.querySelector('.player-name')!.before(pic);
  } else if (!botHere) pic?.remove();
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

/** Where the game on the board started. */
function gameStartFen(): string {
  return ui.bot?.fen ?? (ui.online ? START_FEN : new URLSearchParams(location.search).get('fen') ?? START_FEN);
}

/** "Checkmate: You win!" for the game on the board, once it's over. */
function resultLine(): string {
  const r = ui.online?.result;
  if (r) {
    const t = describeResult(r);
    return `${t.kicker}: ${t.title}`;
  }
  const st = currentStatus();
  if (!st || st.kind === 'playing') return 'The battle is over';
  if (st.kind === 'checkmate')
    return `Checkmate: ${ui.bot ? (st.winner === ui.bot.color ? `${ui.bot.bot.name} wins` : 'You win!') : `${COLOR_NAME[st.winner]} wins`}`;
  if (st.kind === 'stalemate') return 'Stalemate: Draw';
  return `Draw: By ${drawReasonText(st.reason)}`;
}

/** Who won the game on the board, once it's over. */
function resultScore(): Score {
  const r = ui.online?.result;
  if (r) return r.reason === 'aborted' ? '*' : r.winner === 'w' ? '1-0' : r.winner === 'b' ? '0-1' : '1/2-1/2';
  return (ui.game && scoreOf(ui.game as Game)) ?? '*';
}

/** Your side in the game on the board: null in pass and play, and when watching. */
const mySide = (): Color | null => (ui.online ? ui.online.you : ui.bot ? other(ui.bot.color) : null);
const gameKey = (): string => ui.online?.gameId ?? `${gameStartFen()}|${ui.records.map((r) => moveToUci(r.move)).join(' ')}`;

/** Keep the game that just ended for the Review tab (history.ts). */
function rememberGame(): void {
  const g = ui.game;
  if (!g || ui.puzzle || ui.records.length < 2 || !gameOver()) return;
  const s = ui.online;
  if (s && (!s.result || s.result.reason === 'aborted')) return;
  const fen = gameStartFen();
  const moves = ui.records.map((r) => moveToUci(r.move));
  saveGame({
    id: gameKey(),
    at: Date.now(),
    kind: s ? 'online' : ui.bot ? 'bot' : 'local',
    fen,
    moves,
    names: { w: nameOf('w'), b: nameOf('b') },
    result: resultLine(),
    score: resultScore(),
    flipped: ui.flipped,
    you: mySide() ?? undefined,
  });
}

/** Open the review (review.ts) of the game on the board, once it's over. */
function openGameReview(): void {
  if (!ui.game || ui.puzzle || ui.records.length < 2 || !gameOver()) return;
  openReview({
    fen: gameStartFen(),
    moves: ui.records.map((r) => r.move),
    names: { w: nameOf('w'), b: nameOf('b') },
    flipped: ui.flipped,
    result: resultLine(),
    score: resultScore(),
    you: mySide(),
    id: gameKey(),
  });
}

function renderResultButton(): void {
  reviewBtn.hidden = !ui.game || !!ui.puzzle || ui.records.length < 2;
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
  rememberGame();
  const kicker = resultEl.querySelector('.result-kicker')!;
  const title = resultEl.querySelector('.result-title')!;
  renderResultButton();
  renderRatingChange();
  const onlineResult = ui.online?.result;
  // Show board hid the result: a button brings it back
  const finished = !!onlineResult || (!!status && status.kind !== 'playing');
  document.getElementById('result-again')!.hidden = !(finished && ui.resultDismissed && !ui.puzzle);
  if (onlineResult && !ui.resultDismissed) {
    const text = describeResult(onlineResult);
    kicker.textContent = text.kicker;
    title.textContent = text.title;
    renderResultFacts(onlineResult.winner);
    resultEl.hidden = false;
    return;
  }
  if (!status || status.kind === 'playing' || ui.resultDismissed || ui.puzzle) {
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
  renderResultFacts(status.kind === 'checkmate' ? status.winner : null);
  resultEl.hidden = false;
}

/** The result card's picture (the winner's king, yours laid down when you lost, both after a draw)
 *  and its numbers: how many moves, and the pieces each side took. */
function renderResultFacts(winner: Color | null): void {
  const mine = mySide();
  const lost = !!winner && !!mine && winner !== mine;
  resultEl.classList.toggle('is-lost', lost);
  resultEl.classList.toggle('is-draw', !winner);
  const kings: Color[] = winner ? [lost ? mine! : winner] : ['w', 'b'];
  resultEl.querySelector('.result-crest')!.replaceChildren(...kings.map((color) => pieceEl({ type: 'k', color })));
  const took = (c: Color) => ui.records.filter((r) => r.color === c && r.move.captured).length;
  const facts: [string, string][] = [
    ['Moves', String(Math.ceil(ui.records.length / 2))],
    ['White took', String(took('w'))],
    ['Black took', String(took('b'))],
  ];
  resultEl.querySelector('.result-facts')!.replaceChildren(
    ...facts.map(([name, value]) => {
      const box = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = name;
      const dd = document.createElement('dd');
      dd.textContent = value;
      box.append(dt, dd);
      return box;
    }),
  );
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
      // On a phone, the tap that moved the pawn ends on the queen that has just appeared under
      // the finger: only a press that started on the button picks it (or a key: detail 0).
      let pressed = false;
      btn.addEventListener('pointerdown', () => (pressed = true));
      btn.addEventListener('click', (e) => {
        if (!pressed && e.detail !== 0) return;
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
  endPuzzle();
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
  if (!g || ui.records.length === 0 || ui.online || ui.puzzle) return;
  actionErrors = [];
  const b = ui.bot;
  if (b) {
    stopBotThinking();
    b.tookBack = true;
    botEval = null;
    botMood = 'even';
    botSay('takeback');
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

  if (!remote) clearMarks(); // your move: the plan is done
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
  moveEffects(move, after, color);
  if (ui.bot && !remote) {
    if (after?.kind === 'checkmate') botSay('lose', true);
    else if (after?.kind === 'stalemate' || after?.kind === 'draw') botSay('draw', true);
    void botTurn();
  }
  if (ui.puzzle && !remote) puzzleMoved(move, after);
  else if (!ui.puzzle) tipsAfterMove(move, after, remote);
}

/** Popouts and bursts (fx.ts): check, mate, draws, captures. */
function moveEffects(move: Move, after: GameStatus | null, color: Color): void {
  if (move.captured) burst(boardEl.querySelector(`[data-square="${move.to}"]`), [...PIECE_COLORS[other(color)]], 12);
  if (!after) return;
  if (after.kind === 'checkmate') {
    popout('CHECKMATE!', 'mate');
    burst(boardEl, [...PIECE_COLORS[after.winner], ...GOLD], 46, 1.4);
    shake();
  } else if (after.kind === 'stalemate') popout('STALEMATE', 'draw');
  else if (after.kind === 'draw') popout('DRAW', 'draw');
  else if (after.inCheck) popout('CHECK', 'check');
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
/** Which tab of Play › Bots is open: the built-in bots, or the ones the Owner added. */
let botTab: 'classic' | 'owner' = localStorage.getItem('chess:bot-tab') === 'owner' ? 'owner' : 'classic';
const isBuiltin = (id: string) => BUILTIN_BOTS.some((b) => b.id === id);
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
  botEval = null;
  botMood = 'even';
  lastSaid = -Infinity;
  saidRandom.clear();
  movesToRandom = randomGap();
  resetBotCoach();
  botSay('start', true);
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
  resetBotCoach();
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
  // its opening book: one of the moves its lines allow here, while the game fits one (from the start position)
  // its own moves so far (White moves first from the start position), then what its book says next
  const legalSan = b.fen === START_FEN && b.bot.opening?.length ? legal.map((m) => sanOf(g, m, legal)) : [];
  const mine = ui.records.filter((_, i) => (i % 2 === 0 ? 'w' : 'b') === b.color).map((r) => r.san);
  const book = legalSan.length ? openingMoves(b.bot, mine, (san) => legalSan.includes(san), b.color) : [];
  const bookMoves = book.length ? legal.filter((_, i) => book.includes(legalSan[i])) : [];
  const bookMove = bookMoves[Math.floor(Math.random() * bookMoves.length)];
  if (bookMove) uci = moveToUci(bookMove);
  else try {
    const lines = await engine.search(b.fen, ui.records.map((r) => moveToUci(r.move)), searchFor(b.elo, b.bot.style));
    if (lines?.length && token === botToken && ui.game === g) {
      reactToYourMove(lines, legal.length);
      uci = chooseMove(b.elo, lines, legal.map(moveToUci), b.bot.style, traitsOf(g, legal));
    }
  } catch (err) {
    console.error(err);
    if (token === botToken) b.failed = true;
  }
  const wait = thinkDelay(legal.length, status?.kind === 'playing' && status.inCheck) - (performance.now() - started);
  if (wait > 0) await new Promise((done) => setTimeout(done, wait));
  if (token !== botToken || ui.bot !== b || ui.game !== g) return; // taken back, or another game
  b.thinking = false;
  const move = uci ? findMove(g, uci) : undefined;
  if (!move) return render();
  commit(move, { remote: true });
  const after = currentStatus();
  if (after?.kind === 'checkmate') botSay('win', true);
  else if (after?.kind === 'stalemate' || after?.kind === 'draw') botSay('draw', true);
  else if (after?.kind === 'playing' && after.inCheck) botSay('check');
  else if (move.captured) botSay('capture');
  // now and then, one of its random messages (when nothing else was said on this move)
  if (after?.kind === 'playing' && --movesToRandom <= 0 && performance.now() - lastSaid >= SAY_GAP) {
    const text = nextRandomLine(b.bot, saidRandom);
    if (text) sayText(text);
    movesToRandom = randomGap();
  }
}

/** A legal move's SAN (tidied, as plainSan), trying it on the board and taking it back. */
function sanOf(g: ChessGame, m: Move, legal: Move[]): string {
  let made = false;
  try {
    g.makeMove(m);
    made = true;
    return plainSan(toSan(m, legal, g.status()));
  } catch {
    return '';
  } finally {
    if (made) safe(() => g.undo(), undefined);
  }
}

/** A bot's picture: its image (an emoji if there is none, or it doesn't load). */
function botFace(bot: Bot, className: string): HTMLElement {
  const emoji = () => {
    const span = document.createElement('span');
    span.className = `${className} is-emoji`;
    span.textContent = bot.avatar;
    span.setAttribute('aria-hidden', 'true');
    return span;
  };
  if (!bot.pic) return emoji();
  const img = document.createElement('img');
  img.className = className;
  img.src = bot.pic;
  img.alt = '';
  img.decoding = 'async';
  img.addEventListener('error', () => img.replaceWith(emoji()), { once: true });
  return img;
}

/** For a bot's style: what each candidate move does (tries it on the board and takes it back). */
function traitsOf(g: ChessGame, legal: Move[]): (uci: string) => MoveTraits | null {
  return (uci) => {
    const m = legal.find((x) => moveToUci(x) === uci);
    if (!m) return null;
    let check = false;
    let made = false;
    try {
      g.makeMove(m);
      made = true;
      const st = g.status();
      check = st.kind === 'checkmate' || (st.kind === 'playing' && st.inCheck);
    } catch {
      // not worth a crash: no check then
    } finally {
      if (made) safe(() => g.undo(), undefined);
    }
    return { check, takes: m.captured ? VALUE[m.captured] : 0, mover: VALUE[m.piece] };
  };
}

// ── What the bot says ───────────────────────────────────────────────────────
// The bot's coach card in the side panel (#bot-coach): its face and a speech
// bubble with one of its lines (bot.lines, set by the Owner on the site). It
// talks at the start, about your move (a blunder, a good move), when it gets
// ahead or behind, when it thinks hard, on its checks and captures, your
// takebacks and the result. At most one line every 6 s, except the start and end;
// the last line stays until the next.

/** the bot's best line's eval after its last search (its point of view, centipawns) */
let botEval: number | null = null;
/** what it last said about the score, so "I'm winning" isn't said every move */
let botMood: 'even' | 'winning' | 'losing' = 'even';
let lastSaid = -Infinity;
const SAY_GAP = 6000;
/** Random messages: which it has said this game, and how many of its moves until the next (4–6). */
const saidRandom = new Set<string>();
const randomGap = () => 4 + Math.floor(Math.random() * 3);
let movesToRandom = randomGap();
const coachEl = document.getElementById('bot-coach');

/** After its search, before its move: what the bot thinks of your last move and the game. */
function reactToYourMove(lines: { uci: string; score: number }[], legalCount: number): void {
  const evalNow = lines[0].score;
  const mate = Math.abs(evalNow) >= 99000;
  const before = botEval;
  botEval = evalNow;
  if (before !== null && !mate && evalNow - before >= 200) return botSay('blunder'); // you gave away 2+ pawns
  if (before !== null && !mate && before - evalNow >= 80) return botSay('good'); // better than it expected
  if (botMood === 'winning' && evalNow < 100) botMood = 'even';
  if (botMood === 'losing' && evalNow > -100) botMood = 'even';
  if (botMood !== 'winning' && evalNow > 300) {
    botMood = 'winning';
    return botSay('winning');
  }
  if (botMood !== 'losing' && evalNow < -300) {
    botMood = 'losing';
    return botSay('losing');
  }
  const close = lines.length > 1 ? lines[0].score - lines[1].score < 30 : legalCount >= 30;
  if (close && ui.records.length >= 16 && Math.random() < 0.25) botSay('thinking');
}

function botSay(moment: BotMoment, always = false): void {
  const b = ui.bot;
  if (!b || !coachEl) return;
  const now = performance.now();
  if (!always && now - lastSaid < SAY_GAP) return;
  const text = botLine(b.bot, moment);
  if (text) sayText(text);
}

/** Shows a line in the bot's coach card. */
function sayText(text: string): void {
  if (!coachEl) return;
  lastSaid = performance.now();
  const say = coachEl.querySelector<HTMLElement>('.bc-say')!;
  say.textContent = text;
  say.scrollTop = 0;
  say.classList.remove('is-idle');
  // the face hops, the bubble pops (restart the animation)
  coachEl.classList.remove('is-talking');
  void coachEl.offsetWidth;
  coachEl.classList.add('is-talking');
}

/** The card for this bot game (or hidden): its face, name and Elo, and its blurb until it speaks. */
function resetBotCoach(): void {
  if (!coachEl) return;
  const b = ui.bot;
  coachEl.hidden = !b;
  coachEl.classList.remove('is-talking');
  if (!b) return;
  coachEl.querySelector('.bc-face')!.replaceChildren(botFace(b.bot, 'bc-pic'));
  coachEl.querySelector('.bc-name')!.textContent = b.bot.name;
  coachEl.querySelector('.bc-elo')!.textContent = String(b.elo);
  const say = coachEl.querySelector<HTMLElement>('.bc-say')!;
  say.textContent = b.bot.about || 'Ready when you are.';
  say.classList.add('is-idle');
}

/** The Owner's bot changes from the site (new bots, edits, hidden ones). Off the site: the built-in bots. */
async function loadSiteBots(): Promise<void> {
  try {
    const r = await fetch('/api/chess?bots=1');
    if (!r.ok) return;
    const d = (await r.json()) as { bots?: unknown };
    if (!Array.isArray(d.bots) || !d.bots.length) return;
    applyBotChanges(d.bots);
    renderBots();
  } catch {
    // keep the built-in bots
  }
}

/** The Bots screen: a button per bot (✓ once beaten), and your side. */
function renderBots(): void {
  const list = document.getElementById('bot-list');
  if (!list) return;
  const owners = BOTS.filter((b) => !isBuiltin(b.id));
  const classic = BOTS.filter((b) => isBuiltin(b.id));
  // No tabs until the Owner has added a bot (or when every built-in is deleted).
  const tabbed = owners.length > 0 && classic.length > 0;
  const tab = !tabbed ? (owners.length ? 'owner' : 'classic') : botTab;
  const tabs = document.querySelector<HTMLElement>('.bot-tabs');
  if (tabs) tabs.hidden = !tabbed;
  for (const el of document.querySelectorAll<HTMLElement>('[data-action="bot-tab"]')) {
    el.classList.toggle('is-on', el.dataset.tab === tab);
    el.setAttribute('aria-selected', String(el.dataset.tab === tab));
  }
  list.replaceChildren(
    ...(tab === 'owner' ? owners : classic).map((bot, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-choice bot-choice' + (beaten.has(bot.id) ? ' is-beaten' : '');
      btn.dataset.action = 'menu-bot';
      btn.dataset.bot = bot.id;
      if (i < 9) btn.dataset.key = String(i + 1);
      const name = document.createElement('span');
      name.className = 'menu-name';
      const left = document.createElement('span');
      left.className = 'bot-who';
      left.append(botFace(bot, 'bot-pic'), `${bot.name}${beaten.has(bot.id) ? ' ✓' : ''}`);
      const right = document.createElement('span');
      right.className = 'bot-elo';
      right.textContent = String(bot.elo);
      if (i < 9) {
        const kbd = document.createElement('kbd');
        kbd.textContent = String(i + 1);
        right.append(' ', kbd);
      }
      name.append(left, right);
      const about = document.createElement('span');
      about.className = 'menu-about';
      about.textContent = `${bot.about ? `${bot.about} · ` : ''}beat it for +${bot.winXp} XP`;
      btn.append(name, about);
      return btn;
    }),
  );
  for (const el of document.querySelectorAll<HTMLElement>('[data-action="bot-side"]')) {
    el.classList.toggle('is-on', el.dataset.side === botSide);
    el.setAttribute('aria-pressed', String(el.dataset.side === botSide));
  }
}

// ── Puzzles ─────────────────────────────────────────────────────────────────
// Play › Puzzles (src/puzzles.ts): positions from the Lichess puzzle database.
// The opponent's move plays itself, then you find the solution, and the
// opponent answers each right move. A wrong move ends it (and is taken back).
// Your puzzle rating moves with each new puzzle; completed ones (solved without
// Show solution) are kept in this browser and, through the website, on your
// account. The bar in the side panel is ui/coach.ts.

const lessonHost = $('#practice');
coach.init(lessonHost);

// ── Ranks ──
// Everyone starts as a Sprout and earns Potato, Hot Potato and up to Cosmic Potato, by meeting every
// goal of the rank: puzzles, online games and XP. The rank is never stored or
// picked: rank() works it out. Keep in step with the website's src/lessons.js.
const RANKS = [
  { emoji: '🌱', label: 'Sprout' },
  { emoji: '🥔', label: 'Potato' },
  { emoji: '🔥', label: 'Hot Potato' },
  { emoji: '🌟', label: 'Super Potato' },
  { emoji: '🧙', label: 'Potato Sage' },
  { emoji: '👑', label: 'Potato Royalty' },
  { emoji: '🛰️', label: 'Potato Satellite' },
  { emoji: '🌌', label: 'Cosmic Potato' },
];
type GoalKey = 'games' | 'wins' | 'puzzles';
type Goal = { key: GoalKey; need: number; text: string } | { xp: number };
const PUZZLES = 'Puzzles solved';
const RANK_GOALS: Goal[][] = [
  [{ key: 'puzzles', need: 10, text: PUZZLES }, { key: 'games', need: 5, text: 'Online games finished' }, { xp: 750 }],
  [{ key: 'puzzles', need: 50, text: PUZZLES }, { key: 'games', need: 25, text: 'Online games finished' }, { key: 'wins', need: 10, text: 'Online wins' }, { xp: 5000 }],
  [{ key: 'puzzles', need: 150, text: PUZZLES }, { key: 'games', need: 50, text: 'Online games finished' }, { key: 'wins', need: 25, text: 'Online wins' }, { xp: 10_000 }],
  [{ key: 'puzzles', need: 300, text: PUZZLES }, { key: 'games', need: 100, text: 'Online games finished' }, { key: 'wins', need: 50, text: 'Online wins' }, { xp: 20_000 }],
  [{ key: 'puzzles', need: 500, text: PUZZLES }, { key: 'games', need: 200, text: 'Online games finished' }, { key: 'wins', need: 100, text: 'Online wins' }, { xp: 35_000 }],
  [{ key: 'puzzles', need: 750, text: PUZZLES }, { key: 'games', need: 350, text: 'Online games finished' }, { key: 'wins', need: 175, text: 'Online wins' }, { xp: 60_000 }],
  [{ key: 'puzzles', need: 1000, text: PUZZLES }, { key: 'games', need: 500, text: 'Online games finished' }, { key: 'wins', need: 250, text: 'Online wins' }, { xp: 100_000 }],
];
/** The lessons chess once had: those finished still pay their XP and count as solved puzzles. */
const RETIRED_LESSONS = ['moves', 'check', 'mate', 'castle', 'enpassant', 'promotion', 'draws', 'opening', 'hanging', 'fork', 'pin', 'skewer', 'qmate', 'rmate', 'clocks'];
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

const lessonsDone = new Set(savedLessons().filter((id) => RETIRED_LESSONS.includes(id)));
const progress = savedProgress();
/** The rank the page shows: a higher rank() is a rank-up to announce. */
let shownRank = 0;
/** Online games (by id) and local games already counted. */
const counted = new Set<string>();
const countedLocal = new WeakSet<object>();
const tipsSeen = new Set(savedTips());

let puzzleTimer: ReturnType<typeof setTimeout> | undefined;
/** Play › Puzzles: replaying completed ones, how many there are, a note (offline, none left). Always at random, any theme. */
localStorage.removeItem('chess:puzzle-theme'); // (a theme picker there once was)
let puzzleReplay = false;
let puzzleTotal = 0;
let puzzleNote = '';
/** Clean solves in a row (a popout from 2 on). */
let puzzleStreak = 0;

const num = (n: number) => n.toLocaleString('en-US');

/** Leave the puzzle (if any) without touching the board. */
function endPuzzle(): void {
  if (!ui.puzzle) return;
  ui.puzzle = null;
  clearTimeout(puzzleTimer);
  renderTaskPop();
  coach.hideBar();
  coach.close();
}

/** A random next puzzle; none left: back to the Puzzles screen. */
async function nextPuzzle(): Promise<void> {
  puzzleNote = '';
  let p: Puzzle | null;
  try {
    puzzleTotal = (await loadIndex()).total;
    p = await pickPuzzle('any', puzzleReplay);
  } catch (err) {
    console.error(err);
    puzzleNote = 'Couldn’t load the puzzles (offline?). Try again.';
    openPuzzles();
    return;
  }
  if (!p) {
    puzzleNote =
      puzzlesDone.size >= puzzleTotal
        ? 'You’ve completed every puzzle! More are coming. Meanwhile, Replay completed plays them again.'
        : 'No puzzles left. Replay completed ones meanwhile.';
    openPuzzles();
    return;
  }
  startPuzzle(p, false, null, puzzlePath.length); // the next step on the path
}

function startPuzzle(p: Puzzle, retry: boolean, daily: PuzzleRun['daily'] = null, node: number | null = null): void {
  closeMenu();
  coach.close();
  newGame(); // leaves any online game, bot game or puzzle
  let game: Game;
  try {
    game = new Game(p.fen);
  } catch (err) {
    console.error(err);
    return;
  }
  ui.game = game;
  const solver = other(game.turn()); // the first move is the opponent's
  ui.puzzle = {
    p,
    step: 0,
    solver,
    state: 'starting',
    wrong: false,
    hint: null,
    hinted: false,
    shown: false,
    practice: retry || !!daily || puzzlesSeen.has(p.id) || puzzlesDone.has(p.id),
    change: null,
    xp: 0,
    daily,
    node,
  };
  ui.flipped = solver === 'b';
  clearSlides();
  renderPuzzleBar();
  render();
  const run = ui.puzzle;
  puzzleTimer = setTimeout(() => puzzleAutoMove(run), 700);
}

/** The opponent's move, or (Show solution) the next move of either side: played by itself. */
function puzzleAutoMove(run: PuzzleRun): void {
  const g = ui.game;
  if (ui.puzzle !== run || !g || run.step >= run.p.moves.length) return;
  const move = findMove(g, run.p.moves[run.step]);
  if (!move) return;
  run.step++;
  if (run.state === 'starting') run.state = 'playing';
  commit(move, { remote: true });
  if (run.shown && run.step < run.p.moves.length) puzzleTimer = setTimeout(() => puzzleAutoMove(run), 800);
  renderPuzzleBar();
}

/** Your move in a puzzle: the solution's (any mate on the last move counts too), or the end of it. */
function puzzleMoved(move: Move, after: GameStatus | null): void {
  const run = ui.puzzle!;
  if (run.state !== 'playing') return;
  run.hint = null;
  const last = run.step === run.p.moves.length - 1;
  if (moveToUci(move) === run.p.moves[run.step] || (last && after?.kind === 'checkmate')) {
    run.step++;
    if (run.step >= run.p.moves.length) {
      puzzleOver(run, true);
      return;
    }
    coach.good(['Good move!', 'Yes!', 'That’s it, keep going…', 'Right!'][Math.floor(Math.random() * 4)]);
    puzzleTimer = setTimeout(() => puzzleAutoMove(run), 450);
    return;
  }
  run.wrong = true;
  puzzleOver(run, false);
  puzzleTimer = setTimeout(() => takeBackWrong(run), 700);
}

function takeBackWrong(run: PuzzleRun): void {
  if (ui.puzzle !== run || !run.wrong || !ui.game) return;
  run.wrong = false;
  ui.game.undo();
  const undone = ui.records.pop();
  if (undone) queueMoveSlides(undone.move, true);
  // The miss is counted (rating, streak); now keep trying from the same position, as after Retry.
  if (run.state === 'failed' && !run.shown) run.state = 'playing';
  renderPuzzleBar();
  render();
}

/** Solved or failed: the rating (once per puzzle), completed, XP. */
function puzzleOver(run: PuzzleRun, solved: boolean): void {
  run.state = solved ? 'solved' : 'failed';
  const id = run.p.id;
  // the streak: clean solves in a row (not a retry or a replay, no hint)
  const clean = solved && !run.practice && !run.hinted && !run.shown;
  // a new step on the path: solved or missed, once (a retry doesn't add one)
  if (run.node !== null && run.node === puzzlePath.length) {
    puzzlePath.push([id, solved && !run.shown ? 1 : 0, run.p.rating]);
    savePath();
  }
  puzzlesSeen.add(id);
  saveSeen();
  if (!run.practice && !(solved && run.hinted) && !run.shown) {
    const before = puzzleStats.rating;
    puzzleStats.rating = ratingAfter(before, run.p.rating, solved ? 1 : 0, puzzleStats.played);
    puzzleStats.played++;
    run.change = puzzleStats.rating - before;
    run.practice = true; // rated once
    savePuzzleStats();
  }
  let fresh = false;
  if (solved && !run.shown && !puzzlesDone.has(id)) {
    fresh = true;
    puzzlesDone.add(id);
    saveDone();
    if (!run.daily) run.xp = run.hinted ? Math.floor(puzzleXp(run.p.rating) / 2) : puzzleXp(run.p.rating);
  }
  if (run.daily && solved && !run.shown) {
    const { day, level } = run.daily;
    const onTheDay = day === today();
    if (setMark(dailyRec, day, level, onTheDay ? SOLVED_ON_THE_DAY : SOLVED_LATER)) {
      const base = run.hinted ? Math.floor(puzzleXp(run.p.rating) / 2) : puzzleXp(run.p.rating);
      run.xp = dailyXp(base, onTheDay);
      if (onTheDay) setTimeout(() => popout(`🔥 Daily streak ${dailyStreak(dailyRec, day)}`, 'streak'), 900);
    }
  }
  if (!run.daily) {
    if (clean) {
      puzzleStreak++;
      if (puzzleStreak >= 2) setTimeout(() => popout(`🔥 ${puzzleStreak} in a row`, 'streak'), 900);
    } else if (!solved && !run.shown) puzzleStreak = 0;
  }
  tellSite({ type: 'puzzles', ids: fresh ? [id] : [], rating: puzzleStats.rating });
  if (run.xp) addXp(run.xp, {});
  if (solved) coach.good(run.shown ? 'That’s the solution.' : 'Solved!');
  else if (!run.shown) coach.bad('Not the move. Try again!');
  renderPuzzleBar();
  renderRankLine();
  render();
}

function showSolution(run: PuzzleRun): void {
  clearTimeout(puzzleTimer);
  if (run.daily) setMark(dailyRec, run.daily.day, run.daily.level, FAILED); // showing it counts as failed, for good
  if (!run.daily) puzzleStreak = 0;
  if (run.state === 'playing' || run.state === 'starting') puzzleOver(run, false); // counts as failed
  run.shown = true;
  takeBackWrong(run);
  run.hint = null;
  renderPuzzleBar();
  puzzleTimer = setTimeout(() => puzzleAutoMove(run), 500);
}

function onPuzzleAction(action: string): void {
  const run = ui.puzzle;
  if (!run) return;
  if (action === 'next') {
    if (run.daily) nextDaily(run.daily);
    else void nextPuzzle();
  } else if (action === 'retry') startPuzzle(run.p, true, run.daily, run.node);
  else if (action === 'solution') showSolution(run);
  else if (action === 'hint' && run.state === 'playing' && run.hint === null) {
    const uci = run.p.moves[run.step];
    run.hint = (Number(uci[1]) - 1) * 8 + FILES.indexOf(uci[0]);
    run.hinted = true;
    renderPuzzleBar();
    render();
  } else if (action === 'exit') {
    const daily = run.daily;
    endPuzzle();
    newGame();
    if (daily) {
      dailyDay = daily.day;
      openDaily(true);
    } else openPuzzles();
  }
}

/** N next, R retry (once it's over), H hint: true if the key did something. */
function puzzleKey(key: string): boolean {
  const run = ui.puzzle;
  if (!run || !document.getElementById('menu')!.hidden) return false;
  const over = run.state === 'solved' || run.state === 'failed';
  if (key === 'n' && over && (!run.daily || nextDailyLevel(run.daily) !== null)) onPuzzleAction('next');
  else if (key === 'r' && over) onPuzzleAction('retry');
  else if (key === 'h' && run.state === 'playing') onPuzzleAction('hint');
  else return false;
  return true;
}

function completedHtml(): string {
  const total = Math.max(puzzleTotal, puzzlesDone.size);
  const pct = total ? Math.min(100, (100 * puzzlesDone.size) / total) : 0;
  return `<span class="pz-done"><span class="pz-bar"><span style="width:${pct.toFixed(1)}%"></span></span>${num(puzzlesDone.size)}${total ? ` / ${num(total)}` : ''} completed</span>`;
}

/** Themes worth naming on a finished puzzle (not its length or phase). */
const shownThemes = (p: Puzzle) =>
  p.themes.filter((t) => !['short', 'long', 'veryLong', 'oneMove', 'middlegame', 'opening', 'mate'].includes(t)).map(themeName);

// ── Phones: the puzzle's task, over the board ───────────────────────────────
// On a phone the puzzle bar is under the board, out of sight. A new puzzle opens a
// card over the board with its task; ✕ turns it into a chip in the bottom-left
// corner, and tapping the chip opens it again.

const PHONE_LAYOUT = window.matchMedia('(max-width: 499px), (max-aspect-ratio: 1/1), (pointer: coarse)');
let taskRun: PuzzleRun | null = null; // the puzzle the card was opened for
let taskOpen = false;
const taskEl = document.createElement('div');
taskEl.className = 'task-pop';
taskEl.hidden = true;
document.body.append(taskEl);

function renderTaskPop(): void {
  const run = ui.puzzle;
  const live = !!run && !run.shown && (run.state === 'starting' || run.state === 'playing') && PHONE_LAYOUT.matches && document.getElementById('menu')?.hidden !== false;
  if (!live || !run) {
    taskEl.hidden = true;
    if (!run) taskRun = null;
    return;
  }
  if (taskRun !== run) {
    taskRun = run; // a new puzzle (or a retry): the card opens
    taskOpen = true;
  }
  const side = COLOR_NAME[run.solver];
  const goal = puzzleGoal(run.p);
  const title = run.daily ? `🗓️ Daily · ${LEVELS[run.daily.level].label}` : run.node !== null ? `🧩 Puzzle ${num(run.node + 1)}` : '🧩 Puzzle';
  taskEl.hidden = false;
  taskEl.classList.toggle('open', taskOpen);
  taskEl.innerHTML = taskOpen
    ? `<div class="task-card" role="dialog" aria-label="The task">` +
      `<button type="button" class="task-x" data-task="close" aria-label="Close">✕</button>` +
      `<p class="task-title">${title} · ${run.p.rating}</p>` +
      `<p class="task-goal">${escapeHtml(goal)}</p>` +
      `<p class="task-side"><i class="task-dot ${run.solver}"></i>${side} to play</p>` +
      (run.state === 'starting' ? `<p class="task-note">Watch their move first, then find yours.</p>` : '') +
      `</div>`
    : `<button type="button" class="task-chip" data-task="open" aria-label="Show the task">🧩 ${escapeHtml(goal)} · <i class="task-dot ${run.solver}"></i>${side}</button>`;
}

taskEl.addEventListener('click', (e) => {
  const button = (e.target as HTMLElement).closest<HTMLElement>('[data-task]');
  if (!button) return;
  taskOpen = button.dataset.task === 'open';
  renderTaskPop();
});
PHONE_LAYOUT.addEventListener('change', renderTaskPop);

function renderPuzzleBar(): void {
  const run = ui.puzzle;
  renderTaskPop();
  if (!run) return;
  const over = run.state === 'solved' || run.state === 'failed';
  const side = COLOR_NAME[run.solver];
  const goal = run.shown
    ? 'The solution'
    : run.state === 'solved'
      ? '✓ Solved!'
      : run.state === 'failed'
        ? '✗ Not the move'
        : run.state === 'starting'
          ? `Watch their move… then: ${puzzleGoal(run.p)}`
          : `${puzzleGoal(run.p)} · ${side} to play`;
  const lines: string[] = [];
  if (over) {
    const parts: string[] = [];
    if (run.change !== null) parts.push(`Rating ${run.change >= 0 ? '+' : '−'}${Math.abs(run.change)}`);
    if (run.xp) parts.push(`+${run.xp} XP`);
    if (run.change === null && !run.xp && !run.shown && !run.daily) parts.push('Practice: not rated');
    lines.push(parts.join(' · '));
    const themes = shownThemes(run.p);
    lines.push(
      `Puzzle ${run.p.rating}${themes.length ? ` · ${escapeHtml(themes.join(', '))}` : ''} · <a href="https://lichess.org/training/${run.p.id}" target="_blank" rel="noopener">Lichess</a>`,
    );
  } else if (run.hint !== null) {
    lines.push('Hint: the marked piece moves.');
  }
  if (run.daily) {
    const later = run.daily.day !== today();
    if (over && later && run.xp) lines.push('An earlier day: half the XP, no streak.');
  } else lines.push(completedHtml());
  const nextLabel = run.daily ? (nextDailyLevel(run.daily) === null ? '' : 'Next daily <kbd>N</kbd>') : 'Next <kbd>N</kbd>';
  const exitTitle = run.daily ? 'Back to Daily' : 'Back to Puzzles';
  const actions = over
    ? [
        ...(nextLabel ? [{ id: 'next', label: nextLabel, main: true }] : []),
        { id: 'retry', label: '↺ Retry <kbd>R</kbd>' },
        ...(run.state === 'failed' && !run.shown ? [{ id: 'solution', label: 'Show solution' }] : []),
        { id: 'exit', label: '✕', title: exitTitle },
      ]
    : [
        { id: 'hint', label: '💡 Hint <kbd>H</kbd>' },
        { id: 'solution', label: 'Show solution' },
        { id: 'exit', label: '✕', title: exitTitle },
      ];
  const title = run.daily ? `🗓️ Daily · ${LEVELS[run.daily.level].label}` : run.node !== null ? `🧩 Puzzle ${num(run.node + 1)}` : '🧩 Puzzle';
  const sideHtml = run.daily ? `🔥 <b>${dailyStreak(dailyRec, today())}</b>` : `Rating <b>${puzzleStats.rating}</b>`;
  coach.bar({ title, side: sideHtml, goal, lines: lines.filter(Boolean), actions }, onPuzzleAction);
}

/** The Puzzles screen: your rating, completed count, the path, start. */
function renderPuzzleMenu(): void {
  const info = document.getElementById('puzzle-info');
  if (info) info.innerHTML = `<span>Your rating <b>${puzzleStats.rating}</b></span>${completedHtml()}`;
  const solve = document.getElementById('pz-solve-text');
  if (solve) solve.textContent = `Solve puzzle ${num(puzzlePath.length + 1)}`;
  renderPath();
  const replay = document.querySelector<HTMLElement>('[data-action="puzzle-replay"]');
  if (replay) {
    replay.hidden = puzzlesDone.size === 0;
    replay.classList.toggle('is-on', puzzleReplay);
    replay.setAttribute('aria-pressed', String(puzzleReplay));
  }
  const note = document.getElementById('puzzle-note');
  if (note) {
    note.textContent = puzzleNote;
    note.hidden = !puzzleNote;
  }
}

/**
 * The path: the puzzles you've had, one by one, winding upwards (puzzle 1 at the
 * bottom), and the next one glowing. A past one plays again (practice).
 */
function renderPath(): void {
  const host = document.getElementById('pz-path');
  if (!host) return;
  const cur = puzzlePath.length;
  const COUNT = 9;
  const GAP = 54;
  const H = 40 + GAP * (COUNT - 1) + 56;
  const first = Math.max(0, cur - 4);
  const pts: [number, number][] = [];
  const nodes: string[] = [];
  for (let k = 0; k < COUNT; k++) {
    const i = first + k;
    const x = 50 + 28 * Math.sin(i * 1.05);
    const y = H - 44 - k * GAP;
    pts.push([x, y]);
    const step = puzzlePath[i];
    const kind = i === cur ? 'current' : step ? (step[1] ? 'solved' : 'missed') : 'later';
    const what = i === cur ? 'next' : step ? `${step[1] ? 'solved' : 'missed'} · ${step[2]} · play it again` : 'to come';
    const label = `Puzzle ${num(i + 1)}: ${what}`;
    const attrs =
      i === cur ? 'data-action="puzzle-start"' : step ? `data-action="pz-node" data-index="${i}"` : 'disabled tabindex="-1"';
    nodes.push(
      `<button type="button" class="pz-node ${kind}" style="left:${x.toFixed(2)}%;top:${y}px" ${attrs} title="${label}" aria-label="${label}">` +
        `<span>${num(i + 1)}</span>${step ? `<b>${step[1] ? '✓' : '✗'}</b>` : ''}` +
        (i === cur ? `<i class="pz-token" style="--piece:url(&quot;${outlineUrl('p')}&quot;)"></i>` : '') +
        `</button>`,
    );
  }
  // a smooth line through the stops (Catmull-Rom as Béziers), in a 100 × H box
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let k = 0; k < pts.length - 1; k++) {
    const [p0, p1, p2, p3] = [pts[Math.max(0, k - 1)], pts[k], pts[k + 1], pts[Math.min(pts.length - 1, k + 2)]];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(2)} ${c1[1].toFixed(1)} ${c2[0].toFixed(2)} ${c2[1].toFixed(1)} ${p2[0].toFixed(2)} ${p2[1]}`;
  }
  const doneTo = Math.min(COUNT - 1, cur - first); // the stretch already walked
  host.style.height = `${H}px`;
  host.innerHTML =
    `<svg class="pz-line" viewBox="0 0 100 ${H}" preserveAspectRatio="none" aria-hidden="true">` +
    `<path d="${d}" class="pz-road" /><path d="${d}" class="pz-walked" pathLength="${COUNT - 1}" style="stroke-dasharray:${doneTo} ${COUNT}" /></svg>` +
    nodes.join('');
}

function openPuzzles(): void {
  coach.close();
  renderPuzzleMenu();
  openMenu('puzzles');
  void loadIndex()
    .then((index) => {
      puzzleTotal = index.total;
      renderPuzzleMenu();
    })
    .catch(() => undefined);
}


// ── The top bar, the way back to a game, leaving one ─────────────────────────
// The menus open over a game without stopping it (online clocks run, a bot
// replies, a puzzle's opponent moves). While they're open, a card in the
// bottom right shows the game and leads back to it (G). Starting something
// else asks first; an online game in progress has to be finished or resigned.

const backCard = $('#back-card');
const leaveAsk = $('#leave-ask');

/** What's going on that the menus would take you away from (null: nothing worth keeping). */
function liveGame(): string | null {
  const run = ui.puzzle;
  if (run) return run.state === 'playing' || run.state === 'starting' ? (run.daily ? 'Daily puzzle' : 'Puzzle') : null;
  if (ui.online) return ui.online.result ? null : 'Online game';
  if (!ui.game || ui.records.length === 0 || gameOver()) return null;
  return ui.bot ? `vs ${ui.bot.bot.name}` : 'Pass and play';
}

function renderBackCard(): void {
  const label = menuOpen() ? liveGame() : null;
  backCard.hidden = !label;
  if (!label || !ui.game) return;
  const g = ui.game;
  const board = displayBoard(readBoard(g));
  const cells: string[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = cellToSquare(row, col);
      const piece = board[sq];
      cells.push(
        `<span class="bc-sq ${(row + col) % 2 ? 'dark' : 'light'}"${piece ? ` style="background-image:url(&quot;${pieceUrl(piece)}&quot;)"` : ''}></span>`,
      );
    }
  }
  $('#bc-board').innerHTML = cells.join('');
  $('#bc-title').textContent = label;
  renderBackStatus();
}

/** The status line (and online clocks): also ticked with the clocks. */
function renderBackStatus(): void {
  if (backCard.hidden) return;
  let text = $('#status .status-text').textContent ?? '';
  if (ui.online) {
    const clock = (id: string) => document.querySelector(`#${id} .clock:not([hidden])`)?.textContent ?? '';
    const clocks = [clock('player-bottom'), clock('player-top')].filter(Boolean);
    if (clocks.length) text += ` · ${clocks.join(' – ')}`;
  }
  $('#bc-status').textContent = text;
  const turn = ui.game ? safe(() => ui.game!.turn(), 'w' as Color) : 'w';
  backCard.classList.toggle('your-move', !!ui.online && !ui.online.result && ui.myColor === turn);
}

let leaveGo: (() => void) | null = null;

/** Start something else: straight away if nothing is going on, else ask (an online game in progress: not at all). */
function guardLeave(go: () => void): void {
  const live = liveGame();
  if (!live || ui.puzzle) return go(); // a puzzle can be left any time
  const online = !!ui.online && ui.records.length > 0;
  $('#leave-title').textContent = online ? 'You’re in an online game' : 'Leave this game?';
  $('#leave-text').textContent = online
    ? 'Finish it, offer a draw or resign first (Board tab).'
    : `Your game (${live}) ends if you start something else.`;
  leaveAsk.querySelector<HTMLElement>('[data-action="leave-yes"]')!.hidden = online;
  leaveGo = online ? null : go;
  leaveAsk.hidden = false;
  leaveAsk.querySelector<HTMLElement>(online ? '[data-action="leave-no"]' : '[data-action="leave-yes"]')!.focus();
}

function answerLeave(yes: boolean): void {
  leaveAsk.hidden = true;
  const go = leaveGo;
  leaveGo = null;
  if (yes && go) go();
}

/** A tab of the top bar. */
function openTabFor(tab: string): void {
  coach.close();
  switch (tab) {
    case 'board':
      closeMenu();
      return;
    case 'puzzles':
      renderPuzzleMenu();
      openTab('puzzles');
      void loadIndex()
        .then((index) => {
          puzzleTotal = index.total;
          renderPuzzleMenu();
        })
        .catch(() => undefined);
      return;
    case 'daily':
      openDaily(true);
      return;
    case 'review':
    case 'boards':
    case 'play':
    case 'skins':
    case 'settings':
      openTab(tab);
      return;
    default:
      openTab('home');
  }
}

let stopMenuFall: () => void = () => {};

// The coach's cards (welcome, rank) sit on the menus' backdrop, dust in the light, not on the board.
new MutationObserver(() => {
  for (const p of document.querySelectorAll<HTMLElement>('.coach-panel:not(.has-fall)')) {
    p.classList.add('has-fall');
    const canvas = document.createElement('canvas');
    canvas.className = 'coach-fall';
    canvas.setAttribute('aria-hidden', 'true');
    p.prepend(canvas);
    const stop = startFall(canvas);
    const gone = new MutationObserver(() => {
      if (!p.isConnected) {
        stop();
        gone.disconnect();
      }
    });
    gone.observe(document.body, { childList: true });
  }
}).observe(document.body, { childList: true });

// The menus open and close: the backdrop, the buttons, the screens that fill themselves in.
onScreenOpen((to, from) => {
  renderTaskPop();
  closeReview();
  const el = document.querySelector<HTMLElement>(`#menu [data-screen="${to}"]`);
  if (to === 'skins') renderSkins();
  if (to === 'daily') void renderDaily();
  if (to === 'review') {
    renderGameList();
    renderTotals();
    askTotals();
  }
  if (to === 'boards') renderBoards();
  if (el) {
    dressButtons(el);
    enterScreen(el);
  }
  if (from === null) {
    stopMenuFall();
    stopMenuFall = startFall($<HTMLCanvasElement>('#menu-fall'));
  }
  renderBackCard();
});
onMenuClose(() => {
  renderTaskPop();
  stopMenuFall();
  stopMenuFall = () => {};
  renderBackCard();
});
setInterval(renderBackStatus, 500);

// ── Review: your finished games (history.ts) ────────────────────────────────

const KIND_NAME = { local: 'Pass and play', bot: 'Bot', online: 'Online', pasted: 'Pasted' } as const;

function renderGameList(): void {
  const host = document.getElementById('game-list');
  if (!host) return;
  const games = savedGames();
  if (!games.length) {
    host.innerHTML = '<p class="gl-empty">No finished games yet. Play one to the end (local, bot or online) and it shows up here, or paste one above.</p>';
    return;
  }
  host.innerHTML = games
    .map((g, i) => {
      const when = new Date(g.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      const n = Math.ceil(g.moves.length / 2);
      return (
        `<button type="button" class="gl-row" data-action="review-game" data-i="${i}">` +
        `<span class="gl-who">${escapeHtml(g.names.w)} <i>vs</i> ${escapeHtml(g.names.b)}</span>` +
        `<span class="gl-res">${escapeHtml(g.result)}</span>` +
        `<span class="gl-meta">${KIND_NAME[g.kind] ?? ''} · ${n} move${n === 1 ? '' : 's'} · ${escapeHtml(when)}</span>` +
        `</button>`
      );
    })
    .join('');
}

function reviewSaved(i: number): void {
  const g = savedGames()[i];
  const moves = g && movesOf(g);
  if (!g || !moves) return;
  openReview({ fen: g.fen, moves, names: g.names, flipped: g.flipped, result: g.result, score: g.score, you: sideOf(g), id: g.id });
}

// The paste box above the list: any game as text (pgn.ts), seen from the side you played
const PASTE_SIDE = 'chess:paste-side';
const pasteText = $<HTMLTextAreaElement>('#paste-text');
let pasteSide: Color = 'w';
try {
  if (localStorage.getItem(PASTE_SIDE) === 'b') pasteSide = 'b';
} catch {
  /* White */
}

function setPasteSide(side: Color): void {
  pasteSide = side;
  for (const b of document.querySelectorAll<HTMLElement>('[data-action="paste-side"]')) b.setAttribute('aria-pressed', String(b.dataset.side === side));
  try {
    localStorage.setItem(PASTE_SIDE, side);
  } catch {
    /* not remembered */
  }
}
setPasteSide(pasteSide);

function pasteNote(text: string, bad = false): void {
  const el = $('#paste-note');
  el.textContent = text;
  el.classList.toggle('bad', bad);
  pasteText.setAttribute('aria-invalid', String(bad));
}

function reviewPasted(): void {
  const g = parseGame(pasteText.value);
  if (!g.ok) {
    pasteNote(g.error, true);
    pasteText.focus();
    return;
  }
  const moves = g.moves.map(moveToUci);
  const flipped = pasteSide === 'b';
  saveGame({ id: `${g.fen}|${moves.join(' ')}`, at: Date.now(), kind: 'pasted', fen: g.fen, moves, names: g.names, result: g.result, score: g.score, flipped });
  renderGameList();
  pasteText.value = '';
  pasteText.blur(); // the review takes the keys
  pasteNote(g.more ? 'There was more than one game in that text: this is the first.' : '');
  openReview({ fen: g.fen, moves: g.moves, names: g.names, flipped, result: g.result, score: g.score });
}
pasteText.addEventListener('input', () => pasteNote(''));
pasteText.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  e.stopPropagation();
  reviewPasted();
});

// ── Daily puzzles (daily.ts) ────────────────────────────────────────────────

let dailyRec = readRecord();
let dailyDay = today();
let dailyMonth = dailyDay.slice(0, 7);
let dailyCal = false;
const dailyCache = new Map<string, Puzzle[]>();
let dailyNote = '';

function openDaily(asTab: boolean): void {
  dailyRec = readRecord();
  if (dailyDay > today()) dailyDay = today();
  if (asTab) openTab('daily');
  else openMenu('daily');
}

const MONTH = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};

async function renderDaily(): Promise<void> {
  const host = document.getElementById('daily-list');
  if (!host) return;
  const day = dailyDay;
  const t = today();
  const marks = marksOf(dailyRec, day);
  const run = dailyStreak(dailyRec, t);
  const puzzles = dailyCache.get(day);
  const top =
    `<div class="dl-top">` +
    `<button type="button" class="dl-nav" data-action="daily-day" data-by="-1" ${day <= DAILY_FIRST ? 'disabled' : ''} aria-label="The day before">‹</button>` +
    `<button type="button" class="dl-date" data-action="daily-cal" aria-expanded="${dailyCal}">${day === t ? 'Today · ' : ''}${escapeHtml(dayLabel(day))} ▾</button>` +
    `<button type="button" class="dl-nav" data-action="daily-day" data-by="1" ${day >= t ? 'disabled' : ''} aria-label="The day after">›</button>` +
    `<span class="dl-streak${run ? ' on' : ''}">🔥 ${run} day${run === 1 ? '' : 's'} in a row</span>` +
    `</div>`;
  let cal = '';
  if (dailyCal) {
    const record = dailyRec;
    const cells = monthGrid(dailyMonth)
      .flat()
      .map((d) => {
        if (!d) return '<span></span>';
        const m = marksOf(record, d);
        const cls = [
          'dl-day',
          d === t ? 'today' : '',
          d === day ? 'picked' : '',
          m.includes(SOLVED_ON_THE_DAY) ? 'solved' : m.some((x) => x === SOLVED_LATER) ? 'later' : m.includes(FAILED) ? 'failed' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const off = d < DAILY_FIRST || d > t;
        return `<button type="button" class="${cls}" data-action="daily-pick" data-day="${d}" ${off ? 'disabled' : ''}>${Number(d.slice(8))}</button>`;
      })
      .join('');
    cal =
      `<div class="dl-cal">` +
      `<div class="dl-cal-head"><button type="button" class="dl-nav" data-action="daily-month" data-by="-1" ${dailyMonth <= DAILY_FIRST.slice(0, 7) ? 'disabled' : ''} aria-label="Month before">‹</button>` +
      `<span>${escapeHtml(MONTH(dailyMonth))}</span>` +
      `<button type="button" class="dl-nav" data-action="daily-month" data-by="1" ${dailyMonth >= t.slice(0, 7) ? 'disabled' : ''} aria-label="Month after">›</button></div>` +
      `<div class="dl-cal-grid">${['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((w) => `<b>${w}</b>`).join('')}${cells}</div>` +
      `</div>`;
  }
  const buttons = LEVELS.map((level, i) => {
    const m = marks[i];
    const p = puzzles?.[i];
    const state = m === SOLVED_ON_THE_DAY || m === SOLVED_LATER ? '✓ Solved' : m === FAILED ? '✗ Failed (solution shown)' : '';
    const about = p ? `${escapeHtml(puzzleGoal(p))} · ${p.rating}${state ? `<br><b>${state}</b>` : ''}` : 'Loading…';
    const icon = m === FAILED ? 'cross' : m ? 'check' : '';
    return (
      `<button type="button" class="pc-btn dl-btn${m ? ` marked-${m}` : ''}${i === 1 ? ' big' : ''}" data-action="daily-start" data-level="${i}" data-key="${i + 1}" data-piece="${level.piece}"${icon ? ` data-icon="${icon}"` : ''}${p ? '' : ' disabled'}>` +
      `<span class="name">${level.label} <kbd>${i + 1}</kbd></span><span class="about">${about}</span></button>`
    );
  }).join('');
  const later = day !== t ? '<p class="dl-note">An earlier day: half the XP, and it doesn’t count for the streak.</p>' : '';
  const note = dailyNote ? `<p class="dl-note" role="status">${escapeHtml(dailyNote)}</p>` : '';
  host.innerHTML = top + cal + `<div class="pc-row dl-row">${buttons}</div>` + later + note;
  dressButtons(host);
  if (!puzzles) {
    try {
      const got = await dailyPuzzles(day, loadBand);
      dailyCache.set(day, got);
      dailyNote = '';
    } catch (err) {
      console.error(err);
      dailyNote = 'Couldn’t load the puzzles (offline?).';
      return;
    }
    if (dailyDay === day && menuOpen() && menuScreen() === 'daily') void renderDaily();
  }
}

function startDaily(level: number): void {
  const p = dailyCache.get(dailyDay)?.[level];
  if (!p) return;
  startPuzzle(p, false, { day: dailyDay, level });
}

/** The day's next level not done yet (after this one), or null. */
function nextDailyLevel(d: { day: string; level: number }): number | null {
  const marks = marksOf(dailyRec, d.day);
  for (let k = 1; k < LEVELS.length; k++) {
    const i = (d.level + k) % LEVELS.length;
    if (!marks[i]) return i;
  }
  return null;
}

function nextDaily(d: { day: string; level: number }): void {
  const next = nextDailyLevel(d);
  dailyDay = d.day;
  const p = next === null ? null : dailyCache.get(d.day)?.[next];
  if (p && next !== null) startPuzzle(p, false, { day: d.day, level: next });
  else {
    endPuzzle();
    newGame();
    openDaily(true);
  }
}

// ── Skins: board colours and piece sets ─────────────────────────────────────

/** A small position to show the skin on (the Italian game), with an arrow. */
const PREVIEW_FEN = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';

function renderSkins(): void {
  const boards = document.getElementById('skin-boards');
  if (boards) {
    boards.innerHTML = BOARD_COLOURS.map((b, i) => {
      const [l, d] = BOARD_SWATCHES[b];
      return `<button type="button" class="skin-board" data-action="board" data-board="${b}" data-key="${i + 1}" style="--l:${l};--d:${d}"><span class="swatch"></span>${b[0].toUpperCase() + b.slice(1)} <kbd>${i + 1}</kbd></button>`;
    }).join('');
    renderMenu({ muted: isMuted(), flipped: ui.flipped });
  }
  const sets = document.getElementById('skin-pieces');
  if (sets) {
    const sample: Piece[] = [
      { type: 'k', color: 'w' },
      { type: 'q', color: 'b' },
      { type: 'n', color: 'w' },
      { type: 'b', color: 'b' },
      { type: 'r', color: 'w' },
      { type: 'p', color: 'b' },
    ];
    sets.innerHTML = PIECE_SETS.map(
      (s) =>
        `<button type="button" class="skin-set${s.id === pieceSet() ? ' is-on' : ''}" data-action="piece-set" data-set="${s.id}" aria-pressed="${s.id === pieceSet()}">` +
        `<span class="skin-set-row">${sample.map((p) => `<img src="${pieceUrl(p, s.id)}" alt="" />`).join('')}</span>${s.label}</button>`,
    ).join('');
  }
  const preview = document.getElementById('skin-preview');
  if (preview) {
    const g = new Game(PREVIEW_FEN);
    const cells: string[] = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const sq = (7 - row) * 8 + col;
        const piece = g.pieceAt(sq);
        cells.push(`<span class="bc-sq ${(row + col) % 2 ? 'dark' : 'light'}"${piece ? ` style="background-image:url(&quot;${pieceUrl(piece)}&quot;)"` : ''}></span>`);
      }
    }
    const arrow = marksSvg(
      { arrows: [{ from: 21, to: 38, color: 'orange' }], squares: new Map() },
      (sq) => ({ row: 7 - Math.floor(sq / 8), col: sq % 8 }),
    );
    preview.innerHTML = `<div class="sp-board">${cells.join('')}</div><svg class="marks" viewBox="0 0 8 8" aria-hidden="true">${arrow}</svg>`;
  }
}

// ── XP and the rank ──
const totalXp = () => progress.xp + LESSON_XP * lessonsDone.size;
const have = (key: GoalKey) => (key === 'puzzles' ? puzzlesDone.size + lessonsDone.size : progress[key]);

function goalMet(g: Goal): boolean {
  if ('xp' in g) return totalXp() >= g.xp;
  return have(g.key) >= g.need;
}

/** 0 Sprout, 1 Potato, 2 Hot Potato … 7 Cosmic Potato. */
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
      if ('xp' in g) return { text: 'XP', have: totalXp(), need: g.xp, done: totalXp() >= g.xp };
      return { text: g.text, have: have(g.key), need: g.need, done: have(g.key) >= g.need };
    }),
  };
}

function renderRankLine(): void {
  shownRank = Math.max(shownRank, rank());
  const d = rankData();
  for (const id of ['rank-line', 'menu-rank']) {
    const host = document.getElementById(id);
    if (host) coach.rankLine(host, { rank: d.rank, xp: d.xp, next: d.next?.xp ?? null }, () => openRank());
  }
}

function openRank(): void {
  if (ui.online && !ui.online.result) return; // not in the middle of an online game
  coach.rank(rankData(), (action) => {
    coach.close();
    if (action === 'puzzles') openPuzzles();
  });
}

/** XP earned: kept, told to the site, shown, and a rank-up announced. */
function addXp(amount: number, counts: Record<string, number>): void {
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
        if (action === 'rank') openRank();
      });
    }, 1200);
  }
  renderRankLine();
}

/** A game ended: count it once (online: finished and won games; local: 10+ moves). */
function countGameEnd(): void {
  if (ui.puzzle) return;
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
  addXp(amount, counts);
}

function showWelcome(): void {
  markWelcomed();
  closeMenu();
  coach.welcome({ game: 'Chess', ranks: RANKS }, (action) => {
    coach.close();
    if (action === 'start') void nextPuzzle();
    else openMenu(); // "Just play": pick what to play
  });
}

/**
 * At start-up: send progress made while signed out, bring in the account's
 * (XP, online games, completed puzzles and the puzzle rating), then the first
 * time someone plays, welcome them (they start as a Sprout).
 */
async function startUp(): Promise<void> {
  if (practiceDoneHere()) tellSite({ type: 'practice-done' });
  const account = await askSite();
  if (account) {
    for (const id of account.lessons) if (RETIRED_LESSONS.includes(id)) lessonsDone.add(id);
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
    // completed puzzles: the account's here, and the ones done here (signed out) to the account
    const theirs = new Set(account.puzzlesDone);
    const mine = [...puzzlesDone].filter((id) => !theirs.has(id));
    for (const id of theirs) puzzlesDone.add(id);
    saveDone();
    if (account.puzzleRating && puzzleStats.played === 0) {
      puzzleStats.rating = account.puzzleRating;
      savePuzzleStats();
    }
    if (mine.length || (puzzleStats.played > 0 && account.puzzleRating !== puzzleStats.rating)) {
      tellSite({ type: 'puzzles', ids: mine, rating: puzzleStats.rating });
    }
  }
  renderRankLine();
  const welcomed = welcomedHere() || lessonsDone.size > 0 || progress.xp > 0 || puzzlesDone.size > 0;
  if (wantPuzzles) {
    wantPuzzles = false;
    openPuzzles();
  } else if (!welcomed && !ui.online && ui.records.length === 0 && !coach.isOpen()) {
    showWelcome();
  }
}

/** "Open the puzzles" from the game page (now, or once the start-up check is done). */
let wantPuzzles = onOpenPuzzles(() => {
  if (!ui.online) openPuzzles();
});

// ── Tips during a real game (Sprout and Potato players, each tip once) ──
function tip(id: string, text: string): void {
  if (tipsSeen.has(id) || rank() === 2 || ui.puzzle) return;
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
  endPuzzle();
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
      boardsStale(); // and the Leaderboards load afresh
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
  if (e.button === 2) {
    onRightDown(e);
    return;
  }
  if (e.button !== 0 || ui.promotion) return;
  if (clearMarks()) render(); // a left click wipes the arrows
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

// Right button: cancels premoves if there are any; otherwise click a square to
// highlight it, or drag to draw an arrow (marks.ts).
function onRightDown(e: PointerEvent): void {
  if (press || ui.promotion) return;
  if (ui.premoves || ui.selectedIsPremove) {
    clearPremoves();
    render();
    return;
  }
  const sq = squareFromPoint(e.clientX, e.clientY);
  if (sq === null) return;
  drawing = { from: sq, to: sq, color: markColor(e) };
  boardEl.setPointerCapture(e.pointerId);
  e.preventDefault();
}
boardEl.addEventListener('contextmenu', (e) => e.preventDefault());
boardEl.addEventListener('pointermove', (e) => {
  if (!drawing) return;
  const to = squareFromPoint(e.clientX, e.clientY) ?? drawing.from;
  if (to === drawing.to) return;
  drawing.to = to;
  renderMarks();
});
function endDrawing(e: PointerEvent, cancelled: boolean): void {
  if (!drawing) return;
  const d = drawing;
  drawing = null;
  if (!cancelled) toggleMark(marks, d.from, squareFromPoint(e.clientX, e.clientY) ?? d.to, d.color);
  render();
}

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
boardEl.addEventListener('pointerup', (e) => (e.button === 2 ? endDrawing(e, false) : endPress(e, false)));
boardEl.addEventListener('pointercancel', (e) => {
  endDrawing(e, true);
  endPress(e, true);
});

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
  if ((e.target as HTMLElement).closest('#lb-list') && boardsAction(e.target as HTMLElement)) return;
  const actionEl = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
  const action = actionEl?.dataset.action;
  if (actionEl?.classList.contains('pc-btn')) launchFrom(actionEl);
  switch (action) {
    // ── The top bar and the menus around a game ──
    case 'tab':
      openTabFor(actionEl!.dataset.tab ?? 'home');
      break;
    case 'back-to-game':
      closeMenu();
      break;
    case 'leave-yes':
      answerLeave(true);
      break;
    case 'leave-no':
      answerLeave(false);
      break;
    case 'fx':
      cycleFx();
      render();
      break;
    case 'piece-set':
      if (setPieceSet(actionEl!.dataset.set ?? '')) {
        renderSkins();
        render();
      }
      break;
    case 'daily-start':
      guardLeave(() => startDaily(Number(actionEl!.dataset.level)));
      break;
    case 'daily-day': {
      const to = shiftDay(dailyDay, Number(actionEl!.dataset.by));
      if (to >= DAILY_FIRST && to <= today()) dailyDay = to;
      dailyMonth = dailyDay.slice(0, 7);
      void renderDaily();
      break;
    }
    case 'daily-cal':
      dailyCal = !dailyCal;
      dailyMonth = dailyDay.slice(0, 7);
      void renderDaily();
      break;
    case 'daily-month': {
      const [y, m] = dailyMonth.split('-').map(Number);
      const d = new Date(y, m - 1 + Number(actionEl!.dataset.by), 1);
      const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (month >= DAILY_FIRST.slice(0, 7) && month <= today().slice(0, 7)) dailyMonth = month;
      void renderDaily();
      break;
    }
    case 'daily-pick':
      dailyDay = actionEl!.dataset.day ?? dailyDay;
      dailyCal = false;
      void renderDaily();
      break;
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
      guardLeave(() => {
        closeMenu();
        newGame();
      });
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
    case 'bot-tab':
      botTab = actionEl!.dataset.tab === 'owner' ? 'owner' : 'classic';
      localStorage.setItem('chess:bot-tab', botTab);
      renderBots();
      break;
    case 'menu-bot': {
      const bot = BOT_BY_ID[actionEl!.dataset.bot ?? ''];
      if (!bot) break;
      guardLeave(() => {
        closeMenu();
        startBot(bot, botSide);
      });
      break;
    }
    case 'menu-online':
      wantRated = actionEl!.dataset.rated === '1';
      document.getElementById('online-title')!.textContent = wantRated ? 'Rated game' : 'Casual game';
      document.getElementById('online-crumbs')!.textContent = `Online › ${wantRated ? 'Rated' : 'Casual'}`;
      document.getElementById('online-color-label')!.hidden = wantRated;
      // the account line ("Sign in to play rated games", "Playing as …") is about rated play only
      document.querySelector('[data-screen="online-setup"]')!.classList.toggle('is-casual', !wantRated);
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
      renderSkins();
      render();
      break;
    case 'pref':
      togglePref(actionEl!.dataset.pref ?? '');
      setSlidesEnabled(prefs.anim);
      render();
      break;
    case 'puzzles':
      openPuzzles();
      break;
    case 'puzzle-start':
      guardLeave(() => void nextPuzzle());
      break;
    case 'pz-node': {
      // a puzzle from the path, played again (practice: no rating, no new step)
      const i = Number(actionEl!.dataset.index);
      const step = puzzlePath[i];
      if (!step) break;
      guardLeave(() =>
        void puzzleById(step[0], step[2])
          .then((p) => p && startPuzzle(p, true, null, i))
          .catch(() => undefined),
      );
      break;
    }
    case 'puzzle-replay':
      puzzleReplay = !puzzleReplay;
      puzzleNote = '';
      renderPuzzleMenu();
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
    case 'review':
      openGameReview();
      break;
    case 'review-game':
      reviewSaved(Number(actionEl!.dataset.i));
      break;
    case 'paste-side':
      setPasteSide(actionEl!.dataset.side === 'b' ? 'b' : 'w');
      break;
    case 'paste-review':
      reviewPasted();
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
      guardLeave(() => void createOnline());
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
  if (!leaveAsk.hidden) {
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      answerLeave(e.key === 'Enter');
    }
    return;
  }
  if (menuOpen() && keyOf(e) === 'g' && !backCard.hidden && !(e.target as HTMLElement).closest('input, select, textarea')) {
    e.preventDefault();
    closeMenu();
    return;
  }
  if (reviewKey(e)) return;
  if (menuKey(e)) return;
  if ((e.target as HTMLElement).closest('input, select, textarea')) return;
  if (keyOf(e) === 'v' && !e.ctrlKey && !e.metaKey && !resultEl.hidden && !reviewBtn.hidden) {
    e.preventDefault();
    openGameReview();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && keyOf(e) === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const action = actionFor(keyOf(e));
  if (ui.puzzle && !e.repeat && puzzleKey(keyOf(e))) {
    e.preventDefault();
    return;
  }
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
    else if (ui.selected !== null) {
      ui.selected = null;
      ui.selectedIsPremove = false;
    } else if (!coach.isOpen()) {
      openMenu(); // nothing to close: the menus
      return;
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
// the start menu, unless the link says what to open (a game, a position, the puzzles)
if (!linkedGame && !new URLSearchParams(location.search).get('fen') && !wantPuzzles) openMenu();
void (async () => {
  const acct = await refreshAccount(); // also shows the Rated switch if the site has accounts
  if (linkedGame) {
    startOnline({ type: 'join', gameId: linkedGame, token: loadToken(linkedGame), ticket: ticketOf(acct), mobile: MOBILE }, linkedGame);
  }
})();
startGrades();
if (!linkedGame && !new URLSearchParams(location.search).get('fen')) void startUp();
void loadSiteBots();
