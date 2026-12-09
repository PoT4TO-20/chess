// Who's playing: asks the website (same domain, e.g. potato-me.com) for a
// "chess ticket" that proves the signed-in account to the game server.
// Run standalone (npm run dev) there's no website, so you're simply a guest.

import type { Rank } from './protocol';

/** Your rating and rank in each league ('blitz', 'blitz-mobile', …), from the website. */
export type AccountRatings = Partial<
  Record<string, { r: number; provisional: boolean; rank?: Rank | null; placed?: number } | null>
>;

export type Account =
  | { kind: 'signed-in'; ticket: string; name: string; ratings: AccountRatings }
  /** The site has accounts, but you're not signed in (or haven't picked a name yet). */
  | { kind: 'signed-out'; needsName?: boolean }
  /** No website around (local development), or it's not set up for chess yet. */
  | { kind: 'unavailable' };

const TICKET_URL = '/api/auth/chess-ticket';

export async function fetchAccount(): Promise<Account> {
  try {
    const res = await fetch(TICKET_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    if (res.status === 401) return { kind: 'signed-out' };
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.status === 400 && data?.error === 'needs-name') return { kind: 'signed-out', needsName: true };
    if (!res.ok || typeof data?.ticket !== 'string' || typeof data?.name !== 'string') return { kind: 'unavailable' };
    return { kind: 'signed-in', ticket: data.ticket, name: data.name, ratings: (data.ratings as AccountRatings) ?? {} };
  } catch {
    return { kind: 'unavailable' };
  }
}
