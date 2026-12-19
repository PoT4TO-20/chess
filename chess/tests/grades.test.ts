import { describe, expect, it } from 'vitest';
import { GRADE_ORDER } from '../src/review';
import { type SavedGame, sideOf } from '../src/ui/history';

// grades.ts looks at `window` as it loads
(globalThis as { window?: unknown }).window ??= { parent: null };
const { gameHash, readTotals } = await import('../src/ui/grades');

const game = (over: Partial<SavedGame>): SavedGame => ({
  id: 'x', at: 0, kind: 'bot', fen: '', moves: [], names: { w: 'You', b: 'Pebble' }, result: '', flipped: false, ...over,
});

describe('whose moves count', () => {
  it('your side, in bot and online games', () => {
    expect(sideOf(game({ you: 'b' }))).toBe('b');
    expect(sideOf(game({ kind: 'online', you: 'w' }))).toBe('w');
  });
  it('nobody in pass and play, pasted and watched games', () => {
    expect(sideOf(game({ kind: 'local', you: 'w' }))).toBeNull();
    expect(sideOf(game({ kind: 'pasted', you: 'w' }))).toBeNull();
    expect(sideOf(game({ kind: 'online' }))).toBeNull();
  });
  it('bot games kept before the side was: the one called You', () => {
    expect(sideOf(game({}))).toBe('w');
    expect(sideOf(game({ names: { w: 'Pebble', b: 'You' } }))).toBe('b');
    expect(sideOf(game({ names: { w: 'You', b: 'You' } }))).toBeNull();
  });
});

describe('what goes to and comes from the account', () => {
  it('ids are 16 hex digits, the same each time, different per game', () => {
    const ids = Array.from({ length: 20000 }, (_, i) => gameHash(`start|e2e4 e7e5 ${i}`));
    expect(ids.every((id) => /^[0-9a-f]{16}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(gameHash('abc')).toBe(gameHash('abc'));
  });
  it('totals: every grade, whole numbers, or none', () => {
    expect(readTotals(null)).toBeNull();
    const t = readTotals({ games: 2, brilliant: 3, good: -4, blunder: 'x' })!;
    expect(t).toMatchObject({ games: 2, brilliant: 3, good: 0, blunder: 0 });
    expect(Object.keys(t).sort()).toEqual([...GRADE_ORDER, 'games'].sort());
  });
});
