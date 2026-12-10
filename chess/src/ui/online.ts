// ─────────────────────────────────────────────────────────────────────────────
//  Online play: the session state and the DOM for the online panel and clocks.
//  The game flow (applying moves, premoves) lives in main.ts.
// ─────────────────────────────────────────────────────────────────────────────

import type { Account } from '../net/account';
import type { ConnectionState, OnlineClient } from '../net/client';
import type { Clocks, GameResult, OfferKind, Players, RatingChange, TimeControl } from '../net/protocol';
import { SPEEDS, SPEED_NAME, type Speed, speedOf } from '../net/speed';
import { rankText } from '../net/ranks';
import type { Color } from '../types';

export interface OnlineSession {
  /** still looking for a rated opponent (matchmaking): no game yet */
  searching?: { since: number; count: number };
  rated: boolean;
  /** rated, but a computer player met a phone player: it won't count for ranks */
  mixed: boolean;
  players: Players;
  ratingChange: RatingChange | null;
  client: OnlineClient;
  /** null until the server confirms a created game. */
  gameId: string | null;
  tc: TimeControl | null;
  you: Color | null;
  moves: number;
  clocks: Clocks;
  running: Color | null;
  /** performance.now() when `clocks` was received, to tick the running clock locally. */
  receivedAt: number;
  result: GameResult | null;
  offers: Partial<Record<OfferKind, Color>>;
  seated: Record<Color, boolean>;
  connected: Record<Color, boolean>;
  conn: ConnectionState;
  /** A problem that ends the session (e.g. "Game not found"). */
  fatal: string | null;
}

/**
 * The time controls in the "Time" menu: minutes + seconds added per move.
 * They're grouped by speed (Bullet / Blitz / Rapid), which also decides which
 * rating a rated game counts for: see speedOf() in src/net/speed.ts.
 * The server accepts 15 s – 3 h starting time and up to 180 s increment
 * (server/room.ts); anything else needs those limits changed too.
 */
const tc = (minutes: number, increment: number): TimeControl => ({ initialMs: minutes * 60_000, incrementMs: increment * 1000 });
export const TIME_CONTROLS: TimeControl[] = [
  tc(1, 0), tc(1, 1), tc(2, 1), // bullet
  tc(3, 0), tc(3, 2), tc(5, 0), // blitz
  tc(10, 0), tc(15, 10), tc(30, 0), // rapid
];
/** Preselected in the menu: 10 + 0. */
const DEFAULT_TC = 6;

const COLOR_NAME: Record<Color, string> = { w: 'White', b: 'Black' };
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const panelEl = $('#online-panel');
const gameEl = $('.online-game');
const tcSelect = $<HTMLSelectElement>('#online-tc');
const colorSelect = $<HTMLSelectElement>('#online-color');
const inviteEl = $('.online-invite');
const inviteInput = $<HTMLInputElement>('#invite-link');
const infoEl = $('.online-info');
const offerEl = $('.online-offer');
const offerText = $('.online-offer-text');
const controlsEl = $('.online-controls');
const drawBtn = $<HTMLButtonElement>('[data-action="draw-offer"]');
const resignBtn = $<HTMLButtonElement>('[data-action="resign"]');
const ratedRow = $('.online-rated');
const ratedBox = $<HTMLInputElement>('#online-rated');
const accountEl = $('.online-account');

tcSelect.replaceChildren(
  ...SPEEDS.map((speed) => {
    const group = document.createElement('optgroup');
    group.label = SPEED_NAME[speed];
    TIME_CONTROLS.forEach((t, i) => {
      if (speedOf(t) !== speed) return;
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = tcLabel(t);
      opt.selected = i === DEFAULT_TC;
      group.append(opt);
    });
    return group;
  }),
);

