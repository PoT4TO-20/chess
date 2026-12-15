/// <reference types="node" />
// The shipped puzzles (public/puzzles, from scripts/make_puzzles.py) replay with
// our engine: every move legal, mates end in checkmate, ids unique, the index right.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type PuzzleRow, puzzleProblem } from '../scripts/check_puzzles';
import { puzzleGoal } from '../src/puzzles';

const dir = fileURLToPath(new URL('../public/puzzles', import.meta.url));
const files = readdirSync(dir).filter((f: string) => /^b\d\d\.json$/.test(f));
const bands = Object.fromEntries(files.map((f: string) => [Number(f.slice(1, 3)), JSON.parse(readFileSync(join(dir, f), 'utf8')) as PuzzleRow[]]));
const all = Object.values(bands).flat();

describe('puzzles', () => {
  it('has the puzzles the index says, each id once', () => {
    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
    expect(all.length).toBe(index.total);
    expect(all.length).toBeGreaterThan(1000);
    expect(new Set(all.map((r) => r[0])).size).toBe(all.length);
    for (const [band, rows] of Object.entries(bands)) expect(rows.length).toBe(index.bands[band]);
  });

  it('replays every puzzle with the engine', () => {
    const problems = all.map(puzzleProblem).filter(Boolean);
    expect(problems).toEqual([]);
  });

  it('tells you what to do in every puzzle', () => {
    const goals = new Set<string>();
    for (const [id, fen, moves, rating, themes] of all) {
      const t = themes ? themes.split(' ') : [];
      const goal = puzzleGoal({ id, fen, moves: moves.split(' '), rating, themes: t });
      goals.add(goal);
      if (t.includes('mate')) expect(goal, id).toMatch(/^Mate in \d$/);
    }
    expect([...goals].every((g) => /^(Mate in \d|Win material|Get a winning position|Save the game)$/.test(g))).toBe(true);
    expect(goals).toContain('Win material');
  });
});
