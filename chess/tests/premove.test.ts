import { describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import type { Piece } from '../src/types';
import { premoveTargets, projectBoard } from '../src/ui/premove';
import { sq, sqName } from './helpers';

function boardOf(fen: string): (Piece | null)[] {
  const g = new Game(fen);
  return Array.from({ length: 64 }, (_, i) => g.pieceAt(i));
}

const targets = (fen: string, from: string) => premoveTargets(boardOf(fen), sq(from)).map(sqName).sort();

describe('projectBoard', () => {
  it('moves a piece', () => {
    const b = projectBoard(boardOf('4k3/8/8/8/8/8/8/4K1N1 w - - 0 1'), [{ from: sq('g1'), to: sq('f3') }]);
    expect(b[sq('f3')]).toEqual({ type: 'n', color: 'w' });
    expect(b[sq('g1')]).toBeNull();
  });

  it('captures whatever is on the target square', () => {
    const b = projectBoard(boardOf('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1'), [{ from: sq('e4'), to: sq('d5') }]);
    expect(b[sq('d5')]).toEqual({ type: 'p', color: 'w' });
    expect(b.filter((p) => p?.color === 'b' && p.type === 'p')).toHaveLength(0);
  });

  it('castling brings the rook across', () => {
    const b = projectBoard(boardOf('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'), [{ from: sq('e1'), to: sq('c1') }]);
    expect(b[sq('c1')]).toEqual({ type: 'k', color: 'w' });
    expect(b[sq('d1')]).toEqual({ type: 'r', color: 'w' });
    expect(b[sq('a1')]).toBeNull();
  });

  it('applies promotion', () => {
    const b = projectBoard(boardOf('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'), [{ from: sq('a7'), to: sq('a8'), promotion: 'n' }]);
    expect(b[sq('a8')]).toEqual({ type: 'n', color: 'w' });
  });

  it('applies a queue in order', () => {
    const b = projectBoard(boardOf('4k3/8/8/8/8/8/8/4K1N1 w - - 0 1'), [
      { from: sq('g1'), to: sq('f3') },
      { from: sq('f3'), to: sq('e5') },
    ]);
    expect(b[sq('e5')]).toEqual({ type: 'n', color: 'w' });
    expect(b[sq('f3')]).toBeNull();
  });
});

describe('premoveTargets', () => {
  it('a rook ignores blockers but not its own pieces', () => {
    // Rook a1, own pawn a3, enemy knight c1.
    const t = targets('4k3/8/8/8/8/P7/8/R1n1K3 w - - 0 1', 'a1');
    expect(t).toContain('a2');
    expect(t).not.toContain('a3'); // own piece
    expect(t).toContain('a8'); // past the blocker
    expect(t).toContain('c1'); // enemy piece
    expect(t).toContain('d1'); // past the enemy
    expect(t).not.toContain('e1'); // own king
  });

  it('a pawn on its start rank gets pushes and both diagonals', () => {
    expect(targets('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', 'e2')).toEqual(['d3', 'e3', 'e4', 'f3']);
    expect(targets('4k3/4p3/8/8/8/8/8/4K3 b - - 0 1', 'e7')).toEqual(['d6', 'e5', 'e6', 'f6']);
  });

  it('a knight in the corner has two targets', () => {
    expect(targets('4k3/8/8/8/8/8/8/N3K3 w - - 0 1', 'a1')).toEqual(['b3', 'c2']);
  });

  it('a king on its home square can premove castling', () => {
    const t = targets('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'e1');
    expect(t).toContain('c1');
    expect(t).toContain('g1');
  });
});
