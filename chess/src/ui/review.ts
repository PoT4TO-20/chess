// Game review (the result card's "Review" button): the engine looks at every
// position of the finished game, each move gets a grade (src/review.ts) and
// Potato Larper, a potato who LARPs as a knight, comments on it. A full-window
// screen of its own: a board to step through (← →), an eval bar, an eval graph,
// accuracy for each side and the move list with its grades. The game itself
// isn't touched. Stockfish (src/bot/engine.ts) does the analysis, in its worker.

import { Game } from '../game';
import { engine } from '../bot/engine';
import { findMove, moveToUci } from '../net/uci';
import {
  GRADE_INFO, GRADE_ORDER, MATE, comment, gradeMove, mateIn, sideAccuracy, summary, winChance,
  type Grade, type GradedMove, type PositionEval,
} from '../review';
import type { Color, GameStatus, Move, Piece, Square } from '../types';
import { marksSvg, type MarkColor } from './marks';
import { toSan } from './notation';
import { pieceUrl } from './pieces';

export interface ReviewInput {
  /** The position the game started from. */
  fen: string;
  moves: Move[];
  names: Record<Color, string>;
  /** Show it from Black's side. */
  flipped: boolean;
  /** "White wins by checkmate" and the like. */
  result: string;
}

interface Ply {
  board: (Piece | null)[];
  turn: Color;
  status: GameStatus;
  legal: Move[];
}

/** How hard the engine looks at each position. */
const SEARCH = { elo: null, skill: 20, multiPv: 2, depth: 14, movetime: 220 };

let root: HTMLElement | null = null;
let input: ReviewInput | null = null;
let plies: Ply[] = []; // the position before move i (plies[n]: the final position)
let sans: string[] = [];
let evals: (PositionEval | null)[] = [];
let graded: (GradedMove | null)[] = [];
let comments: string[] = [];
let at = 0; // the position shown: 0 = the start, i = after move i
let running = 0; // the analysis run (a new one, or closing, stops the last)
let failed = false;
/** The last game reviewed, so opening it again is instant. */
let cacheKey = '';

const $ = <T extends HTMLElement>(sel: string) => root!.querySelector<T>(sel)!;
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

export const reviewOpen = (): boolean => !!root && !root.hidden;

// ── Potato Larper himself ───────────────────────────────────────────────────
const LARPER_SVG = `<svg viewBox="0 0 120 120" aria-hidden="true">
  <defs>
    <radialGradient id="rv-spud" cx="0.38" cy="0.35" r="0.75"><stop offset="0" stop-color="#e8b673"/><stop offset="0.6" stop-color="#b9813f"/><stop offset="1" stop-color="#7c5223"/></radialGradient>
    <linearGradient id="rv-steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f6fb"/><stop offset="0.5" stop-color="#aab3c5"/><stop offset="1" stop-color="#6b7488"/></linearGradient>
  </defs>
  <path d="M95 22l12-12M99 26l-8 8" stroke="#c9a46a" stroke-width="5" stroke-linecap="round"/>
  <path d="M103 14l-30 58" stroke="#d8c08a" stroke-width="7" stroke-linecap="round"/>
  <path d="M60 30c26 0 40 20 40 44s-16 40-40 40-42-14-42-40 16-44 42-44z" fill="url(#rv-spud)"/>
  <g fill="#8a5a28" opacity=".55"><circle cx="36" cy="88" r="3"/><circle cx="80" cy="96" r="2.4"/><circle cx="86" cy="78" r="2"/><circle cx="42" cy="104" r="2"/></g>
  <path d="M26 52c0-24 16-38 34-38s34 14 34 38c0 4-3 6-6 6H32c-3 0-6-2-6-6z" fill="url(#rv-steel)" stroke="#4d5568" stroke-width="2.5"/>
  <path d="M60 14v-8M54 6c4-4 8-4 12 0" stroke="#d94a4a" stroke-width="5" stroke-linecap="round" fill="none"/>
  <path d="M34 46h52" stroke="#4d5568" stroke-width="3"/>
  <path d="M60 22v24" stroke="#4d5568" stroke-width="2.5"/>
  <circle cx="47" cy="70" r="6.5" fill="#fff"/><circle cx="74" cy="70" r="6.5" fill="#fff"/>
  <circle cx="48.5" cy="71" r="3.4" fill="#2a1a0c"/><circle cx="75.5" cy="71" r="3.4" fill="#2a1a0c"/>
  <circle cx="49.6" cy="69.6" r="1.1" fill="#fff"/><circle cx="76.6" cy="69.6" r="1.1" fill="#fff"/>
  <path d="M44 63l8 2M78 63l-8 2" stroke="#5b3a17" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M48 86c6 7 18 7 24 0" stroke="#5b3a17" stroke-width="3" fill="none" stroke-linecap="round"/>
  <path d="M52 81c4-3 12-3 16 0" stroke="#5b3a17" stroke-width="2.4" fill="none" stroke-linecap="round"/>
</svg>`;

