// ─────────────────────────────────────────────────────────────────────────────
//  Coach: the puzzle bar, the rank cards and tips. A TypeScript copy of the website's
//  public/games/shared/coach.js (Tetris and Minesweeper use that one): the same
//  markup and classes, styled by coach.css. Keep the two alike.
//
//  coach.init(host)               where the bar goes
//  coach.bar(data, onAction)      the puzzle bar; onAction(one of its buttons' ids)
//  coach.good(text) / bad(text)   a short note in the bar
//  coach.hideBar()
//  coach.welcome(data, onAction)  first run: you start as a Sprout; onAction('start' | 'play')
//  coach.rank(data, onAction)     the rank card: XP and the next rank's goals; onAction('close' | 'puzzles')
//  coach.rankUp(data, onAction)   "You're a Potato now!"; onAction('close' | 'rank')
//  coach.rankLine(host, data, onClick)  the rank and XP bar next to the game's buttons
//  coach.xp(amount)               "+150 XP" after a game
//  coach.tip(text)                a hint bubble during a real game
//  coach.close()                  close the picker / list / complete card
// ─────────────────────────────────────────────────────────────────────────────

import './coach.css';

type Handler = (action: string) => void;

export interface BarData {
  title: string;
  /** On the right of the title (e.g. your rating). */
  side?: string;
  /** The main line (HTML). */
  goal: string;
  /** Smaller lines under it (HTML). */
  lines?: string[];
  /** Buttons: onAction(id). */
  actions: { id: string; label: string; main?: boolean; title?: string }[];
}
export interface Rank {
  emoji: string;
  label: string;
}
export interface RankData {
  game: string;
  rank: Rank;
  xp: number;
  next: (Rank & { xp: number | null }) | null;
  goals: { text: string; done: boolean; have?: number; need?: number }[];
}
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const el = (tag: string, cls: string, html?: string): HTMLElement => {
  const e = document.createElement(tag);
  e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

let host: HTMLElement | null = null;
let bar: HTMLElement | null = null;
let barAction: Handler | null = null;
let noteTimer: ReturnType<typeof setTimeout> | undefined;
let panel: HTMLElement | null = null;
let tipEl: HTMLElement | null = null;
let tipTimer: ReturnType<typeof setTimeout> | undefined;

function init(h: HTMLElement): void {
  host = h;
}

function showBar(d: BarData, onAction: Handler): void {
  barAction = onAction;
  if (!bar) {
    bar = el('div', 'coach-bar');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Puzzle');
    bar.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-coach]');
      if (b) {
        e.preventDefault();
        e.stopPropagation(); // not the page's own [data-action] handler
        b.blur();
        barAction?.(b.dataset.coach!);
      }
    });
    (host ?? document.body).append(bar);
  }
  bar.innerHTML = `
    <div class="coach-head">
      <span class="coach-title">${esc(d.title)}</span>
      ${d.side ? `<span class="coach-side">${d.side}</span>` : ''}
    </div>
    <p class="coach-goal">${d.goal}</p>
    ${(d.lines ?? []).map((l) => `<p class="coach-why">${l}</p>`).join('')}
    <p class="coach-note" aria-live="polite"></p>
    <div class="coach-actions">
      ${d.actions
        .map((a) => `<button type="button" class="coach-btn${a.main ? ' coach-btn--main' : ''}" data-coach="${esc(a.id)}"${a.title ? ` title="${esc(a.title)}"` : ''}>${a.label}</button>`)
        .join('')}
    </div>`;
  bar.hidden = false;
  bar.classList.remove('coach-bar--good', 'coach-bar--bad');
}

function note(text: string, kind: 'good' | 'bad'): void {
  if (!bar) return;
  bar.querySelector('.coach-note')!.innerHTML = text;
  bar.classList.remove('coach-bar--good', 'coach-bar--bad');
  void bar.offsetWidth; // restart the flash
  bar.classList.add(`coach-bar--${kind}`);
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => bar?.classList.remove(`coach-bar--${kind}`), 1400);
}

function hideBar(): void {
  if (bar) bar.hidden = true;
}

function open(html: string, onAction: Handler, label: string, kind?: string): void {
  close();
  const p = el('div', kind ? `coach-panel coach-panel--${kind}` : 'coach-panel', `<div class="coach-card">${html}</div>`);
  p.setAttribute('role', 'dialog');
  p.setAttribute('aria-modal', 'true');
  p.setAttribute('aria-label', label);
  p.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-coach]');
    if (b) {
      e.stopPropagation();
      onAction(b.dataset.coach!);
    }
  });
  p.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the game's keys don't act behind the panel
    if (e.key === 'Escape' && p.querySelector('[data-coach="close"]')) onAction('close');
  });
  document.body.append(p);
  panel = p;
  p.querySelector<HTMLElement>('button')?.focus();
}

function close(): void {
  panel?.remove();
  panel = null;
}

const num = (x: number) => Math.round(x || 0).toLocaleString('en-US');
/** Big counts, short: 950, 50.5K, 1.2M, 3B (rounded down; the website's src/lib.js shortNum). */
const short = (x: number): string => {
  const n = Math.max(0, Math.floor(Number(x) || 0));
  if (n < 1000) return String(n);
  for (const [v, s] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const)
    if (n >= v) return (n >= v * 100 ? Math.floor(n / v) : Math.floor((n / v) * 10) / 10) + s;
  return String(n);
};
function xpBar(xp: number, next: number | null | undefined): string {
  const pct = next ? Math.min(100, Math.round((100 * xp) / next)) : 100;
  return `<span class="coach-xp" role="progressbar" aria-label="XP" aria-valuemin="0" aria-valuemax="${next || xp}" aria-valuenow="${xp}">
      <span style="width:${pct}%"></span></span>
    <span class="coach-xp-text">${next ? `${short(xp)} / ${short(next)} XP` : `${short(xp)} XP`}</span>`;
}

