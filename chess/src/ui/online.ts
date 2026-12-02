// ─────────────────────────────────────────────────────────────────────────────
//  Online play: the session state and the DOM for the online panel and clocks.
//  The game flow (applying moves, premoves) lives in main.ts.
// ─────────────────────────────────────────────────────────────────────────────

import type { ConnectionState, OnlineClient } from '../net/client';
import type { Clocks, GameResult, OfferKind, TimeControl } from '../net/protocol';
import type { Color } from '../types';

export interface OnlineSession {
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

export const TIME_CONTROLS: { label: string; tc: TimeControl }[] = [
  { label: '1 + 0 · Bullet', tc: { initialMs: 60_000, incrementMs: 0 } },
  { label: '3 + 2 · Blitz', tc: { initialMs: 180_000, incrementMs: 2_000 } },
  { label: '5 + 3 · Blitz', tc: { initialMs: 300_000, incrementMs: 3_000 } },
  { label: '10 + 0 · Rapid', tc: { initialMs: 600_000, incrementMs: 0 } },
  { label: '15 + 10 · Rapid', tc: { initialMs: 900_000, incrementMs: 10_000 } },
];
const DEFAULT_TC = 1;

const COLOR_NAME: Record<Color, string> = { w: 'White', b: 'Black' };
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const lobbyEl = $('.online-lobby');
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

tcSelect.replaceChildren(
  ...TIME_CONTROLS.map((t, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = t.label;
    opt.selected = i === DEFAULT_TC;
    return opt;
  }),
);

export function readLobbyForm(): { tc: TimeControl; color: Color | 'random' } {
  const tc = TIME_CONTROLS[Number(tcSelect.value)]?.tc ?? TIME_CONTROLS[DEFAULT_TC].tc;
  const c = colorSelect.value;
  return { tc, color: c === 'w' || c === 'b' ? c : 'random' };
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

/** The online panel: lobby form, or invite link + in-game controls. */
export function renderOnlinePanel(s: OnlineSession | null, resignArmed: boolean): void {
  lobbyEl.hidden = s !== null;
  gameEl.hidden = s === null;
  if (!s) return;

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
  const tc = tcLabel(s.tc);
  if (s.you === null) return `Watching · ${tc}`;
  if (waiting) return `You play ${COLOR_NAME[s.you]} · ${tc} · waiting for your opponent to join`;
  if (opponentGone(s)) return 'Your opponent disconnected. Their clock keeps running.';
  return `You play ${COLOR_NAME[s.you]} · ${tc}`;
}
