// ─────────────────────────────────────────────────────────────────────────────
//  Lesson progress: what's kept in this browser, and the messages with the
//  website the game is embedded in (the same ones Tetris and Minesweeper use):
//    game → site   {type: 'practice-query'}  {type: 'practice-done'} (Basics done)
//                  {type: 'lesson-done', id}  {type: 'level', level}
//    site → game   {type: 'practice-status', done, lessons, level}
//                  {type: 'open-lessons'} ("Open the lessons" on the game page)
// ─────────────────────────────────────────────────────────────────────────────

const DONE_KEY = 'chess-practice-done'; // the old 4-step practice, or all Basics lessons
const LESSONS_KEY = 'chess-lessons';
const LEVEL_KEY = 'chess-level';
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
export const markPracticeDone = () => set(DONE_KEY, '1');
export const savedLessons = () => list(LESSONS_KEY);
export const saveLessons = (ids: Iterable<string>) => set(LESSONS_KEY, JSON.stringify([...ids].sort()));
export const savedLevel = () => get(LEVEL_KEY);
export const saveLevel = (level: string) => set(LEVEL_KEY, level);
export const savedTips = () => list(TIPS_KEY);
export const saveTips = (ids: Iterable<string>) => set(TIPS_KEY, JSON.stringify([...ids].sort()));

const embedded = window.parent !== window;

/** Tell the website (when inside it). Messages are JSON text, like the other games. */
export function tellSite(message: { type: string; [k: string]: unknown }): void {
  if (embedded) window.parent.postMessage(JSON.stringify(message), location.origin);
}

export interface SiteProgress {
  done: boolean;
  lessons: string[];
  level: string | null;
}

function readMessage(e: MessageEvent): { type?: string; done?: boolean; lessons?: unknown; level?: unknown } | null {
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
        level: typeof msg.level === 'string' ? msg.level : null,
      });
    };
    const timer = setTimeout(() => finish(null), 1500);
    window.addEventListener('message', onMessage);
    tellSite({ type: 'practice-query' });
  });
}

/** "Open the lessons" from the game page: calls `run` on the message; true if the address asks for it (?lessons). */
export function onOpenLessons(run: () => void): boolean {
  window.addEventListener('message', (e) => {
    if (readMessage(e)?.type === 'open-lessons') run();
  });
  return new URLSearchParams(location.search).has('lessons');
}