function welcome(d: { game: string; ranks: Rank[] }, onAction: Handler): void {
  const [a, b, c] = d.ranks;
  const top = d.ranks[d.ranks.length - 1];
  open(
    `<h2 class="coach-h">Welcome to ${esc(d.game)}!</h2>
     <div class="coach-rank-big" aria-hidden="true">${a.emoji}</div>
     <p class="coach-sub">You start as a <b>${esc(a.label)}</b>. Earn XP by playing, solve puzzles and hit the goals
       to become a <b>${b.emoji} ${esc(b.label)}</b>, then a <b>${c.emoji} ${esc(c.label)}</b>${
         top !== c ? `, and keep climbing all the way to <b>${top.emoji} ${esc(top.label)}</b>` : ''}.</p>
     <div class="coach-col">
       <button type="button" class="coach-btn coach-btn--main" data-coach="start">Try a puzzle →</button>
       <button type="button" class="coach-btn" data-coach="play">Just play</button>
     </div>`,
    onAction,
    `Welcome to ${d.game}`,
  );
}

function rank(d: RankData, onAction: Handler): void {
  const goals = d.goals
    .map(
      (g) => `<li class="${g.done ? 'done' : ''}"><span class="coach-check" aria-hidden="true">${g.done ? '✓' : ''}</span>
        <span>${esc(g.text)}</span>${g.need ? `<small>${short(Math.min(g.have ?? 0, g.need))} / ${short(g.need)}</small>` : ''}
        ${g.done ? '<span class="sr-only"> (done)</span>' : ''}</li>`,
    )
    .join('');
  open(
    `<div class="coach-top">
       <h2 class="coach-h">Your ${esc(d.game)} rank</h2>
       <button type="button" class="coach-x" data-coach="close" aria-label="Close">✕</button>
     </div>
     <div class="coach-rank-big" aria-hidden="true">${d.rank.emoji}</div>
     <p class="coach-sub coach-rank-name"><b>${esc(d.rank.label)}</b></p>
     <div class="coach-xp-row">${xpBar(d.xp, d.next?.xp)}</div>
     ${
       d.next
         ? `<section class="coach-tier"><h3>To become a ${d.next.emoji} ${esc(d.next.label)}</h3><ul class="coach-goals">${goals}</ul></section>`
         : '<p class="coach-sub">Top rank! XP keeps counting.</p>'
     }
     <div class="coach-col">
       <button type="button" class="coach-btn" data-coach="puzzles">🧩 Puzzles</button>
     </div>`,
    onAction,
    `Your ${d.game} rank`,
  );
}

function rankUp(d: { game: string; rank: Rank }, onAction: Handler): void {
  open(
    `<div class="coach-rank-big" aria-hidden="true">${d.rank.emoji}</div>
     <h2 class="coach-h">You're a ${esc(d.rank.label)} now!</h2>
     <p class="coach-sub">You earned it in ${esc(d.game)}.</p>
     <div class="coach-col">
       <button type="button" class="coach-btn coach-btn--main" data-coach="close">Nice!</button>
       <button type="button" class="coach-btn" data-coach="rank">See the next goals</button>
     </div>`,
    onAction,
    `New rank: ${d.rank.label}`,
    'complete',
  );
}

function rankLine(target: HTMLElement, d: { rank: Rank; xp: number; next: number | null }, onClick: () => void): void {
  target.innerHTML = `<button type="button" class="coach-rankline" aria-label="Your rank: ${esc(d.rank.label)}. See the goals">
      <span class="coach-rankline-name">${d.rank.emoji} ${esc(d.rank.label)}</span>${xpBar(d.xp, d.next)}</button>`;
  target.firstElementChild!.addEventListener('click', onClick);
}

let xpEl: HTMLElement | null = null;
let xpTimer: ReturnType<typeof setTimeout> | undefined;
function xp(amount: number): void {
  if (!(amount > 0)) return;
  xpEl?.remove();
  const t = el('div', 'coach-xp-toast', `+${num(amount)} XP`);
  t.setAttribute('role', 'status');
  document.body.append(t);
  xpEl = t;
  clearTimeout(xpTimer);
  xpTimer = setTimeout(() => {
    xpEl?.remove();
    xpEl = null;
  }, 2600);
}

function tip(text: string): void {
  tipEl?.remove();
  const t = el('div', 'coach-tip', `<span aria-hidden="true">💡</span><p>${text}</p><button type="button" aria-label="Hide tip">✕</button>`);
  t.setAttribute('role', 'status');
  t.querySelector('button')!.addEventListener('click', hideTip);
  document.body.append(t);
  tipEl = t;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(hideTip, 9000);
}

function hideTip(): void {
  tipEl?.remove();
  tipEl = null;
}

export const coach = {
  init,
  bar: showBar,
  good: (t: string) => note(t, 'good'),
  bad: (t: string) => note(t, 'bad'),
  hideBar,
  welcome,
  rank,
  rankUp,
  rankLine,
  xp,
  close,
  tip,
  hideTip,
  isOpen: () => panel !== null,
};
