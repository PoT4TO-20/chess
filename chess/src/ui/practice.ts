// ─────────────────────────────────────────────────────────────────────────────
//  Practice: four short lessons on set positions, played as White with no
//  opponent. Each step waits for one kind of move; a wrong move is taken back.
//  It opens by itself the first time someone plays. Finishing is remembered in
//  this browser and, when the game runs inside the website, on the account
//  (the site answers "practice-query" and saves "practice-done").
// ─────────────────────────────────────────────────────────────────────────────

import type { GameStatus, Move } from '../types';

export interface PracticeStep {
  fen: string;
  text: string;
  /** Did this move do what the step asks? */
  done: (move: Move, after: GameStatus | null) => boolean;
  /** Shown after a wrong move, before it's taken back. */
  retry: string;
}

export const PRACTICE: PracticeStep[] = [
  {
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    text: 'Move a pawn. Click a pawn (or drag it): pawns go one square forward, or two on their first move.',
    done: (m) => m.piece === 'p',
    retry: 'That wasn’t a pawn. Try a pawn.',
  },
  {
    fen: '4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1',
    text: 'Capture the black pawn. Pawns move straight ahead but take pieces one square diagonally.',
    done: (m) => !!m.captured,
    retry: 'That didn’t capture anything. Take the pawn diagonally.',
  },
  {
    fen: '4k3/8/8/8/8/8/PPP2PPP/R3K2R w KQ - 0 1',
    text: 'Castle: move the king two squares toward either rook, and the rook jumps over it. You can castle once, if neither piece has moved yet.',
    done: (m) => m.flag === 'castle',
    retry: 'Not a castle. Move the king two squares sideways.',
  },
  {
    fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
    text: 'Checkmate in one move: the black king is stuck behind its own pawns. Attack it where it can’t escape.',
    done: (_m, after) => after?.kind === 'checkmate',
    retry: 'Not mate yet. Look at the back row.',
  },
];

const DONE_KEY = 'chess-practice-done';
const SKIP_KEY = 'chess-practice-skip';

function read(storage: () => Storage, key: string): boolean {
  try {
    return storage().getItem(key) === '1';
  } catch {
    return false;
  }
}
function write(storage: () => Storage, key: string): void {
  try {
    storage().setItem(key, '1');
  } catch {
    /* fine: private mode */
  }
}

export const practiceDoneHere = () => read(() => localStorage, DONE_KEY);
export const practiceSkipped = () => read(() => sessionStorage, SKIP_KEY);
export const markPracticeDone = () => write(() => localStorage, DONE_KEY);
export const markPracticeSkipped = () => write(() => sessionStorage, SKIP_KEY);

const embedded = window.parent !== window;

/** Tell the website (when inside it). Messages are JSON text, like the other games. */
export function tellSite(message: { type: string }): void {
  if (embedded) window.parent.postMessage(JSON.stringify(message), location.origin);
}

/**
 * Ask the website whether this account has finished practice. Resolves false
 * when signed out, outside the site, or with no answer in 1.5 s.
 */
export function askSiteIfDone(): Promise<boolean> {
  if (!embedded) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (done: boolean) => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(done);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin) return;
      let data: unknown = e.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      const msg = data as { type?: string; done?: boolean } | null;
      if (msg?.type === 'practice-status') finish(!!msg.done);
    };
    const timer = setTimeout(() => finish(false), 1500);
    window.addEventListener('message', onMessage);
    tellSite({ type: 'practice-query' });
  });
}
