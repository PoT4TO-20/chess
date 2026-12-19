// The move counter: how many brilliants, greats, blunders… you've played in the games you
// reviewed. Only your own moves count, only in games against a bot or online, and each game
// once. The totals are kept on the website account (it checks the game's id), so this only
// reports finished reviews and shows what the account says, at the top of the Review tab.

import { GRADE_INFO, GRADE_ORDER, type Grade } from '../review';
import { embedded, readMessage, tellSite } from './practice';
import { onReviewDone } from './review';

export type GradeTotals = Record<Grade, number> & { games: number };

/** A game's id for the account: short, whatever the game's own id is (64 bits, as 16 hex digits). */
export function gameHash(id: string): string {
  const part = (seed: number) => {
    let h = seed;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0).toString(16).padStart(8, '0');
  };
  return part(0x811c9dc5) + part(0x5bd1e995);
}

/** What the website sent, as totals (null: none, or not totals). */
export function readTotals(v: unknown): GradeTotals | null {
  if (!v || typeof v !== 'object') return null;
  const n = (k: string) => Math.max(0, Math.floor(Number((v as Record<string, unknown>)[k]) || 0));
  return Object.fromEntries(['games', ...GRADE_ORDER].map((k) => [k, n(k)])) as GradeTotals;
}

let signedIn: boolean | null = null; // null: the website hasn't said
let totals: GradeTotals | null = null;
const counted = new Set<string>(); // games the account has confirmed since the page opened

export function renderTotals(): void {
  const host = document.getElementById('grade-totals');
  if (!host) return;
  host.hidden = signedIn === null || (signedIn && !totals);
  if (host.hidden) return;
  if (!signedIn) {
    host.innerHTML = '<p class="gt-head">Sign in on the site to count your brilliant moves, blunders and the rest in the games you review.</p>';
    return;
  }
  const t = totals!;
  if (!t.games) {
    host.innerHTML = '<p class="gt-head"><b>Your moves</b> are counted here by grade. Review a game you played against a bot or online to start.</p>';
    return;
  }
  host.innerHTML =
    `<p class="gt-head"><b>Your moves</b> in ${t.games.toLocaleString('en-US')} reviewed game${t.games === 1 ? '' : 's'}</p><ul class="gt-list">` +
    GRADE_ORDER.map(
      (g) =>
        `<li${t[g] ? '' : ' class="none"'}><b class="rv-dot g-${g}" aria-hidden="true">${GRADE_INFO[g].symbol}</b>${GRADE_INFO[g].label}<strong>${t[g].toLocaleString('en-US')}</strong></li>`,
    ).join('') +
    '</ul>';
}

/** The Review tab opened and the website hasn't said yet (a game opened from a link doesn't ask at the start). */
export function askTotals(): void {
  if (signedIn === null) tellSite({ type: 'practice-query' });
}

/** Listen for finished reviews and for the account's totals. */
export function startGrades(): void {
  if (!embedded) return; // no account outside the website
  window.addEventListener('message', (e) => {
    const msg = readMessage(e);
    if (msg?.type === 'practice-status') {
      if (typeof msg.signedIn !== 'boolean') return;
      signedIn = msg.signedIn;
    } else if (msg?.type === 'grades') {
      signedIn = true;
      if (typeof msg.id === 'string') counted.add(msg.id);
    } else return;
    totals = readTotals(msg.grades) ?? totals;
    renderTotals();
  });
  onReviewDone((game, counts) => {
    if (!game.you || !game.id) return;
    const mine = counts[game.you];
    const id = gameHash(game.id);
    if (counted.has(id) || !Object.values(mine).some(Boolean)) return;
    tellSite({ type: 'grades', id, counts: mine });
  });
}
