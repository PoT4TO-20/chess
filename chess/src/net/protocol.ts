// ─────────────────────────────────────────────────────────────────────────────
//  The websocket protocol, shared by the browser (src/net/client.ts) and the
//  server (server/*). Every message is one JSON object with a `type` field.
// ─────────────────────────────────────────────────────────────────────────────

import type { Color } from '../types';

export interface TimeControl {
  initialMs: number;
  incrementMs: number;
}

export type ResultReason =
  | 'checkmate'
  | 'stalemate'
  | 'fifty-move'
  | 'insufficient-material'
  | 'threefold-repetition'
  | 'resign'
  | 'timeout'
  | 'agreed'
  /** Someone didn't make their first move in time: no result, never rated. */
  | 'aborted';

export interface GameResult {
  /** null = draw */
  winner: Color | null;
  reason: ResultReason;
}

export type Clocks = Record<Color, number>;

export type OfferKind = 'draw' | 'rematch';

/** Who sits in a seat. Name and rating are only known for signed-in players. */
export interface PlayerInfo {
  name: string;
  /** Rating in this game's speed (rated games only). */
  rating?: number;
  provisional?: boolean;
}

export type Players = Record<Color, PlayerInfo | null>;

/** How a rated game changed both players' ratings. */
export type RatingChange = Record<Color, { before: number; after: number; provisional: boolean }>;

// ── Browser → server ────────────────────────────────────────────────────────

export type ClientMessage =
  /**
   * `rated` games need a `ticket` (from the website's /api/auth/chess-ticket),
   * which proves who you are. Casual games may send one too, to show your name.
   */
  | { type: 'create'; tc: TimeControl; color: Color | 'random'; rated?: boolean; ticket?: string }
  | { type: 'join'; gameId: string; token?: string; ticket?: string }
  | { type: 'move'; uci: string; ply: number }
  | { type: 'resign' }
  | { type: 'draw-offer' }
  | { type: 'draw-accept' }
  | { type: 'draw-decline' }
  | { type: 'rematch-offer' }
  | { type: 'rematch-accept' };

// ── Server → browser ────────────────────────────────────────────────────────

/** A full snapshot of a game, sent on join/reconnect and whenever the client needs a resync. */
export interface GameState {
  gameId: string;
  /** Your color, or null if you're spectating. */
  you: Color | null;
  /** Your seat token (only sent to the player it belongs to). Keep it to reconnect. */
  token?: string;
  tc: TimeControl;
  moves: string[];
  /** Remaining time in ms at the moment this message was sent. */
  clocks: Clocks;
  /** Whose clock is ticking, or null (before the first moves, or after the game ends). */
  running: Color | null;
  result: GameResult | null;
  offers: Partial<Record<OfferKind, Color>>;
  /** Has someone taken this seat (ever)? */
  seated: Record<Color, boolean>;
  /** Is that player connected right now? */
  connected: Record<Color, boolean>;
  rated: boolean;
  players: Players;
  /** Set once a rated game has been rated. */
  ratingChange: RatingChange | null;
}

export type ServerMessage =
  | ({ type: 'state' } & GameState)
  | { type: 'move'; uci: string; ply: number; clocks: Clocks; running: Color | null }
  | { type: 'offer'; kind: OfferKind; by: Color }
  | { type: 'offer-cleared'; kind: OfferKind }
  | { type: 'over'; result: GameResult; clocks: Clocks }
  | { type: 'presence'; color: Color; connected: boolean }
  | { type: 'rematch'; gameId: string; token: string }
  | { type: 'players'; players: Players }
  | { type: 'ratings'; change: RatingChange }
  | { type: 'error'; message: string; fatal?: boolean };