function build(): void {
  root = document.createElement('div');
  root.id = 'review';
  root.className = 'review';
  root.hidden = true;
  root.innerHTML = `
    <div class="rv-top">
      <h2>Game review</h2>
      <button type="button" class="rv-close" data-rv="close">Close <kbd>Esc</kbd></button>
    </div>
    <div class="rv-main">
      <div class="rv-boardwrap">
        <div class="rv-evalbar"><div class="rv-evalfill"></div><span class="rv-evaltext"></span></div>
        <div class="rv-board"><div class="rv-squares"></div><svg class="rv-arrows" viewBox="0 0 8 8"></svg></div>
      </div>
      <div class="rv-side">
        <div class="rv-coach">
          <div class="rv-larper">${LARPER_SVG}</div>
          <div class="rv-bubble"><b>Potato Larper <span class="rv-grade"></span></b><p class="rv-say"></p></div>
        </div>
        <div class="rv-progress"><div class="rv-bar"><i></i></div><span></span></div>
        <div class="rv-acc"></div>
        <svg class="rv-graph" viewBox="0 0 400 90" preserveAspectRatio="none"></svg>
        <div class="rv-moves"></div>
        <div class="rv-nav">
          <button type="button" data-rv="first" title="Start (Home)">⏮</button>
          <button type="button" data-rv="prev" title="Back (←)">◀</button>
          <button type="button" data-rv="next" title="Forward (→)">▶</button>
          <button type="button" data-rv="last" title="End (End)">⏭</button>
          <button type="button" data-rv="mistake" title="The next mistake (N)">Next mistake <kbd>N</kbd></button>
        </div>
      </div>
    </div>`;
  document.body.append(root);
  // a tab in the top bar leaves the review
  document.querySelector('.topbar')?.addEventListener('click', () => closeReview());
  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const btn = target.closest<HTMLElement>('[data-rv]');
    if (btn) return act(btn.dataset.rv!);
    const mv = target.closest<HTMLElement>('[data-ply]');
    if (mv) return show(Number(mv.dataset.ply));
    const graph = target.closest<SVGElement>('.rv-graph');
    if (graph && plies.length > 1) {
      const r = graph.getBoundingClientRect();
      show(Math.round(((e as MouseEvent).clientX - r.left) / r.width * (plies.length - 1)));
    }
  });
}

function act(what: string): void {
  if (what === 'close') closeReview();
  else if (what === 'first') show(0);
  else if (what === 'prev') show(at - 1);
  else if (what === 'next') show(at + 1);
  else if (what === 'last') show(plies.length - 1);
  else if (what === 'mistake') {
    const bad: Grade[] = ['blunder', 'mistake', 'miss', 'inaccuracy'];
    for (let k = 1; k <= graded.length; k++) {
      const i = (at + k - 1) % graded.length; // move i leads to position i + 1
      if (graded[i] && bad.includes(graded[i]!.grade)) return show(i + 1);
    }
  }
}

/** Keys while the review is open (true: handled). */
export function reviewKey(e: KeyboardEvent): boolean {
  if (!reviewOpen()) return false;
  const k = e.key;
  if (k === 'Escape') act('close');
  else if (k === 'ArrowLeft') act('prev');
  else if (k === 'ArrowRight') act('next');
  else if (k === 'Home' || k === 'ArrowUp') act('first');
  else if (k === 'End' || k === 'ArrowDown') act('last');
  else if (k === 'n' || k === 'N') act('mistake');
  else return true; // other keys do nothing here (the game under it waits)
  e.preventDefault();
  return true;
}

export function closeReview(): void {
  if (!root) return;
  root.hidden = true;
  document.body.classList.remove('reviewing');
  if (evals.some((v) => v === null)) {
    running++; // stop the analysis (it starts again from where it stopped next time)
    engine.cancel();
  }
}

