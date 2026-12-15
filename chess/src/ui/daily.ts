// ─────────────────────────────────────────────────────────────────────────────
//  Daily puzzles: three a day (Easy, Medium, Hard), the same for everyone.
//
//  They come from the puzzles already shipped (public/puzzles): the date seeds
//  the pick. Only the first DAILY_POOL rows of a band file count, because
//  make_puzzles.py --add only ever appends: so a day's puzzles never change.
//
//  Kept in this browser, as Tetris does (localStorage "chess-daily"):
//    {date: [easy, medium, hard]}: 0 not yet, 1 solved on the day,
//    3 solved on a later day, 2 failed (its solution was shown). A mark stays.
//  The streak: days in a row with a daily solved on the day, up to today
//  (or yesterday, if today's aren't solved yet).
// ─────────────────────────────────────────────────────────────────────────────

import type { PieceType } from '../types';
import type { Puzzle } from '../puzzles';

/** The first day with daily puzzles. */
export const DAILY_FIRST = '2026-12-15';
export const DAILY_POOL = 200;

export const LEVELS: { id: 'easy' | 'medium' | 'hard'; label: string; min: number; max: number; piece: PieceType }[] = [
  { id: 'easy', label: 'Easy', min: 800, max: 1199, piece: 'p' },
  { id: 'medium', label: 'Medium', min: 1400, max: 1799, piece: 'n' },
  { id: 'hard', label: 'Hard', min: 2000, max: 2399, piece: 'q' },
];

export type Mark = 0 | 1 | 2 | 3;
export const SOLVED_ON_THE_DAY: Mark = 1;
export const FAILED: Mark = 2;
export const SOLVED_LATER: Mark = 3;

// ── Days ("YYYY-MM-DD", the player's own calendar) ──
const pad = (n: number) => String(n).padStart(2, '0');
export const dayOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = (): string => dayOf(new Date());
const parse = (day: string): Date => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // noon: no daylight-saving surprises
};
export const shiftDay = (day: string, by: number): string => {
  const d = parse(day);
  d.setDate(d.getDate() + by);
  return dayOf(d);
};
export const dayLabel = (day: string): string =>
  parse(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

// ── Picking a day's puzzles ──
/** FNV-1a: a string → 32 bits, the same in every browser. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
/** mulberry32: a small seeded random generator. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The day's three puzzles (Easy, Medium, Hard). `load(band)` gives a band file's puzzles in file order. */
export async function dailyPuzzles(day: string, load: (band: number) => Promise<Puzzle[]>): Promise<Puzzle[]> {
  const out: Puzzle[] = [];
  for (const level of LEVELS) {
    const pool: Puzzle[] = [];
    for (let band = Math.floor(level.min / 100); band <= Math.floor(level.max / 100); band++) {
      pool.push(...(await load(band)).slice(0, DAILY_POOL).filter((p) => p.rating >= level.min && p.rating <= level.max));
    }
    pool.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const pick = rng(hash(`${day}:${level.id}`));
    out.push(pool[Math.floor(pick() * pool.length)]);
  }
  return out;
}

// ── What this player has done ──
const KEY = 'chess-daily';
export type DailyRecord = Record<string, Mark[]>;

export function readRecord(raw: string | null = safeGet()): DailyRecord {
  try {
    const d = JSON.parse(raw || '{}');
    return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  } catch {
    return {};
  }
}
function safeGet(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function marksOf(record: DailyRecord, day: string): Mark[] {
  const m = record[day];
  return Array.isArray(m) && m.length === 3 ? (m as Mark[]) : [0, 0, 0];
}

/** Set a mark (once set it stays: solved, or failed by showing its solution). True if it changed. */
export function setMark(record: DailyRecord, day: string, level: number, value: Mark): boolean {
  const m = [...marksOf(record, day)];
  if (m[level]) return false;
  m[level] = value;
  record[day] = m;
  try {
    localStorage.setItem(KEY, JSON.stringify(record));
  } catch {
    /* fine: it lasts until the page closes */
  }
  return true;
}

export function streak(record: DailyRecord, day: string): number {
  const solved = (d: string) => marksOf(record, d).includes(SOLVED_ON_THE_DAY);
  let d = solved(day) ? day : shiftDay(day, -1);
  let n = 0;
  while (solved(d) && n < 3650) {
    n++;
    d = shiftDay(d, -1);
  }
  return n;
}

/** A daily's XP: like any puzzle's on the day, half on a later day. */
export const dailyXp = (puzzleXp: number, onTheDay: boolean): number => (onTheDay ? puzzleXp : Math.floor(puzzleXp / 2));

/** A month for the calendar: its weeks (Monday first), each day null (outside the month) or "YYYY-MM-DD". */
export function monthGrid(month: string): (string | null)[][] {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1, 12);
  const days = new Date(y, m, 0, 12).getDate();
  const lead = (first.getDay() + 6) % 7;
  const cells: (string | null)[] = [...Array(lead).fill(null)];
  for (let d = 1; d <= days; d++) cells.push(`${y}-${pad(m)}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
