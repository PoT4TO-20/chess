// Run with `npm test` (once) or `npm run test:watch` (re-runs as you save).
// The tests are grouped by the steps in the guide. Early on, later groups will
// fail with "Not implemented yet": that's expected.

import { describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import { divide, perft, play, snapshot, sq, uci } from './helpers';

// ── Step 2 ──────────────────────────────────────────────────────────────────
describe('Step 2: FEN parsing', () => {
  it('sets up the starting position', () => {
    const g = new Game();
    expect(g.pieceAt(sq('e1'))).toEqual({ type: 'k', color: 'w' });
    expect(g.pieceAt(sq('d8'))).toEqual({ type: 'q', color: 'b' });
    expect(g.pieceAt(sq('a2'))).toEqual({ type: 'p', color: 'w' });
    expect(g.pieceAt(sq('h7'))).toEqual({ type: 'p', color: 'b' });
    expect(g.pieceAt(sq('e4'))).toBeNull();
    expect(g.turn()).toBe('w');
  });

  it('reads a custom position and side to move', () => {
    const g = new Game('8/8/8/4k3/8/8/8/R3K3 b Q - 0 1');
    expect(g.pieceAt(sq('e5'))).toEqual({ type: 'k', color: 'b' });
    expect(g.pieceAt(sq('a1'))).toEqual({ type: 'r', color: 'w' });
    expect(g.pieceAt(sq('e1'))).toEqual({ type: 'k', color: 'w' });
    expect(g.turn()).toBe('b');
  });
});

// ── Step 3 ──────────────────────────────────────────────────────────────────
describe('Step 3: move generation', () => {
  it('generates 20 moves from the start', () => {
    expect(new Game().legalMoves()).toHaveLength(20);
  });

  it('marks double pawn pushes', () => {
    const e4 = new Game().legalMoves().find((m) => uci(m) === 'e2e4');
    expect(e4?.flag).toBe('double-push');
  });

  it('generates all four promotions', () => {
    const g = new Game('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    const promos = g.legalMoves().filter((m) => m.from === sq('a7'));
    expect(promos.map((m) => m.promotion).sort()).toEqual(['b', 'n', 'q', 'r']);
  });

  it('generates en passant', () => {
    const g = new Game('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
    const ep = g.legalMoves().find((m) => uci(m) === 'e5d6');
    expect(ep).toMatchObject({ flag: 'en-passant', captured: 'p' });
  });

  it('generates castling both ways when allowed', () => {
    const g = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const castles = g.legalMoves().filter((m) => m.flag === 'castle').map(uci).sort();
    expect(castles).toEqual(['e1c1', 'e1g1']);
  });
});

// ── Steps 4 & 5 ─────────────────────────────────────────────────────────────
describe('Steps 4–5: makeMove and undo', () => {
  it('moves a piece and switches turn', () => {
    const g = new Game();
    play(g, 'g1f3');
    expect(g.pieceAt(sq('f3'))).toEqual({ type: 'n', color: 'w' });
    expect(g.pieceAt(sq('g1'))).toBeNull();
    expect(g.turn()).toBe('b');
    expect(g.history()).toHaveLength(1);
  });

  it('en passant removes the captured pawn', () => {
    const g = new Game('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
    play(g, 'e5d6');
    expect(g.pieceAt(sq('d6'))).toEqual({ type: 'p', color: 'w' });
    expect(g.pieceAt(sq('d5'))).toBeNull();
  });

  it('castling moves the rook too', () => {
    const g = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    play(g, 'e1g1');
    expect(g.pieceAt(sq('g1'))).toEqual({ type: 'k', color: 'w' });
    expect(g.pieceAt(sq('f1'))).toEqual({ type: 'r', color: 'w' });
    expect(g.pieceAt(sq('h1'))).toBeNull();
  });

  it('promotion replaces the pawn', () => {
    const g = new Game('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    play(g, 'a7a8n');
    expect(g.pieceAt(sq('a8'))).toEqual({ type: 'n', color: 'w' });
  });

  it('a pawn double push enables en passant for the reply', () => {
    const g = new Game('4k3/8/8/8/3p4/8/4P3/4K3 w - - 0 1');
    play(g, 'e2e4');
    expect(g.legalMoves().some((m) => uci(m) === 'd4e3' && m.flag === 'en-passant')).toBe(true);
  });

  it('moving a rook loses that castling right', () => {
    const g = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    play(g, 'h1h2', 'a8a7', 'h2h1', 'a7a8');
    const castles = g.legalMoves().filter((m) => m.flag === 'castle').map(uci);
    expect(castles).toEqual(['e1c1']);
  });

  it('undo restores everything exactly', () => {
    const g = new Game('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
    const before = snapshot(g);
    for (const m of g.legalMoves()) {
      g.makeMove(m);
      g.undo();
      expect(snapshot(g), `after make+undo of ${uci(m)}`).toBe(before);
    }
  });
});

// ── Steps 6 & 7 ─────────────────────────────────────────────────────────────
describe('Steps 6–7: legality', () => {
  it('a pinned piece cannot move', () => {
    const g = new Game('4k3/4r3/8/8/8/8/4N3/4K3 w - - 0 1');
    expect(g.legalMoves().filter((m) => m.from === sq('e2'))).toHaveLength(0);
  });

  it('the king cannot step into check', () => {
    const g = new Game('4k3/8/8/8/8/8/3r4/4K3 w - - 0 1');
    const kingTargets = g.legalMoves().map(uci).sort();
    expect(kingTargets).toEqual(['e1d2', 'e1f1']);
  });

  it('cannot castle through an attacked square', () => {
    const g = new Game('4kr2/8/8/8/8/8/8/4K2R w K - 0 1');
    expect(g.legalMoves().some((m) => m.flag === 'castle')).toBe(false);
  });

  it('cannot castle out of check', () => {
    const g = new Game('4r1k1/8/8/8/8/8/8/4K2R w K - 0 1');
    expect(g.legalMoves().some((m) => m.flag === 'castle')).toBe(false);
  });
});

// ── Step 9: perft ───────────────────────────────────────────────────────────
// Positions & numbers from https://www.chessprogramming.org/Perft_Results
const PERFT: { name: string; fen?: string; counts: number[] }[] = [
  { name: 'start position', counts: [20, 400, 8902, 197281] },
  {
    name: 'Kiwipete (castling, en passant, promotions, pins)',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    counts: [48, 2039, 97862],
  },
  { name: 'position 3 (en passant edge cases)', fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', counts: [14, 191, 2812, 43238] },
  {
    name: 'position 4 (promotions + checks)',
    fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    counts: [6, 264, 9467],
  },
  {
    name: 'position 5',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    counts: [44, 1486, 62379],
  },
];

describe('Step 9: perft', () => {
  for (const { name, fen, counts } of PERFT) {
    counts.forEach((expected, i) => {
      const depth = i + 1;
      it(`${name}, depth ${depth} = ${expected}`, () => {
        const g = new Game(fen);
        const got = perft(g, depth);
        if (got !== expected) {
          // Print a per-move breakdown so you can compare against a reference engine.
          console.log(`\n${name} depth ${depth}: expected ${expected}, got ${got}\n${divide(new Game(fen), depth)}`);
        }
        expect(got).toBe(expected);
      }, 60_000);
    });
  }
});

// ── Step 8 ──────────────────────────────────────────────────────────────────
describe('Step 8: game status', () => {
  it('is playing at the start', () => {
    expect(new Game().status()).toEqual({ kind: 'playing', inCheck: false });
  });

  it('detects check', () => {
    expect(new Game('4k3/8/8/8/8/8/8/4R1K1 b - - 0 1').status()).toEqual({ kind: 'playing', inCheck: true });
  });

  it("detects checkmate (fool's mate)", () => {
    const g = new Game();
    play(g, 'f2f3', 'e7e5', 'g2g4', 'd8h4');
    expect(g.status()).toEqual({ kind: 'checkmate', winner: 'b' });
  });

  it('detects stalemate', () => {
    expect(new Game('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').status()).toEqual({ kind: 'stalemate' });
  });

  it('detects insufficient material', () => {
    const draw = { kind: 'draw', reason: 'insufficient-material' };
    expect(new Game('8/8/4k3/8/8/4K3/8/8 w - - 0 1').status()).toEqual(draw); // K v K
    expect(new Game('8/8/4k3/8/8/4KN2/8/8 w - - 0 1').status()).toEqual(draw); // K+N v K
    expect(new Game('8/8/4k3/8/8/4KB2/8/8 b - - 0 1').status()).toEqual(draw); // K+B v K
    expect(new Game('8/8/4k3/8/8/4KR2/8/8 w - - 0 1').status().kind).toBe('playing'); // K+R v K
  });

  it('detects the fifty-move rule', () => {
    expect(new Game('8/8/4k3/8/8/4KR2/8/8 w - - 100 80').status()).toEqual({ kind: 'draw', reason: 'fifty-move' });
  });

  it('detects threefold repetition', () => {
    const g = new Game();
    play(g, 'g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1');
    expect(g.status().kind).toBe('playing');
    play(g, 'f6g8'); // start position for the third time
    expect(g.status()).toEqual({ kind: 'draw', reason: 'threefold-repetition' });
  });
});
