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
import { firstMove, toPgn, type Score } from '../pgn';
import type { Color, GameStatus, Move, Piece, Square } from '../types';
import { arrowPoints } from './marks';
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
  /** Who won, when the board alone doesn't say (a resignation, the clock). */
  score?: Score;
  /** Your side and the game's id, in your own games against a bot or online: its moves are counted (grades.ts). */
  you?: Color | null;
  id?: string;
}

/** Called each time a review is complete: when the engine is done, and when a done one is opened again. */
let onDone: (game: ReviewInput, counts: Record<Color, Record<Grade, number>>) => void = () => {};
export const onReviewDone = (run: typeof onDone): void => void (onDone = run);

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
    <radialGradient id="rv-spud" cx="0.36" cy="0.32" r="0.78"><stop offset="0" stop-color="#e9bf82"/><stop offset="0.55" stop-color="#c18a48"/><stop offset="1" stop-color="#7f5427"/></radialGradient>
    <radialGradient id="rv-shine" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff3d6" stop-opacity="0.75"/><stop offset="1" stop-color="#fff3d6" stop-opacity="0"/></radialGradient>
  </defs>
  <path d="M30 34c14-16 44-18 62-6 16 11 20 31 14 49-7 21-27 33-50 31-22-2-40-15-43-35-2-14 6-28 17-39z" fill="url(#rv-spud)" stroke="#6b4520" stroke-width="1.5"/>
  <ellipse cx="44" cy="40" rx="17" ry="10" fill="url(#rv-shine)" transform="rotate(-25 44 40)"/>
  <g fill="#8a5a28" opacity=".6"><ellipse cx="72" cy="46" rx="2.6" ry="1.8"/><ellipse cx="40" cy="74" rx="2.2" ry="1.6"/><ellipse cx="86" cy="80" rx="2.4" ry="1.7"/><ellipse cx="60" cy="96" rx="2" ry="1.4"/><ellipse cx="28" cy="56" rx="1.8" ry="1.3"/></g>
  <g fill="#f0cf9c" opacity=".45"><circle cx="73" cy="45" r="0.9"/><circle cx="41" cy="73" r="0.8"/><circle cx="87" cy="79" r="0.8"/></g>
</svg>`;

function build(): void {
  root = document.createElement('div');
  root.id = 'review';
  root.className = 'review';
  root.hidden = true;
  root.innerHTML = `
    <div class="rv-top">
      <h2>Game review</h2>
      <button type="button" class="rv-close rv-copy" data-rv="copy" title="Copy the game as text (PGN), to paste anywhere">Copy moves</button>
      <button type="button" class="rv-close" data-rv="close">Close <kbd>Esc</kbd></button>
    </div>
    <textarea class="rv-pgn" readonly hidden rows="6" aria-label="The game as text"></textarea>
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
  else if (what === 'copy') void copyMoves();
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

async function copyMoves(): Promise<void> {
  const text = toPgn(input!);
  const btn = $('.rv-copy');
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied!';
    setTimeout(() => (btn.textContent = 'Copy moves'), 1500);
  } catch {
    // the browser won't let us: show it, selected, to copy by hand
    const box = $<HTMLTextAreaElement>('.rv-pgn');
    box.value = text;
    box.hidden = false;
    box.focus();
    box.select();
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
  $('.rv-pgn').hidden = true;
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
  else onDone(game, counts());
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

/** Nothing to look at: the game ended here. A game can go on after a repetition or the 50-move
 *  mark (a pasted one, where nobody claimed the draw), so those only count at the very end. */
function isOver(i: number): boolean {
  const st = plies[i].status;
  if (st.kind === 'playing') return false;
  return i === plies.length - 1 || st.kind !== 'draw' || st.reason === 'insufficient-material';
}

/** The engine's look at every position not seen yet, in order; grades as they come. */
async function analyse(): Promise<void> {
  const run = ++running;
  const ucis = input!.moves.map(moveToUci);
  for (let i = 0; i < plies.length; i++) {
    if (evals[i]) continue;
    const p = plies[i];
    let ev: PositionEval;
    if (isOver(i)) {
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
  if (run !== running) return;
  show(at);
  onDone(input!, counts());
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
/** An arrow in a grade's own colour (review.css: .g-<grade> sets --c), board cells 0–8. */
function arrowSvg(from: Square, to: Square, grade: Grade, kind: 'played' | 'best'): string {
  const pts = arrowPoints(from, to, cellOf);
  const tip = pts[pts.length - 1], prev = pts[pts.length - 2];
  const len = Math.hypot(tip[0] - prev[0], tip[1] - prev[1]) || 1;
  const ux = (tip[0] - prev[0]) / len, uy = (tip[1] - prev[1]) / len;
  const base = [tip[0] - ux * 0.42, tip[1] - uy * 0.42];
  const f = (n: number) => n.toFixed(3);
  const shaft = [...pts.slice(0, -1), base].map((p) => `${f(p[0])},${f(p[1])}`).join(' ');
  const head = [tip, [base[0] - uy * 0.3, base[1] + ux * 0.3], [base[0] + uy * 0.3, base[1] - ux * 0.3]]
    .map((p) => `${f(p[0])},${f(p[1])}`).join(' ');
  return `<g class="rv-arrow ${kind} g-${grade}"><polyline points="${shaft}" fill="none" stroke-width="0.19"/><polygon points="${head}"/></g>`;
}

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
  // (in the grades' own colours: the move played in its grade's, the best move in Best's)
  const arrows: string[] = [];
  if (move && grade) arrows.push(arrowSvg(move.from, move.to, grade.grade, 'played'));
  const before = at > 0 ? evals[at - 1] : null;
  if (move && before?.bestUci && grade && grade.grade !== 'best' && grade.grade !== 'brilliant' && grade.grade !== 'great' && grade.grade !== 'forced') {
    const best = plies[at - 1].legal.find((m) => moveToUci(m) === before.bestUci);
    if (best) arrows.push(arrowSvg(best.from, best.to, 'best', 'best'));
  }
  $('.rv-arrows').innerHTML = arrows.join('');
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
  const first = firstMove(input!.fen);
  for (let i = first.black ? -1 : 0, n = first.number; i < sans.length; i += 2, n++) {
    html += `<div class="rv-row"><span class="rv-num">${n}.</span>`;
    for (const k of [i, i + 1]) {
      if (k >= sans.length) break;
      if (k < 0) {
        html += '<span class="rv-mv">…</span>'; // the game starts with Black's move
        continue;
      }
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
  const table = (cnt.w.forced || cnt.b.forced ? [...shown, 'forced' as Grade] : shown)
    .map((g) => `<tr><td>${cnt.w[g]}</td><td><b class="rv-dot g-${g}">${GRADE_INFO[g].symbol}</b> ${GRADE_INFO[g].label}</td><td>${cnt.b[g]}</td></tr>`)
    .join('');
  $('.rv-acc').innerHTML = `<div class="rv-cards">${card('w')}${card('b')}</div>` + `<table class="rv-counts">${table}</table>`;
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
