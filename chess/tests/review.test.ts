import { describe, expect, it } from 'vitest';
import { GRADE_ORDER, MATE, comment, gradeMove, mateIn, moveAccuracy, sideAccuracy, summary, winChance, type PositionEval } from '../src/review';

const pos = (best: number, second: number | null = null, bestUci = 'e2e4', bestTakes: PositionEval['bestTakes'] = null): PositionEval =>
  ({ best, second, bestUci, bestTakes });
const facts = (uci = 'e2e4', captured: 'p' | 'n' | 'b' | 'r' | 'q' | null = null, legal = 20) => ({ color: 'w' as const, uci, captured, legal });

describe('win chance and accuracy', () => {
  it('is 50 at equality, near 100 for a big lead, 0/100 for mate', () => {
    expect(winChance(0)).toBeCloseTo(50);
    expect(winChance(800)).toBeGreaterThan(90);
    expect(winChance(-800)).toBeLessThan(10);
    expect(winChance(MATE - 3)).toBe(100);
    expect(winChance(-(MATE - 3))).toBe(0);
  });
  it('gives 100% for no loss and less for bigger losses', () => {
    expect(moveAccuracy(0)).toBeCloseTo(100, 0);
    expect(moveAccuracy(10)).toBeLessThan(moveAccuracy(2));
    expect(moveAccuracy(100)).toBe(0);
  });
  it('reads mates', () => {
    expect(mateIn(MATE - 2)).toBe(2);
    expect(mateIn(-(MATE - 3))).toBe(-3);
    expect(mateIn(500)).toBeNull();
  });
});

describe('grading', () => {
  it('the engine move is best', () => {
    // equal before; after it the opponent (to move) is still equal
    expect(gradeMove(pos(20), pos(-20), facts(), null).grade).toBe('best');
  });
  it('small, medium and big losses', () => {
    expect(gradeMove(pos(20), pos(10), facts('d2d4'), null).grade).toBe('excellent');
    expect(gradeMove(pos(0), pos(50), facts('d2d4'), null).grade).toBe('good');
    expect(gradeMove(pos(0), pos(150), facts('d2d4'), null).grade).toBe('inaccuracy');
    expect(gradeMove(pos(0), pos(300), facts('d2d4'), null).grade).toBe('mistake');
    expect(gradeMove(pos(0), pos(900), facts('d2d4'), null).grade).toBe('blunder');
  });
  it('a missed chance after the opponent slipped', () => {
    expect(gradeMove(pos(400), pos(-150), facts('d2d4'), 'blunder').grade).toBe('miss');
    expect(gradeMove(pos(400), pos(-150), facts('d2d4'), 'best').grade).not.toBe('miss');
  });
  it('the only legal move is forced', () => {
    expect(gradeMove(pos(0), pos(900), facts('d2d4', null, 1), null).grade).toBe('forced');
  });
  it('a sound sacrifice is brilliant', () => {
    // best move; the best reply takes a rook (nothing was taken), and the mover stays better
    expect(gradeMove(pos(150), pos(-150, null, 'a1a2', 'r'), facts(), null).grade).toBe('brilliant');
    // ...but not when the position was already completely won
    expect(gradeMove(pos(MATE - 5), pos(-(MATE - 4), null, 'a1a2', 'r'), facts(), null).grade).not.toBe('brilliant');
  });
  it('the only good move is great', () => {
    expect(gradeMove(pos(0, -600), pos(0), facts(), null).grade).toBe('great');
  });
  it('a side\'s accuracy leaves forced moves out', () => {
    const good = gradeMove(pos(0), pos(0), facts(), null);
    const forced = gradeMove(pos(0), pos(900), facts('d2d4', null, 1), null);
    expect(sideAccuracy([good, forced])).toBeCloseTo(good.accuracy);
    expect(sideAccuracy([forced])).toBeNull();
  });
});

describe('Potato Larper', () => {
  const base = { san: 'Nf3', bestSan: 'e4', who: 'White', mates: false, mateAfter: null, mateMissed: null, hangs: null, castles: false, promotes: false, ply: 4 };
  it('says something for every grade, with the moves filled in', () => {
    for (const grade of GRADE_ORDER) {
      const text = comment({ ...base, grade });
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toMatch(/\{\w+\}/);
    }
    expect(comment({ ...base, grade: 'blunder' })).toMatch(/Nf3/);
  });
  it('mentions mates and hanging pieces', () => {
    expect(comment({ ...base, grade: 'blunder', mateMissed: 2 })).toMatch(/mate in 2/);
    expect(comment({ ...base, grade: 'blunder', mateAfter: -1 })).toMatch(/mate in 1/);
    expect(comment({ ...base, grade: 'blunder', hangs: 'q' })).toMatch(/queen hanging/);
    expect(comment({ ...base, grade: 'best', san: 'Qh7#', mates: true })).toMatch(/Qh7/);
  });
  it('sums up a game', () => {
    const zero = Object.fromEntries(GRADE_ORDER.map((g) => [g, 0])) as Record<(typeof GRADE_ORDER)[number], number>;
    const text = summary({ w: 'You', b: 'Pebble' }, { w: 91.2, b: 60 }, { w: { ...zero, brilliant: 1 }, b: zero }, 'Checkmate: You win!');
    expect(text).toMatch(/91\.2%/);
    expect(text).toMatch(/brilliant/);
    expect(text).toMatch(/You played the cleaner game/);
  });
});
