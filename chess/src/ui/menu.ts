// ─────────────────────────────────────────────────────────────────────────────
//  The start menu, over the board: Home → Play / Board colours / Settings.
//
//  Play › Bots lists the bots (main.ts renderBots, bot/bots.ts); Play › Puzzles: main.ts renderPuzzleMenu.
//  Screens are <section class="menu-screen" data-screen="…"> in index.html.
//  Back (the button or Esc) goes up one level; 1–6 press a screen's numbered
//  buttons. Board colours and the display settings are kept in this browser
//  (localStorage "chess:board" and "chess:prefs").
// ─────────────────────────────────────────────────────────────────────────────

export type MenuScreen = 'home' | 'play' | 'bots' | 'puzzles' | 'online' | 'online-setup' | 'searching' | 'colours' | 'settings' | 'keys';

const PARENT: Record<MenuScreen, MenuScreen | null> = {
  home: null,
  play: 'home',
  bots: 'play',
  puzzles: 'play',
  online: 'play',
  'online-setup': 'online',
  searching: 'online-setup',
  colours: 'home',
  settings: 'home',
  keys: 'settings',
};

export const BOARD_COLOURS = ['green', 'brown', 'blue', 'grey'] as const;
export type BoardColour = (typeof BOARD_COLOURS)[number];

/** Display settings: the last move's highlight, the legal-move dots, pieces sliding. */
export interface Prefs {
  last: boolean;
  dots: boolean;
  anim: boolean;
}
export type PrefName = keyof Prefs;

const menuEl = document.querySelector<HTMLElement>('#menu')!;
let screen: MenuScreen = 'home';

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

/** The board's colours and the display settings, on the page (html[data-board], #board classes). */
export function applyLook(): void {
  document.documentElement.dataset.board = board;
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

export const menuOpen = () => !menuEl.hidden;
export const menuScreen = () => screen;

export function openMenu(to: MenuScreen = 'home'): void {
  screen = to;
  menuEl.hidden = false;
  for (const el of menuEl.querySelectorAll<HTMLElement>('.menu-screen')) el.hidden = el.dataset.screen !== to;
  const first = menuEl.querySelector<HTMLElement>(`[data-screen="${to}"] .menu-choice, [data-screen="${to}"] button`);
  first?.focus({ preventScroll: true });
}

export function closeMenu(): void {
  menuEl.hidden = true;
}

/** Called instead of going back from the searching screen (it cancels the search). */
let cancelSearch: () => void = () => {};
export function onCancelSearch(fn: () => void): void {
  cancelSearch = fn;
}

/** Up one level; from Home the menu closes. */
export function menuBack(): void {
  if (screen === 'searching') return cancelSearch();
  const parent = PARENT[screen];
  if (parent) openMenu(parent);
  else closeMenu();
}

/** The lit-up choices and On / Off labels (called on every render). */
export function renderMenu(state: { muted: boolean; flipped: boolean }): void {
  for (const b of menuEl.querySelectorAll<HTMLElement>('.menu-colour')) b.classList.toggle('is-on', b.dataset.board === board);
  const label = (id: string, on: boolean) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = on ? 'On' : 'Off';
    el.closest('.menu-toggle')?.classList.toggle('is-on', on);
  };
  label('pref-sound', !state.muted);
  label('pref-last', prefs.last);
  label('pref-dots', prefs.dots);
  label('pref-anim', prefs.anim);
  label('pref-flip', state.flipped);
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
  const key = e.key.toLowerCase();
  if (!/^[0-9]$/.test(key) && key !== 'enter') return false;
  if (key === 'enter' && (e.target as HTMLElement).closest('button')) return false; // Enter presses the focused button
  const button = menuEl.querySelector<HTMLElement>(`[data-screen="${screen}"] [data-key="${key}"]`);
  if (!button || button.offsetParent === null) return key === 'enter' ? false : true;
  e.preventDefault();
  if (!e.repeat) button.click();
  return true;
}
