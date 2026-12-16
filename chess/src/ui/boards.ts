// ─────────────────────────────────────────────────────────────────────────────
//  The Leaderboards screen: the rated players of each speed, by rank, as the
//  website's panel beside the game shows them. Phones and computers have
//  leagues of their own ('blitz' / 'blitz-mobile'), so a switch picks one.
//  The data comes from the site this page is served by (/api/chess); played
//  anywhere else, the screen says so.
// ─────────────────────────────────────────────────────────────────────────────

import type { Rank } from '../net/protocol';
import { SPEEDS, SPEED_NAME, type Speed } from '../net/speed';
import { rankText } from '../net/ranks';
import { MOBILE } from './online';

interface Entry {
  rank: number;
  uid: string;
  name: string;
  /** the site's Owner: a 👑 after the name */
  owner?: boolean;
  avatar?: string | null;
  leagueRank?: Rank | null;
  provisional?: boolean;
  placed?: number;
  wins?: number;
  losses?: number;
  draws?: number;
}
interface Me {
  rank: number;
  leagueRank?: Rank | null;
}
type Loaded = { entries: Entry[]; me: Me | null } | 'off' | 'error';

let speed: Speed = 'rapid';
let phone = MOBILE;
const cache = new Map<string, Loaded>();

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const league = () => (phone ? `${speed}-mobile` : speed);

async function load(id: string): Promise<Loaded> {
  try {
    const r = await fetch(`/api/chess?board=${encodeURIComponent(id)}`);
    if (r.status === 404 || r.status === 503 || !(r.headers.get('content-type') || '').includes('json')) return 'off';
    if (!r.ok) return 'error';
    const data = await r.json();
    const entries: Entry[] = Array.isArray(data?.entries) ? data.entries : [];
    let me: Me | null = null;
    const mine = await fetch(`/api/chess?board=${encodeURIComponent(id)}&rank=1`, { credentials: 'same-origin' })
      .then((x) => (x.ok ? x.json() : null))
      .catch(() => null);
    if (mine?.me && typeof mine.me.rank === 'number') me = { rank: mine.me.rank, leagueRank: mine.me.leagueRank };
    return { entries, me };
  } catch {
    return 'off';
  }
}

function row(e: Entry, you: boolean): string {
  const rank = rankText({ rank: e.leagueRank ?? null, provisional: !e.leagueRank, placed: e.placed });
  const record = `${e.wins ?? 0}W · ${e.losses ?? 0}L · ${e.draws ?? 0}D`;
  const pic = e.avatar ? `<img class="lb-pic" src="${esc(e.avatar)}" alt="" loading="lazy">` : `<span class="lb-pic lb-pic--none" aria-hidden="true">${esc(e.name.slice(0, 1).toUpperCase())}</span>`;
  return `<li class="lb-row${you ? ' you' : ''}${e.rank <= 3 ? ` top${e.rank}` : ''}">
    <span class="lb-place">${e.rank}</span>${pic}
    <span class="lb-who"><b>${esc(e.name)}${e.owner ? ' <span class="lb-owner" title="Owner">👑</span>' : ''}</b>${you ? ' <i>(you)</i>' : ''}<small>${record}</small></span>
    <span class="lb-rank">${esc(rank)}</span></li>`;
}

function paint(box: HTMLElement, data: Loaded | null): void {
  const tabs = SPEEDS.map(
    (s, i) => `<button type="button" class="lb-speed${s === speed ? ' on' : ''}" data-lb-speed="${s}" data-key="${i + 1}">${SPEED_NAME[s]} <kbd>${i + 1}</kbd></button>`,
  ).join('');
  const dev = `<button type="button" class="lb-dev" data-lb-dev data-key="d" aria-pressed="${phone}">${phone ? '📱 Phone league' : '🖥️ Computer league'} <kbd>D</kbd></button>`;
  let body: string;
  if (data === null) body = '<p class="lb-note">Loading…</p>';
  else if (data === 'off') body = '<p class="lb-note">The leaderboards show when you play on the website.</p>';
  else if (data === 'error') body = '<p class="lb-note">Couldn’t load the leaderboard. <button type="button" class="lb-retry" data-lb-retry>Try again</button></p>';
  else if (!data.entries.length) body = `<p class="lb-note">No one is ranked in ${SPEED_NAME[speed]} yet. Win rated games to be the first.</p>`;
  else {
    const youAt = data.me?.rank ?? -1;
    body = `<ol class="lb-list">${data.entries.map((e) => row(e, e.rank === youAt)).join('')}</ol>`;
    if (data.me && !data.entries.some((e) => e.rank === youAt)) {
      body += `<p class="lb-me">You: <b>#${data.me.rank}</b> · ${esc(rankText({ rank: data.me.leagueRank ?? null, provisional: !data.me.leagueRank }))}</p>`;
    } else if (!data.me) body += '<p class="lb-me">Play rated games, signed in, to get on the board.</p>';
  }
  box.innerHTML = `<div class="lb-tabs">${tabs}</div><div class="lb-bar">${dev}</div>${body}`;
}

/** Show the screen (opening it, or after a switch), loading the board if it's new. */
export function renderBoards(fresh = false): void {
  const box = document.querySelector<HTMLElement>('#lb-list');
  if (!box) return;
  const id = league();
  if (fresh) cache.delete(id);
  const have = cache.get(id);
  paint(box, have ?? null);
  if (have) return;
  void load(id).then((data) => {
    cache.set(id, data);
    if (league() === id) paint(box, data);
  });
}

/** Clicks and keys on the screen: true if one was used. */
export function boardsAction(target: HTMLElement | null, key?: string): boolean {
  const pick = target?.closest<HTMLElement>('[data-lb-speed]')?.dataset.lbSpeed ?? (key && SPEEDS[Number(key) - 1]);
  if (pick) {
    speed = pick as Speed;
    renderBoards();
    return true;
  }
  if (target?.closest('[data-lb-dev]') || key === 'd' || key === 'D') {
    phone = !phone;
    renderBoards();
    return true;
  }
  if (target?.closest('[data-lb-retry]')) {
    renderBoards(true);
    return true;
  }
  return false;
}

/** After a rated game: the next look at the boards loads them afresh. */
export function boardsStale(): void {
  cache.clear();
}
