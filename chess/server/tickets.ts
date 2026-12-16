// ─────────────────────────────────────────────────────────────────────────────
//  "Chess tickets": proof of who a player is, issued by the website.
//
//  The game server runs on another domain and can't see the site's sign-in
//  cookie. So the game page asks the site (same domain) for a ticket:
//
//      base64url(JSON { uid, name, owner?, exp }) + "." + base64url(HMAC-SHA256(payload))
//
//  owner: true only for the site's Owner (ADMIN_USER_IDS on the site), so the
//  games can show a 👑 by that player's name. It's signed, so nobody can fake it.
//
//  signed with CHESS_TICKET_SECRET, which only the site and this server know.
//  Keep in sync with signTicket() in demo-site/server/chess.js.
// ─────────────────────────────────────────────────────────────────────────────

import { createHmac, timingSafeEqual } from 'node:crypto';

export interface Identity {
  uid: string;
  name: string;
  /** the site's Owner: shown with a 👑 */
  owner?: boolean;
}

export function signTicket(secret: string, who: Identity, expiresAtSec: number): string {
  const payload = Buffer.from(JSON.stringify({ uid: who.uid, name: who.name, ...(who.owner ? { owner: true } : {}), exp: expiresAtSec })).toString('base64url');
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

/** The player the ticket vouches for, or null if it's forged, expired or malformed. */
export function verifyTicket(ticket: unknown, secret: string | undefined, nowSec = Date.now() / 1000): Identity | null {
  if (!secret || typeof ticket !== 'string' || ticket.length > 2000) return null;
  const [payload, sig, extra] = ticket.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const expected = createHmac('sha256', secret).update(payload).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof data.uid !== 'string' || !data.uid || typeof data.name !== 'string' || !data.name) return null;
    if (typeof data.exp !== 'number' || data.exp < nowSec) return null;
    return { uid: data.uid, name: data.name.slice(0, 40), ...(data.owner === true ? { owner: true } : {}) };
  } catch {
    return null;
  }
}