export function openReview(game: ReviewInput): void {
  if (!root) build();
  const key = game.fen + '|' + game.moves.map(moveToUci).join(' ');
  root!.hidden = false;
  document.body.classList.add('reviewing');
  if (key !== cacheKey) {
    cacheKey = key;
    input = game;
    setup(game);
    at = 0;
  }
  input = game;
  root!.classList.toggle('flipped', game.flipped);
  show(at);
  if (evals.some((v) => v === null)) void analyse();
}

function setup(game: ReviewInput): void {
  failed = false;
  const g = new Game(game.fen);
  plies = [];
  sans = [];
  const snap = (): Ply => ({
    board: Array.from({ length: 64 }, (_, sq) => g.pieceAt(sq)),
    turn: g.turn(),
    status: g.status(),
    legal: g.legalMoves(),
  });
  for (const m of game.moves) {
    const p = snap();
    plies.push(p);
    const move = p.legal.find((x) => moveToUci(x) === moveToUci(m)) ?? m;
    g.makeMove(move);
    sans.push(toSan(move, p.legal, g.status()));
  }
  plies.push(snap());
  evals = plies.map(() => null);
  graded = game.moves.map(() => null);
  comments = game.moves.map(() => '');
}

/** The engine's look at every position not seen yet, in order; grades as they come. */
async function analyse(): Promise<void> {
  const run = ++running;
  const ucis = input!.moves.map(moveToUci);
  for (let i = 0; i < plies.length; i++) {
    if (evals[i]) continue;
    const p = plies[i];
    let ev: PositionEval;
    if (p.status.kind !== 'playing') {
      ev = { best: p.status.kind === 'checkmate' ? -MATE : 0, second: null, bestUci: null, bestTakes: null };
    } else {
      let lines;
      try {
        lines = await engine.search(input!.fen, ucis.slice(0, i), SEARCH);
      } catch {
        failed = true;
        renderProgress();
        return;
      }
      if (run !== running) return;
      if (!lines?.length) return; // stopped
      const bestUci = lines[0].uci;
      const bestMove = p.legal.find((m) => moveToUci(m) === bestUci);
      ev = { best: lines[0].score, second: lines[1]?.score ?? null, bestUci, bestTakes: bestMove?.captured ?? null };
    }
    evals[i] = ev;
    if (i > 0) gradeAt(i - 1);
    renderProgress();
    renderGraph();
    if (i === at || i === at + 1 || i === at - 1) show(at);
  }
  if (run === running) show(at);
}

function gradeAt(i: number): void {
  const pos = evals[i], next = evals[i + 1];
  if (!pos || !next) return;
  const p = plies[i];
  const m = input!.moves[i];
  const uci = moveToUci(m);
  const move = p.legal.find((x) => moveToUci(x) === uci);
  const g = gradeMove(pos, next, { color: p.turn, uci, captured: move?.captured ?? null, legal: p.legal.length }, i > 0 ? graded[i - 1]?.grade ?? null : null);
  graded[i] = g;
  const bestMove = pos.bestUci ? p.legal.find((x) => moveToUci(x) === pos.bestUci) : undefined;
  let bestSan: string | null = null;
  if (bestMove && pos.bestUci !== uci) {
    const tmp = new Game(input!.fen);
    for (let k = 0; k < i; k++) tmp.makeMove(input!.moves[k]);
    const legal = tmp.legalMoves();
    tmp.makeMove(bestMove);
    bestSan = toSan(bestMove, legal, tmp.status());
  }
  const mateBefore = mateIn(pos.best);
  const mateNow = mateIn(next.best);
  comments[i] = comment({
    grade: g.grade,
    san: sans[i],
    bestSan,
    who: input!.names[p.turn],
    mates: plies[i + 1].status.kind === 'checkmate',
    mateAfter: mateNow === null ? null : -mateNow,
    mateMissed: mateBefore !== null && mateBefore > 0 && (mateNow === null || mateNow >= 0) ? mateBefore : null,
    hangs: next.bestTakes,
    castles: move?.flag === 'castle',
    promotes: !!move?.promotion,
    ply: i,
  });
}

// ── drawing ─────────────────────────────────────────────────────────────────
const GRADE_COLOR: Partial<Record<Grade, MarkColor>> = { blunder: 'red', mistake: 'red', miss: 'red', inaccuracy: 'orange' };

function squareAt(row: number, col: number): Square {
  const flipped = input?.flipped;
  return (flipped ? row : 7 - row) * 8 + (flipped ? 7 - col : col);
}
function cellOf(sq: Square): { row: number; col: number } {
  const rank = Math.floor(sq / 8), file = sq % 8;
  return input?.flipped ? { row: rank, col: 7 - file } : { row: 7 - rank, col: file };
}

