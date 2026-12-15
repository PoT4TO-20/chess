import { describe, expect, it } from 'vitest';
import { arrowPoints, markColor, marksSvg, newMarks, toggleMark } from '../src/ui/marks';

// white at the bottom: a1 = square 0 is row 7, col 0
const cell = (sq: number) => ({ row: 7 - Math.floor(sq / 8), col: sq % 8 });
const sq = (n: string) => (Number(n[1]) - 1) * 8 + 'abcdefgh'.indexOf(n[0]);

describe('marks', () => {
  it('toggles squares and arrows, recolouring a repeat in another colour', () => {
    const m = newMarks();
    toggleMark(m, sq('e4'), sq('e4'), 'orange');
    expect(m.squares.get(sq('e4'))).toBe('orange');
    toggleMark(m, sq('e4'), sq('e4'), 'red');
    expect(m.squares.get(sq('e4'))).toBe('red');
    toggleMark(m, sq('e4'), sq('e4'), 'red');
    expect(m.squares.size).toBe(0);

    toggleMark(m, sq('e2'), sq('e4'), 'orange');
    toggleMark(m, sq('g1'), sq('f3'), 'green');
    expect(m.arrows).toHaveLength(2);
    toggleMark(m, sq('e2'), sq('e4'), 'blue');
    expect(m.arrows[0].color).toBe('blue');
    toggleMark(m, sq('e2'), sq('e4'), 'blue');
    expect(m.arrows.map((a) => a.to)).toEqual([sq('f3')]);
  });

  it('picks the colour from the keys held', () => {
    const k = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
    expect(markColor(k)).toBe('orange');
    expect(markColor({ ...k, shiftKey: true })).toBe('green');
    expect(markColor({ ...k, ctrlKey: true })).toBe('red');
    expect(markColor({ ...k, altKey: true })).toBe('blue');
  });

  it('draws straight arrows and L-shaped knight arrows', () => {
    expect(arrowPoints(sq('e2'), sq('e4'), cell)).toHaveLength(2);
    const knight = arrowPoints(sq('g1'), sq('f3'), cell);
    expect(knight).toHaveLength(3);
    expect(knight[1]).toEqual([6.5, 5.5]); // up from g1 to g3 first, then across to f3
    const flat = arrowPoints(sq('b1'), sq('d2'), cell);
    expect(flat[1]).toEqual([3.5, 7.5]); // across to d1 first, then up
  });

  it('renders one group per arrow plus the one being drawn', () => {
    const m = newMarks();
    toggleMark(m, sq('e2'), sq('e4'), 'orange');
    expect(marksSvg(m, cell).match(/<g /g)).toHaveLength(1);
    expect(marksSvg(m, cell, { from: sq('d2'), to: sq('d4'), color: 'red' }).match(/<g /g)).toHaveLength(2);
    expect(marksSvg(m, cell, { from: sq('d2'), to: sq('d2'), color: 'red' }).match(/<g /g)).toHaveLength(1);
  });
});
