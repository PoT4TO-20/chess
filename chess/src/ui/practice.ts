// ─────────────────────────────────────────────────────────────────────────────
//  Progress: what's kept in this browser, and the messages with the website
//  the game is embedded in (the same ones Tetris and Minesweeper use):
//    game → site   {type: 'practice-query'}  {type: 'practice-done'}
//                  {type: 'xp', amount, counts?}
//                  {type: 'puzzles', ids, rating} newly completed puzzles, the puzzle rating
//                  {type: 'grades', id, counts} a reviewed game's id and your moves by grade (grades.ts)
//    site → game   {type: 'practice-status', done, lessons, xp, games, wins, puzzlesDone, puzzleRating}
//                  (also signedIn, and grades: the account's moves by grade, as below)
//                  {type: 'grades', grades, id?} the totals after a reviewed game was added
//                  {type: 'open-puzzles'} ("Open the puzzles" on the game page)
//  (lessons: the ids of the lessons chess once had, finished; their XP stays)
// ─────────────────────────────────────────────────────────────────────────────

const DONE_KEY = 'chess-practice-done'; // the old 4-step practice, or all Basics lessons (before puzzles)
const LESSONS_KEY = 'chess-lessons';
const XP_KEY = 'chess-xp'; // XP from finished games (lessons add theirs on top)
const GAMES_KEY = 'chess-online-games';
const WINS_KEY = 'chess-online-wins';
const WELCOMED_KEY = 'chess-welcomed';
const TIPS_KEY = 'chess-tips';

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function set(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* fine: private mode */
  }
}
function list(key: string): string[] {
  try {
    const v: unknown = JSON.parse(get(key) ?? '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

export const practiceDoneHere = () => get(DONE_KEY) === '1';
export const savedLessons = () => list(LESSONS_KEY);
export const saveLessons = (ids: Iterable<string>) => set(LESSONS_KEY, JSON.stringify([...ids].sort()));
const int = (key: string) => Math.max(0, Math.floor(Number(get(key)) || 0));
/** What the rank goals look at: XP from games, finished and won online games. */
export const savedProgress = () => ({ xp: int(XP_KEY), games: int(GAMES_KEY), wins: int(WINS_KEY) });
export const saveProgress = (p: { xp: number; games: number; wins: number }) => {
  set(XP_KEY, String(p.xp));
  set(GAMES_KEY, String(p.games));
  set(WINS_KEY, String(p.wins));
};
export const welcomedHere = () => get(WELCOMED_KEY) === '1';
export const markWelcomed = () => set(WELCOMED_KEY, '1');
export const savedTips = () => list(TIPS_KEY);
export const saveTips = (ids: Iterable<string>) => set(TIPS_KEY, JSON.stringify([...ids].sort()));

export const embedded = window.parent !== window;

/** Tell the website (when inside it). Messages are JSON text, like the other games. */
export function tellSite(message: { type: string; [k: string]: unknown }): void {
  if (embedded) window.parent.postMessage(JSON.stringify(message), location.origin);
}

export interface SiteProgress {
  done: boolean;
  lessons: string[];
  /** null: the site sent no XP (signed out) */
  xp: number | null;
  games: number;
  wins: number;
  /** Completed puzzle ids kept on the account. */
  puzzlesDone: string[];
  /** The account's puzzle rating (0: none yet). */
  puzzleRating: number;
}

const count = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));

export function readMessage(
  e: MessageEvent,
): { type?: string; done?: boolean; lessons?: unknown; xp?: unknown; games?: unknown; wins?: unknown; puzzlesDone?: unknown; puzzleRating?: unknown; signedIn?: unknown; grades?: unknown; id?: unknown } | null {
  if (e.origin !== location.origin) return null;
  let data: unknown = e.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  return data && typeof data === 'object' ? (data as { type?: string }) : null;
}

/**
 * Ask the website about this player's lessons. Resolves null when signed out,
 * outside the site, or with no answer in 1.5 s.
 */
export function askSite(): Promise<SiteProgress | null> {
  if (!embedded) return Promise.resolve(null);
  return new Promise((resolve) => {
    const finish = (answer: SiteProgress | null) => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(answer);
    };
    const onMessage = (e: MessageEvent) => {
      const msg = readMessage(e);
      if (msg?.type !== 'practice-status') return;
      finish({
        done: !!msg.done,
        lessons: Array.isArray(msg.lessons) ? msg.lessons.map(String) : [],
        xp: msg.xp === undefined ? null : count(msg.xp),
        games: count(msg.games),
        wins: count(msg.wins),
        puzzlesDone: Array.isArray(msg.puzzlesDone) ? msg.puzzlesDone.map(String) : [],
        puzzleRating: count(msg.puzzleRating),
      });
    };
    const timer = setTimeout(() => finish(null), 1500);
    window.addEventListener('message', onMessage);
    tellSite({ type: 'practice-query' });
  });
}

/** "Open the puzzles" from the game page: calls `run` on the message; true if the address asks for it (?puzzles). */
export function onOpenPuzzles(run: () => void): boolean {
  window.addEventListener('message', (e) => {
    const type = readMessage(e)?.type;
    if (type === 'open-puzzles' || type === 'open-lessons') run();
  });
  const q = new URLSearchParams(location.search);
  return q.has('puzzles') || q.has('lessons');
}
