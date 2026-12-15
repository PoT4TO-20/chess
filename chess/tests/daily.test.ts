import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Puzzle, PuzzleRow } from '../src/puzzles';
import { PIECE_SETS, setComplete } from '../src/ui/pieces';
import {
  DAILY_POOL,
  FAILED,
  LEVELS,
  SOLVED_LATER,
  SOLVED_ON_THE_DAY,
  dailyPuzzles,
  marksOf,
  monthGrid,
  readRecord,
  setMark,
  shiftDay,
  streak,
} from '../src/ui/daily';

const dir = fileURLToPath(new URL('../public/puzzles', import.meta.url));
const load = async (band: number): Promise<Puzzle[]> =>
  (JSON.parse(readFileSync(join(dir, `b${String(band).padStart(2, '0')}.json`), 'utf8')) as PuzzleRow[]).map(
    ([id, fen, moves, rating, themes]) => ({ id, fen, moves: moves.split(' '), rating, themes: themes.split(' ') }),
  );

describe('daily puzzles', () => {
  it('gives the same three for a day, each in its range, from the fixed part of the files', async () => {
    const a = await dailyPuzzles('2026-12-15', load);
    const b = await dailyPuzzles('2026-12-15', load);
    expect(a.map((p) => p.id)).toEqual(b.map((p) => p.id));
    for (const [i, p] of a.entries()) {
      expect(p.rating).toBeGreaterThanOrEqual(LEVELS[i].min);
      expect(p.rating).toBeLessThanOrEqual(LEVELS[i].max);
      const band = await load(Math.floor(p.rating / 100));
      expect(band.findIndex((q) => q.id === p.id)).toBeLessThan(DAILY_POOL);
    }
  });

  it('gives other puzzles on other days', async () => {
    const ids = new Set<string>();
    let day = '2026-12-15';
    for (let i = 0; i < 30; i++, day = shiftDay(day, 1)) for (const p of await dailyPuzzles(day, load)) ids.add(p.id);
    expect(ids.size).toBeGreaterThan(80); // 90 picks: nearly all different
  });

  it('keeps marks once set, and counts the streak from days solved on the day', () => {
    const r = readRecord('{}');
    expect(setMark(r, '2026-12-15', 0, SOLVED_ON_THE_DAY)).toBe(true);
    expect(setMark(r, '2026-12-16', 1, FAILED)).toBe(true);
    expect(setMark(r, '2026-12-16', 1, SOLVED_LATER)).toBe(false); // failed stays failed
    expect(marksOf(r, '2026-12-16')).toEqual([0, FAILED, 0]);
    expect(streak(r, '2026-12-16')).toBe(1); // today not solved yet: up to yesterday
    setMark(r, '2026-12-16', 2, SOLVED_ON_THE_DAY);
    expect(streak(r, '2026-12-16')).toBe(2);
    setMark(r, '2026-12-14', 0, SOLVED_LATER); // solved later: no streak
    expect(streak(r, '2026-12-16')).toBe(2);
    expect(streak(r, '2026-12-18')).toBe(0);
    expect(readRecord('nonsense')).toEqual({});
  });

  it('lays out a month from Monday', () => {
    const weeks = monthGrid('2026-12');
    expect(weeks[0].slice(0, 2)).toEqual([null, '2026-12-01']); // 1 Dec 2026 is a Tuesday
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
  });
});

describe('piece sets', () => {
  it('has all twelve pieces in every set', () => {
    for (const s of PIECE_SETS) expect(setComplete(s.id), s.id).toBe(true);
  });
});
