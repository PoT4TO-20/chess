// ─────────────────────────────────────────────────────────────────────────────
//  Matchmaking for rated 1v1 matches: a queue of signed-in players looking for
//  an opponent. No sockets in here; the lobby that owns the queue decides what
//  a pairing does (it opens a rated room for the two).
//
//  Every second the two longest-waiting players whose ratings are close enough
//  are paired. "Close enough" starts at ±100 and widens by 50 every 5 seconds
//  of waiting; after 30 seconds anyone will do. An account is never paired
//  with itself (one search per account: searching again replaces the old one).
// ─────────────────────────────────────────────────────────────────────────────

import type { Identity } from './tickets';

export interface QueueEntry<C> {
  conn: C;
  who: Identity;
  rating: number;
  since: number;
  /** on a phone (chess: their own device's league; the queue is shared) */
  mobile?: boolean;
}

export const PAIR_TICK_MS = 1000;
export const START_WINDOW = 100;
export const WINDOW_STEP = 50;
export const WINDOW_STEP_MS = 5000;
export const ANYONE_AFTER_MS = 30_000;

/** How far apart two ratings may be for someone who has waited `waitedMs`. */
export function windowFor(waitedMs: number): number {
  if (waitedMs >= ANYONE_AFTER_MS) return Number.POSITIVE_INFINITY;
  return START_WINDOW + WINDOW_STEP * Math.floor(waitedMs / WINDOW_STEP_MS);
}

export class MatchQueue<C> {
  private entries: QueueEntry<C>[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  /**
   * onPair: called with two players to put in a match.
   * onChange: called when the number of searching players changes (to tell them).
   */
  constructor(
    private onPair: (a: QueueEntry<C>, b: QueueEntry<C>) => void,
    private onChange: (entries: readonly QueueEntry<C>[]) => void = () => {},
  ) {}

  get size(): number {
    return this.entries.length;
  }

  has(conn: C): boolean {
    return this.entries.some((e) => e.conn === conn);
  }

  add(entry: QueueEntry<C>): void {
    this.entries = this.entries.filter((e) => e.conn !== entry.conn && e.who.uid !== entry.who.uid);
    this.entries.push(entry);
    this.onChange(this.entries);
    this.pair(entry.since);
    if (this.entries.length && !this.timer) this.timer = setInterval(() => this.pair(Date.now()), PAIR_TICK_MS);
  }

  /** Stop searching for this connection; true if it was searching. */
  remove(conn: C): boolean {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.conn !== conn);
    if (this.entries.length === before) return false;
    this.onChange(this.entries);
    this.stopIfEmpty();
    return true;
  }

  /** Pair everyone who can be paired right now. */
  pair(now = Date.now()): void {
    let paired = false;
    for (let i = 0; i < this.entries.length; i++) {
      const a = this.entries[i];
      for (let j = i + 1; j < this.entries.length; j++) {
        const b = this.entries[j];
        if (a.who.uid === b.who.uid) continue;
        const allowed = Math.max(windowFor(now - a.since), windowFor(now - b.since));
        if (Math.abs(a.rating - b.rating) > allowed) continue;
        this.entries.splice(j, 1);
        this.entries.splice(i, 1);
        i--;
        paired = true;
        this.onPair(a, b);
        break;
      }
    }
    if (paired) this.onChange(this.entries);
    this.stopIfEmpty();
  }

  dispose(): void {
    this.entries = [];
    this.stopIfEmpty();
  }

  private stopIfEmpty(): void {
    if (!this.entries.length && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

/** A game skin's name as a client reports it (the games know the real list; an unknown one shows as classic). */
export const cleanSkin = (skin: unknown): string | null =>
  typeof skin === 'string' && /^[a-z0-9-]{1,20}$/.test(skin) ? skin : null;