export function readLobbyForm(): { tc: TimeControl; color: Color | 'random'; rated: boolean } {
  const tc = TIME_CONTROLS[Number(tcSelect.value)] ?? TIME_CONTROLS[DEFAULT_TC];
  const c = colorSelect.value;
  return { tc, color: c === 'w' || c === 'b' ? c : 'random', rated: ratedBox.checked && !ratedBox.disabled };
}

/** Phones and tablets play rated games in their own leagues (the same test the other games use). */
export const MOBILE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
/** 'blitz' on this device: 'blitz' or 'blitz-mobile'. */
export const leagueOf = (speed: Speed) => (MOBILE ? `${speed}-mobile` : speed);

/** A player's rank next to their name: "Wedge II", or "Unranked 2/5" during placements. */
export const ratingText = rankText;

/** The lobby's Rated switch and "Playing as …" line. */
export function renderAccount(account: Account): void {
  ratedRow.hidden = account.kind === 'unavailable';
  const signedIn = account.kind === 'signed-in';
  ratedBox.disabled = !signedIn;
  if (!signedIn) ratedBox.checked = false;
  accountEl.replaceChildren();
  if (account.kind === 'signed-in') {
    const speed: Speed = speedOf(TIME_CONTROLS[Number(tcSelect.value)] ?? TIME_CONTROLS[DEFAULT_TC]);
    const rating = account.ratings[leagueOf(speed)];
    accountEl.textContent = `Playing as ${account.name} · ${SPEED_NAME[speed]}${MOBILE ? ' (phone league)' : ''}: ${ratingText(rating ?? {})}`;
  } else if (account.kind === 'signed-out') {
    const link = document.createElement('a');
    link.href = '#';
    link.dataset.action = 'signin';
    link.textContent = account.needsName ? 'Choose a display name' : 'Sign in';
    accountEl.append(link, ' to play rated games.');
  }
}

/** Open the site's sign-in page in the main window, coming back to this game afterwards. */
export function goToSignIn(): void {
  const host = hostWindow();
  const back = host.location.pathname + host.location.search;
  host.location.href = `/signin?returnTo=${encodeURIComponent(back)}`;
}

/**
 * The page the player actually sees: the portfolio page (e.g. /play/chess) when the
 * game is embedded in a same-origin iframe, otherwise the game's own page.
 */
function hostWindow(): Window {
  try {
    if (window.parent !== window && window.parent.location.origin === location.origin) return window.parent;
  } catch {
    // Embedded on another site: we can't read its address, so use our own.
  }
  return window;
}

export function inviteLink(gameId: string): string {
  const url = new URL(hostWindow().location.href);
  url.searchParams.set('game', gameId);
  url.hash = '';
  return url.toString();
}

/**
 * Put `?game=<id>` (or remove it, with null) in the address bar, so refreshing
 * the page rejoins the game. Also updates the portfolio page when embedded.
 */
export function setGameInUrl(gameId: string | null): void {
  const targets = new Set([window, hostWindow()]);
  for (const w of targets) {
    try {
      const url = new URL(w.location.href);
      if (url.searchParams.get('game') === gameId) continue;
      if (gameId) url.searchParams.set('game', gameId);
      else url.searchParams.delete('game');
      w.history.replaceState(w.history.state, '', url.pathname + url.search + url.hash);
    } catch {
      // Not allowed to touch that window's address: never mind.
    }
  }
}

export function tcLabel(tc: TimeControl): string {
  return `${tc.initialMs / 60_000} + ${tc.incrementMs / 1000}`;
}

/** Remaining time for `color` right now, ticking the running clock locally between server updates. */
export function clockNow(s: OnlineSession, color: Color): number {
  const base = s.clocks[color];
  return s.running === color ? Math.max(0, base - (performance.now() - s.receivedAt)) : base;
}

export function formatClock(ms: number): string {
  const totalTenths = Math.ceil(ms / 100);
  const minutes = Math.floor(totalTenths / 600);
  const seconds = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  if (ms < 10_000) return `${seconds}.${tenths}`;
  const hours = Math.floor(minutes / 60);
  const mm = hours ? String(minutes % 60).padStart(2, '0') : String(minutes);
  return `${hours ? hours + ':' : ''}${mm}:${String(seconds).padStart(2, '0')}`;
}

