// ─────────────────────────────────────────────────────────────────────────────
//  The menus: a full-window layer under the top bar.
//  Home → Play (Bots, Online, Puzzles) / Puzzles / Daily / Skins / Settings.
//
//  The top bar's tabs open a screen directly (openTab), also in the middle of
//  a game: the game goes on, and main.ts shows the card that leads back to it.
//  Play › Bots lists the bots (main.ts renderBots, bot/bots.ts); Puzzles and
//  Daily are main.ts too; the piece buttons are dressed by menu-art.ts.
//  Screens are <section class="menu-screen" data-screen="…"> in index.html.
//  Back (the button or Esc) goes up one level, and from the screen the menus
//  were opened on, back to the board. 1–7 press a screen's numbered buttons;
//  ← → move between piece buttons. Board colours and the display settings are
//  kept in this browser (localStorage "chess:board" and "chess:prefs").
// ─────────────────────────────────────────────────────────────────────────────

export type MenuScreen =
  | 'home'
  | 'play'
  | 'bots'
  | 'puzzles'
  | 'daily'
  | 'review'
  | 'boards'
  | 'online'
  | 'online-setup'
  | 'searching'
  | 'skins'
  | 'settings'
  | 'keys';

const PARENT: Record<MenuScreen, MenuScreen | null> = {
  home: null,
  play: 'home',
  bots: 'play',
  puzzles: 'home',
  daily: 'home',
  review: 'home',
  boards: 'home',
  online: 'play',
  'online-setup': 'online',
  searching: 'online-setup',
  skins: 'home',
  settings: 'home',
  keys: 'settings',
};

/** The top bar's tab for each screen. */
const TAB: Record<MenuScreen, string> = {
  home: 'home',
  play: 'play',
  bots: 'play',
  online: 'play',
  'online-setup': 'play',
  searching: 'play',
  puzzles: 'puzzles',
  daily: 'daily',
  review: 'review',
  boards: 'boards',
  skins: 'skins',
  settings: 'settings',
  keys: 'settings',
};

export const BOARD_COLOURS = ['green', 'brown', 'blue', 'grey', 'purple', 'wood'] as const;
export type BoardColour = (typeof BOARD_COLOURS)[number];
export const BOARD_SWATCHES: Record<BoardColour, [light: string, dark: string]> = {
  green: ['#ebecd0', '#739552'],
  brown: ['#f0d9b5', '#b58863'],
  blue: ['#dee3e6', '#8ca2ad'],
  grey: ['#e4e4e4', '#9a9a9a'],
  purple: ['#e9e2f2', '#8a76ab'],
  wood: ['#e8c99b', '#a5713f'],
};

/** Display settings: the last move's highlight, the legal-move dots, pieces sliding. */
export interface Prefs {
  last: boolean;
  dots: boolean;
  anim: boolean;
}
export type PrefName = keyof Prefs;

/** Effects (fx.ts): popouts, particles and shake; reduced keeps the popouts only. */
export const FX_LEVELS = ['full', 'reduced', 'off'] as const;
export type FxLevel = (typeof FX_LEVELS)[number];

const menuEl = document.querySelector<HTMLElement>('#menu')!;
let screen: MenuScreen = 'home';
/** The screen the menus were opened on: Esc there goes back to the board. */
let root: MenuScreen = 'home';

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked: it lasts until the page closes */
  }
}

const savedPrefs = load<Partial<Prefs>>('chess:prefs', {});
export const prefs: Prefs = {
  last: savedPrefs.last !== false,
  dots: savedPrefs.dots !== false,
  anim: savedPrefs.anim !== false,
};
const savedBoard = load<string>('chess:board', 'green');
let board: BoardColour = (BOARD_COLOURS as readonly string[]).includes(savedBoard) ? (savedBoard as BoardColour) : 'green';
const savedFx = load<string>('chess:fx', '');
const stillByDefault = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
let fx: FxLevel = (FX_LEVELS as readonly string[]).includes(savedFx) ? (savedFx as FxLevel) : stillByDefault ? 'reduced' : 'full';

export const boardColour = (): BoardColour => board;
export const fxLevel = (): FxLevel => fx;

/** The board's colours and the display settings, on the page (html[data-board], #board classes). */
export function applyLook(): void {
  document.documentElement.dataset.board = board;
  document.documentElement.dataset.fx = fx;
  const boardEl = document.querySelector('#board');
  boardEl?.classList.toggle('no-last', !prefs.last);
  boardEl?.classList.toggle('no-dots', !prefs.dots);
}

export function setBoardColour(name: string): void {
  if (!(BOARD_COLOURS as readonly string[]).includes(name)) return;
  board = name as BoardColour;
  store('chess:board', board);
  applyLook();
}

export function togglePref(name: string): void {
  if (!(name in prefs)) return;
  prefs[name as PrefName] = !prefs[name as PrefName];
  store('chess:prefs', prefs);
  applyLook();
}

/** Full → Reduced → Off → Full. */
export function cycleFx(): void {
  fx = FX_LEVELS[(FX_LEVELS.indexOf(fx) + 1) % FX_LEVELS.length];
  store('chess:fx', fx);
  applyLook();
}