function show(i: number): void {
  if (!root || !plies.length) return;
  at = Math.max(0, Math.min(plies.length - 1, i));
  const p = plies[at];
  const move = at > 0 ? input!.moves[at - 1] : null;
  const grade = at > 0 ? graded[at - 1] : null;
  // the board
  const cells: string[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = squareAt(row, col);
      const piece = p.board[sq];
      const lit = move && (sq === move.from || sq === move.to);
      const badge = grade && move && sq === move.to
        ? `<b class="rv-badge g-${grade.grade}" title="${GRADE_INFO[grade.grade].label}">${GRADE_INFO[grade.grade].symbol}</b>` : '';
      cells.push(
        `<div class="rv-sq ${(Math.floor(sq / 8) + (sq % 8)) % 2 === 0 ? 'dark' : 'light'}${lit ? ' lit' : ''}${lit && grade ? ' g-' + grade.grade : ''}">` +
          (piece ? `<img src="${pieceUrl(piece)}" alt="">` : '') + badge + '</div>',
      );
    }
  }
  $('.rv-squares').innerHTML = cells.join('');
  // arrows: the move played (coloured by its grade) and the engine's best, when different
  const arrows: { from: Square; to: Square; color: MarkColor }[] = [];
  // the move played first, then the engine's best over it
  if (move) arrows.push({ from: move.from, to: move.to, color: grade ? GRADE_COLOR[grade.grade] ?? 'blue' : 'blue' });
  const before = at > 0 ? evals[at - 1] : null;
  if (move && before?.bestUci && grade && grade.grade !== 'best' && grade.grade !== 'brilliant' && grade.grade !== 'great' && grade.grade !== 'forced') {
    const best = plies[at - 1].legal.find((m) => moveToUci(m) === before.bestUci);
    if (best) arrows.push({ from: best.from, to: best.to, color: 'green' });
  }
  $('.rv-arrows').innerHTML = marksSvg({ arrows, squares: new Map() }, cellOf);
  renderEval();
  renderCoach();
  renderMoves();
  renderGraph();
  renderAccuracy();
  renderProgress();
}

/** White's win% at position i (null: not analysed yet). */
function whiteChance(i: number): number | null {
  const ev = evals[i];
  if (!ev) return null;
  const c = winChance(ev.best);
  return plies[i].turn === 'w' ? c : 100 - c;
}

function evalText(i: number): string {
  const ev = evals[i];
  if (!ev) return '…';
  const forWhite = plies[i].turn === 'w' ? ev.best : -ev.best;
  if (plies[i].status.kind === 'checkmate') return plies[i].turn === 'w' ? '0-1' : '1-0';
  const m = mateIn(forWhite);
  if (m !== null) return `M${Math.abs(m)}`;
  const text = (Math.abs(forWhite) / 100).toFixed(1);
  return text === '0.0' ? '0.0' : (forWhite > 0 ? '+' : '-') + text;
}

function renderEval(): void {
  const w = whiteChance(at);
  const fill = $('.rv-evalfill');
  fill.style.height = `${w ?? 50}%`;
  const t = $('.rv-evaltext');
  t.textContent = evalText(at);
  t.classList.toggle('black-ahead', (w ?? 50) < 50);
}

function renderCoach(): void {
  const say = $('.rv-say');
  const tag = $('.rv-grade');
  if (at === 0) {
    tag.textContent = '';
    tag.className = 'rv-grade';
    if (graded.every(Boolean)) {
      say.textContent = summary(input!.names, accuracies(), counts(), input!.result);
    } else if (failed) {
      say.textContent = 'Alas, my enchanted scroll (the chess engine) would not load. Try again later.';
    } else {
      say.textContent = 'Greetings, squire! I am Potato Larper, knight of the Root Cellar. Let me study this battle… (step through the moves with ← → as I go)';
    }
    return;
  }
  const grade = graded[at - 1];
  const who = input!.names[plies[at - 1].turn];
  if (!grade) {
    tag.textContent = '';
    tag.className = 'rv-grade';
    say.textContent = `${who} played ${sans[at - 1]}. Hmm, let me think about this one…`;
    return;
  }
  tag.textContent = `${GRADE_INFO[grade.grade].symbol} ${GRADE_INFO[grade.grade].label}`;
  tag.className = 'rv-grade g-' + grade.grade;
  say.textContent = `${who}: ${comments[at - 1]}`;
}