/** Fill the clock in each player bar (or hide them when not playing online). */
export function renderClocks(s: OnlineSession | null): void {
  for (const bar of document.querySelectorAll<HTMLElement>('.player')) {
    const clock = bar.querySelector<HTMLElement>('.clock')!;
    const color = bar.dataset.color as Color | undefined;
    if (!s || !s.tc || !color) {
      clock.hidden = true;
      continue;
    }
    const ms = clockNow(s, color);
    clock.hidden = false;
    clock.textContent = formatClock(ms);
    clock.classList.toggle('is-running', s.running === color);
    clock.classList.toggle('is-low', ms < Math.min(20_000, s.tc.initialMs / 6));

    const presence = bar.querySelector<HTMLElement>('.presence')!;
    presence.hidden = !s.seated[color];
    presence.classList.toggle('is-online', s.connected[color]);
    presence.title = s.connected[color] ? 'Connected' : 'Disconnected';
  }
}

/** The online panel: the invite link and in-game controls. */
export function renderOnlinePanel(s: OnlineSession | null, resignArmed: boolean): void {
  // the lobby is in the menu (Play › Online); the side panel only shows a game
  // (while matchmaking there's no game yet: the menu shows the search)
  panelEl.hidden = s === null || !!s.searching;
  gameEl.hidden = s === null || !!s.searching;
  if (!s || s.searching) return;

  const waiting = s.gameId !== null && s.you !== null && !s.seated[other(s.you)] && !s.result;
  inviteEl.hidden = !waiting;
  if (waiting && s.gameId) inviteInput.value = inviteLink(s.gameId);

  infoEl.textContent = infoText(s, waiting);
  infoEl.classList.toggle('is-warning', s.fatal !== null || s.conn !== 'open' || opponentGone(s));

  // Incoming offer (draw during the game; rematch is handled on the result card).
  const incomingDraw = s.you !== null && s.offers.draw === other(s.you) && !s.result;
  offerEl.hidden = !incomingDraw;
  if (incomingDraw) offerText.textContent = 'Your opponent offers a draw.';

  const playing = s.you !== null && !s.result && s.fatal === null && s.seated.w && s.seated.b;
  controlsEl.hidden = !playing;
  const offeredDraw = s.you !== null && s.offers.draw === s.you;
  drawBtn.disabled = offeredDraw || incomingDraw || s.conn !== 'open';
  drawBtn.textContent = offeredDraw ? 'Draw offered' : 'Offer draw';
  resignBtn.disabled = s.conn !== 'open';
  resignBtn.textContent = resignArmed ? 'Really resign?' : 'Resign';
  resignBtn.classList.toggle('is-armed', resignArmed);
}

function opponentGone(s: OnlineSession): boolean {
  if (!s.you || s.result) return false;
  const opp = other(s.you);
  return s.seated[opp] && !s.connected[opp];
}

function infoText(s: OnlineSession, waiting: boolean): string {
  if (s.fatal) return s.fatal;
  if (s.conn === 'connecting') return s.gameId ? 'Reconnecting…' : 'Connecting to the server…';
  if (s.conn === 'closed') return 'Disconnected.';
  if (!s.gameId || !s.tc) return 'Creating game…';
  const tc = `${tcLabel(s.tc)} ${SPEED_NAME[speedOf(s.tc)]} · ${s.rated ? 'Rated' : 'Casual'}`;
  if (s.you === null) return `Watching · ${tc}`;
  if (waiting) return `You play ${COLOR_NAME[s.you]} · ${tc} · waiting for your opponent to join`;
  if (opponentGone(s)) return 'Your opponent disconnected. Their clock keeps running.';
  return `You play ${COLOR_NAME[s.you]} · ${tc}`;
}
