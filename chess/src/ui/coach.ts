// ─────────────────────────────────────────────────────────────────────────────
//  Coach: the lessons' look. A TypeScript copy of the website's
//  public/games/shared/coach.js (Tetris and Minesweeper use that one): the same
//  markup and classes, styled by coach.css. Keep the two alike.
//
//  coach.init(host)               where the lesson bar goes
//  coach.bar(data, onAction)      the lesson bar; onAction('demo' | 'restart' | 'exit')
//  coach.good(text) / bad(text)   a short note in the bar
//  coach.hideBar()
//  coach.levels(data, onPick)     first-run "how well do you know it?" picker
//  coach.lessons(data, onAction)  the lessons list; onAction('start:<id>' | 'level' | 'close')
//  coach.complete(data, onAction) a finished lesson; onAction('next' | 'lessons' | 'play')
//  coach.tip(text)                a hint bubble during a real game
//  coach.close()                  close the picker / list / complete card
// ─────────────────────────────────────────────────────────────────────────────

import './coach.css';

type Handler = (action: string) => void;

export interface BarData {
  lesson: string;
  step: number;
  steps: number;
  goal: string;
  why?: string;
  demo: boolean;
}
export interface LevelChoice {
  id: string;
  emoji: string;
  label: string;
  blurb: string;
  what: string;
}
export interface LessonsData {
  game: string;
  level: { emoji: string; label: string };
  next: { id: string; title: string } | null;
  tiers: { name: string; blurb: string; lessons: { id: string; title: string; done: boolean }[] }[];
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
    bar.setAttribute('aria-label', 'Lesson');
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
  const dots = Array.from(
    { length: d.steps },
    (_, i) => `<span class="coach-dot${i < d.step - 1 ? ' done' : i === d.step - 1 ? ' on' : ''}"></span>`,
  ).join('');
  bar.innerHTML = `
    <div class="coach-head">
      <span class="coach-title">${esc(d.lesson)}</span>
      <span class="coach-dots" aria-label="Step ${d.step} of ${d.steps}">${dots}</span>
    </div>
    <p class="coach-goal">${d.goal}</p>
    ${d.why ? `<p class="coach-why"><b>Why:</b> ${d.why}</p>` : ''}
    <p class="coach-note" aria-live="polite"></p>
    <div class="coach-actions">
      ${d.demo ? '<button type="button" class="coach-btn coach-btn--main" data-coach="demo">▶ Show me</button>' : ''}
      <button type="button" class="coach-btn" data-coach="restart" title="Restart this step">↺ Restart</button>
      <button type="button" class="coach-btn" data-coach="exit">✕ Exit</button>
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

function levels(d: { game: string; levels: LevelChoice[] }, onPick: Handler): void {
  const cards = d.levels
    .map(
      (l) => `<button type="button" class="coach-level" data-coach="${esc(l.id)}">
        <span class="coach-level-emoji" aria-hidden="true">${l.emoji}</span>
        <span class="coach-level-text"><b>${esc(l.label)}</b><span>${esc(l.blurb)}</span><small>${esc(l.what)}</small></span>
      </button>`,
    )
    .join('');
  open(
    `<h2 class="coach-h">Welcome to ${esc(d.game)}!</h2>
     <p class="coach-sub">How well do you know it? We'll set up the lessons to match.</p>
     <div class="coach-levels">${cards}</div>
     <p class="coach-fine">You can change this any time under Lessons.</p>`,
    onPick,
    `How well do you know ${d.game}?`,
  );
}

function lessons(d: LessonsData, onAction: Handler): void {
  const tiers = d.tiers
    .map((t) => {
      const done = t.lessons.filter((l) => l.done).length;
      const items = t.lessons
        .map(
          (l) => `<li><button type="button" class="coach-lesson${l.done ? ' done' : ''}" data-coach="start:${esc(l.id)}">
            <span class="coach-check" aria-hidden="true">${l.done ? '✓' : ''}</span>${esc(l.title)}${l.done ? '<span class="sr-only"> (done)</span>' : ''}
          </button></li>`,
        )
        .join('');
      return `<section class="coach-tier">
        <h3>${esc(t.name)} <span class="coach-count">${done}/${t.lessons.length}</span></h3>
        ${t.blurb ? `<p class="coach-fine">${esc(t.blurb)}</p>` : ''}
        <ul>${items}</ul>
      </section>`;
    })
    .join('');
  open(
    `<div class="coach-top">
       <h2 class="coach-h">${esc(d.game)} lessons</h2>
       <button type="button" class="coach-x" data-coach="close" aria-label="Close">✕</button>
     </div>
     <p class="coach-sub">Your level: <b>${d.level.emoji} ${esc(d.level.label)}</b>
       <button type="button" class="coach-link" data-coach="level">Change</button></p>
     ${d.next ? `<button type="button" class="coach-btn coach-btn--main coach-next" data-coach="start:${esc(d.next.id)}">Next up: ${esc(d.next.title)} →</button>` : ''}
     ${tiers}`,
    onAction,
    `${d.game} lessons`,
  );
}

function complete(d: { title: string; next: { title: string } | null }, onAction: Handler): void {
  open(
    `<div class="coach-done" aria-hidden="true">✓</div>
     <h2 class="coach-h">Lesson complete!</h2>
     <p class="coach-sub">${esc(d.title)}</p>
     <div class="coach-col">
       ${d.next ? `<button type="button" class="coach-btn coach-btn--main" data-coach="next">Next: ${esc(d.next.title)} →</button>` : ''}
       <button type="button" class="coach-btn" data-coach="lessons">All lessons</button>
       <button type="button" class="coach-btn" data-coach="play">Play a game</button>
     </div>`,
    onAction,
    'Lesson complete',
    'complete', // a light backdrop: the board just finished stays in view
  );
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
  levels,
  lessons,
  complete,
  close,
  tip,
  hideTip,
  isOpen: () => panel !== null,
};