function renderMoves(): void {
  const box = $('.rv-moves');
  let html = '';
  for (let i = 0; i < sans.length; i += 2) {
    html += `<div class="rv-row"><span class="rv-num">${i / 2 + 1}.</span>`;
    for (const k of [i, i + 1]) {
      if (k >= sans.length) break;
      const g = graded[k];
      html += `<button type="button" class="rv-mv${at === k + 1 ? ' on' : ''}" data-ply="${k + 1}">` +
        (g ? `<b class="rv-dot g-${g.grade}">${GRADE_INFO[g.grade].symbol}</b>` : '<b class="rv-dot"></b>') +
        `${esc(sans[k])}</button>`;
    }
    html += '</div>';
  }
  box.innerHTML = html;
  box.querySelector<HTMLElement>('.rv-mv.on')?.scrollIntoView({ block: 'nearest' });
}

function renderGraph(): void {
  if (!root) return;
  const n = plies.length - 1;
  const pts: string[] = [];
  for (let i = 0; i <= n; i++) {
    const w = whiteChance(i);
    if (w === null) break;
    pts.push(`${((i / Math.max(1, n)) * 400).toFixed(1)},${(90 - (w / 100) * 90).toFixed(1)}`);
  }
  const x = ((at / Math.max(1, n)) * 400).toFixed(1);
  const marks = graded
    .map((g, i) => (g && ['blunder', 'mistake', 'miss', 'brilliant'].includes(g.grade)
      ? `<circle class="g-${g.grade}" cx="${(((i + 1) / Math.max(1, n)) * 400).toFixed(1)}" cy="${(90 - (whiteChance(i + 1) ?? 50) * 0.9).toFixed(1)}" r="3.2"/>` : ''))
    .join('');
  $('.rv-graph').innerHTML =
    `<rect width="400" height="90" class="rv-g-black"/>` +
    (pts.length > 1 ? `<path class="rv-g-white" d="M0,90 L${pts.join(' L')} L${pts.at(-1)!.split(',')[0]},90 Z"/>` : '') +
    `<line x1="0" y1="45" x2="400" y2="45" class="rv-g-mid"/>` +
    `<line x1="${x}" y1="0" x2="${x}" y2="90" class="rv-g-at"/>` + marks;
}

function accuracies(): Record<Color, number | null> {
  const by = (c: Color) => graded.filter((g, i) => g && plies[i].turn === c) as GradedMove[];
  return { w: sideAccuracy(by('w')), b: sideAccuracy(by('b')) };
}

function counts(): Record<Color, Record<Grade, number>> {
  const zero = () => Object.fromEntries(GRADE_ORDER.map((g) => [g, 0])) as Record<Grade, number>;
  const out = { w: zero(), b: zero() };
  graded.forEach((g, i) => { if (g) out[plies[i].turn][g.grade]++; });
  return out;
}

function renderAccuracy(): void {
  const done = graded.every(Boolean);
  const acc = accuracies();
  const cnt = counts();
  const shown: Grade[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const card = (c: Color) =>
    `<div class="rv-card ${c}"><span class="rv-name">${esc(input!.names[c])}</span>` +
    `<span class="rv-pct">${acc[c] === null ? '—' : acc[c]!.toFixed(1)}${acc[c] === null ? '' : '<small>%</small>'}</span><span class="rv-sub">accuracy${done ? '' : ' (so far)'}</span></div>`;
  const table = shown
    .filter((g) => cnt.w[g] || cnt.b[g])
    .map((g) => `<tr><td>${cnt.w[g]}</td><td><b class="rv-dot g-${g}">${GRADE_INFO[g].symbol}</b> ${GRADE_INFO[g].label}</td><td>${cnt.b[g]}</td></tr>`)
    .join('');
  $('.rv-acc').innerHTML = `<div class="rv-cards">${card('w')}${card('b')}</div>` + (table ? `<table class="rv-counts">${table}</table>` : '');
}

function renderProgress(): void {
  const box = $('.rv-progress');
  const done = evals.filter(Boolean).length;
  box.hidden = done === evals.length && !failed;
  box.querySelector<HTMLElement>('.rv-bar i')!.style.width = `${(done / Math.max(1, evals.length)) * 100}%`;
  box.querySelector('span')!.textContent = failed
    ? 'The engine couldn’t load.'
    : `Potato Larper is studying the battle… ${done}/${evals.length} positions`;
}