export const menuOpen = () => !menuEl.hidden;
export const menuScreen = () => screen;

/** Each time a screen opens (menu-art.ts: dress the buttons, the way in). */
const openListeners: ((to: MenuScreen, from: MenuScreen | null) => void)[] = [];
export function onScreenOpen(fn: (to: MenuScreen, from: MenuScreen | null) => void): void {
  openListeners.push(fn);
}
const closeListeners: (() => void)[] = [];
export function onMenuClose(fn: () => void): void {
  closeListeners.push(fn);
}

function show(to: MenuScreen): void {
  const from = menuEl.hidden ? null : screen;
  screen = to;
  menuEl.hidden = false;
  for (const el of menuEl.querySelectorAll<HTMLElement>('.menu-screen')) el.hidden = el.dataset.screen !== to;
  renderTabs();
  for (const fn of openListeners) fn(to, from);
  const first = menuEl.querySelector<HTMLElement>(
    `[data-screen="${to}"] .pc-btn.big, [data-screen="${to}"] .pc-btn, [data-screen="${to}"] .menu-choice, [data-screen="${to}"] button`,
  );
  first?.focus({ preventScroll: true });
}

/** Open a screen. From the board, the menus open there, and Esc on it goes back to the board. */
export function openMenu(to: MenuScreen = 'home'): void {
  if (menuEl.hidden) root = to;
  show(to);
}

/** A tab of the top bar: that screen, from anywhere; Esc on it goes back to the board. */
export function openTab(to: MenuScreen): void {
  root = to;
  show(to);
}

export function closeMenu(): void {
  if (menuEl.hidden) return;
  menuEl.hidden = true;
  renderTabs();
  for (const fn of closeListeners) fn();
}

/** Called instead of going back from the searching screen (it cancels the search). */
let cancelSearch: () => void = () => {};
export function onCancelSearch(fn: () => void): void {
  cancelSearch = fn;
}

/** Up one level; from the screen the menus were opened on, back to the board. */
export function menuBack(): void {
  if (screen === 'searching') return cancelSearch();
  const parent = PARENT[screen];
  if (screen === root || !parent) closeMenu();
  else show(parent);
}

/** The top bar: which tab is lit (Board, when the menus are closed). */
function renderTabs(): void {
  const lit = menuEl.hidden ? 'board' : TAB[screen];
  for (const t of document.querySelectorAll<HTMLElement>('.tb-tab, .tb-brand')) {
    const on = t.dataset.tab === lit;
    t.classList.toggle('is-on', on);
    if (t.classList.contains('tb-tab')) t.setAttribute('aria-current', on ? 'page' : 'false');
  }
}

/** The lit-up choices and On / Off labels (called on every render). */
export function renderMenu(state: { muted: boolean; flipped: boolean }): void {
  for (const b of document.querySelectorAll<HTMLElement>('[data-action="board"]')) b.classList.toggle('is-on', b.dataset.board === board);
  const label = (id: string, on: boolean, text = on ? 'On' : 'Off') => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.closest('.menu-toggle')?.classList.toggle('is-on', on);
  };
  label('pref-sound', !state.muted);
  label('pref-last', prefs.last);
  label('pref-dots', prefs.dots);
  label('pref-anim', prefs.anim);
  label('pref-flip', state.flipped);
  label('pref-fx', fx !== 'off', { full: 'Full', reduced: 'Reduced', off: 'Off' }[fx]);
  renderTabs();
}

/** ← → (and ↑ ↓) between a screen's piece buttons. */
function moveFocus(by: number): boolean {
  const buttons = [...menuEl.querySelectorAll<HTMLElement>(`[data-screen="${screen}"] .pc-btn`)].filter((b) => b.offsetParent !== null);
  if (!buttons.length) return false;
  const at = buttons.indexOf(document.activeElement as HTMLElement);
  const next = at < 0 ? buttons.findIndex((b) => b.classList.contains('big')) : (at + by + buttons.length) % buttons.length;
  buttons[Math.max(0, next)].focus();
  return true;
}

/** A key while the menu is open: Esc goes back, digits (and Enter) press that screen's button. */
export function menuKey(e: KeyboardEvent): boolean {
  if (!menuOpen()) return false;
  if ((e.target as HTMLElement).closest('select') && e.key !== 'Escape') return false;
  if (e.key === 'Escape') {
    e.preventDefault();
    menuBack();
    return true;
  }
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.target as HTMLElement).closest('input, select, textarea')) {
    if (moveFocus(e.key === 'ArrowLeft' ? -1 : 1)) {
      e.preventDefault();
      return true;
    }
  }
  const key = e.key.toLowerCase();
  // D on the Leaderboards: the phone / computer league
  if (!/^[0-9]$/.test(key) && key !== 'enter' && !(key === 'd' && screen === 'boards')) return false;
  if (key === 'enter' && (e.target as HTMLElement).closest('button')) return false; // Enter presses the focused button
  const button = menuEl.querySelector<HTMLElement>(`[data-screen="${screen}"] [data-key="${key}"]`);
  if (!button || button.offsetParent === null) return key === 'enter' ? false : true;
  e.preventDefault();
  if (!e.repeat) button.click();
  return true;
}
