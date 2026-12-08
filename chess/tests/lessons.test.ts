import { describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import { moveToUci } from '../src/net/uci';
import { LESSONS, type LessonStep, type Verdict, blackReply, judge, spoiled } from '../src/ui/lessons';

/** Play a step's "Show me" line the way the page does; returns the last verdict. */
function playDemo(step: LessonStep): { verdict: Verdict; used: number } {
  const g = new Game(step.fen);
  const stars = new Set(step.check.kind === 'stars' ? step.check.stars : []);
  let verdict: Verdict = { kind: 'go-on' };
  let n = 0;
  for (const text of step.demo) {
    const move = g.legalMoves().find((m) => moveToUci(m) === text);
    if (!move) throw new Error(`${text} isn't legal in ${step.fen} after ${n} moves`);
    g.makeMove(move);
    n++;
    verdict = judge(step, move, g.status(), g, n, stars, step.check.kind === 'premove' && n === 2);
    if (verdict.kind !== 'go-on') break;
    const reply = blackReply(step, g, n);
    if (!reply) throw new Error(`Black has no move in ${step.fen} after ${n} moves`);
    expect(spoiled(step, reply)).toBeNull();
    g.makeMove(reply);
  }
  return { verdict, used: n };
}

describe('lessons', () => {
  it('have unique ids and the three tiers', () => {
    const ids = LESSONS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(LESSONS.map((l) => l.tier))).toEqual(new Set(['basics', 'smarter', 'advanced']));
  });

  for (const lesson of LESSONS) {
    lesson.steps.forEach((step, i) => {
      it(`${lesson.id} step ${i + 1}: the position loads and Show me does the step`, () => {
        expect(() => new Game(step.fen)).not.toThrow();
        expect(new Game(step.fen).turn()).toBe('w');
        expect(step.demo.length).toBeGreaterThan(0);
        const { verdict, used } = playDemo(step);
        expect(verdict).toEqual({ kind: 'done' });
        expect(used).toBe(step.demo.length);
      });
    });
  }

  it('a wrong move fails a one-move step', () => {
    const step = LESSONS.find((l) => l.id === 'check')!.steps[1]; // block the check
    const g = new Game(step.fen);
    const kingMove = g.legalMoves().find((m) => m.piece === 'k')!;
    g.makeMove(kingMove);
    expect(judge(step, kingMove, g.status(), g, 1, new Set()).kind).toBe('fail');
  });

  it('stalemate fails a mate step', () => {
    const step = LESSONS.find((l) => l.id === 'draws')!.steps[0];
    const g = new Game(step.fen);
    const stalemating = g.legalMoves().find((m) => moveToUci(m) === 'f1f7')!;
    g.makeMove(stalemating);
    expect(g.status().kind).toBe('stalemate');
    expect(judge(step, stalemating, g.status(), g, 1, new Set()).kind).toBe('fail');
  });
});
