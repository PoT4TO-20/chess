import { describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import { moveToUci } from '../src/net/uci';
import { parseGame, toPgn, type ParsedGame } from '../src/pgn';
import { START_FEN, type Move } from '../src/types';

const good = (text: string): ParsedGame => {
  const g = parseGame(text);
  if (!g.ok) throw new Error(g.error);
  return g;
};
const ucis = (text: string) => good(text).moves.map(moveToUci).join(' ');
const error = (text: string) => {
  const g = parseGame(text);
  return g.ok ? 'no error' : g.error;
};
const from = (fen: string, moves: string) => `[FEN "${fen}"]\n\n${moves}`;

const CHESSCOM = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2024.05.01"]
[White "Ann_1"]
[Black "bob"]
[Result "1-0"]
[CurrentPosition "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4"]
[TimeControl "600"]
[Termination "Ann_1 won by resignation"]

1. e4 {[%clk 0:09:58.1]} 1... e5 {[%clk 0:09:55]} 2. Bc4 {[%clk 0:09:50]} 2... Nc6 {[%clk 0:09:40]} 3. Qh5 {[%clk 0:09:45]} 3... Nf6 {[%clk 0:09:20]} 1-0`;
const LICHESS = `[Event "Rated blitz game"]
[Site "https://lichess.org/abcdefgh"]
[White "Ann"]
[Black "Bob"]
[Result "0-1"]
[Variant "Standard"]
[Termination "Normal"]

1. f3?! { [%eval -0.5] [%clk 0:03:00] } { (0.00 → -0.50) Inaccuracy. } (1. e4 e5 (1... c5 { a (b } 2. Nf3) 2. Nf3) 1... e5 $1 2. g4?? Qh4# 0-1


[Event "Second"]
[White "X"]

1. d4 d5 *`;

describe('reading a pasted game', () => {
  it('chess.com PGN: clocks, names, how it ended', () => {
    const g = good(CHESSCOM);
    expect(g.moves.map(moveToUci).join(' ')).toBe('e2e4 e7e5 f1c4 b8c6 d1h5 g8f6');
    expect(g).toMatchObject({ names: { w: 'Ann_1', b: 'bob' }, result: 'Ann_1 won by resignation', score: '1-0', more: false, fen: START_FEN });
  });
  it('Lichess PGN: evals, comments, nested variations, and a second game after it', () => {
    const g = good(LICHESS);
    expect(g.moves.map(moveToUci).join(' ')).toBe('f2f3 e7e5 g2g4 d8h4');
    expect(g).toMatchObject({ result: 'Checkmate: Bob wins', score: '0-1', more: true });
  });
  it('moves by themselves, in any of the usual shapes', () => {
    const want = 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 e1g1';
    for (const text of [
      '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. O-O',
      '1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.0-0',
      'e4 e5 Nf3 Nc6 Bb5 a6 O-O',
      'e4, e5, Nf3, Nc6, Bb5, a6, O-O',
      '1\ne4\ne5\n2\nNf3\nNc6\n3\nBb5\na6\n4\nO-O',
      'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 e1g1',
      'e2-e4 e7-e5 Ng1-f3 Nb8-c6 Bf1-b5 a7-a6 o-o',
      '1. e4! e5 2. ♘f3 ♞c6 3. ♗b5 a6!? 4. O–O',
      '1. e4 0:05 e5 1.2s 2. Nf3 Nc6 3. Bb5 a6 4. O-O',
      '1… e4 e5 nf3 nc6 Bb5 a6 O-O',
    ]) expect(ucis(text), text).toBe(want);
    expect(good('e4 e5')).toMatchObject({ names: { w: 'White', b: 'Black' }, result: 'Unfinished game', score: '*' });
  });
  it('en passant, long castling and promotions', () => {
    expect(ucis('e4 a6 e5 d5 exd6 e.p.')).toBe('e2e4 a7a6 e4e5 d7d5 e5d6');
    expect(ucis('e4 a6 e5 d5 exd6e.p.')).toMatch(/e5d6$/);
    expect(ucis(from('r3k3/8/8/8/8/8/8/4K3 b q - 0 1', '1... O-O-O+'))).toBe('e8c8');
    const p = '3r3k/4P3/8/8/8/8/8/K7 w - - 0 1';
    for (const [text, uci] of [['e8=Q+', 'e7e8q'], ['e8N', 'e7e8n'], ['exd8=R+', 'e7d8r'], ['e8', 'e7e8q'], ['e7e8b', 'e7e8b'], ['e7d8', 'e7d8q'], ['e8(Q)', 'e7e8q']]) {
      expect(ucis(from(p, text)), text).toBe(uci);
    }
    expect(error(from(p, 'Ka2=Q'))).toMatch(/Couldn’t read/);
  });
  it('tells pieces apart by file, rank or both', () => {
    const fen = '7k/8/8/8/N7/8/8/K1N5 w - - 0 1';
    expect(ucis(from(fen, 'Nab2'))).toBe('a4b2');
    const rooks = 'R7/7k/8/8/8/8/6K1/R7 w - - 0 1';
    expect(ucis(from(rooks, 'R1a4'))).toBe('a1a4');
    expect(error(from(rooks, 'Ra4'))).toBe('Two pieces could play move 1 for White: Ra4.');
  });
  it('starts with Black, and says where it stops', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 7';
    expect(ucis(from(fen, '7... e5 8. Nf3'))).toBe('e7e5 g1f3');
    expect(error(from(fen, '7... e5 8. Nf3 Nf3'))).toBe('Couldn’t read move 8 for Black: Nf3');
    expect(error('1. e4 e5 2. Qxh9')).toBe('Couldn’t read move 2 for White: Qxh9');
    expect(error('1. f3 e5 2. g4 Qh4# 3. a3')).toMatch(/move 3 for White: a3/);
  });
  it('says what is wrong with the rest', () => {
    expect(error('  \n')).toMatch(/Paste a game/);
    expect(error('[White "Ann"]')).toMatch(/no moves/);
    expect(error('[Variant "Chess960"]\n1. e4')).toMatch(/Only standard chess/);
    expect(error(from('8/8/8/8/8/8/8/8 w - - 0 1', 'e4'))).toMatch(/start position/);
    expect(error(from('not a fen', 'e4'))).toMatch(/start position/);
    expect(error(from('4k3/8/8/8/8/8/8/4RK2 w - - 0 1', 'Re2'))).toMatch(/start position/);
    expect(error('Nf3 Nf6 Ng1 Ng8 '.repeat(151))).toMatch(/too long/);
    expect(error('x'.repeat(200_001))).toMatch(/too much/);
    expect(error('hello there')).toMatch(/Couldn’t read move 1 for White: hello/);
    expect(error('{ never closed')).toMatch(/no moves/);
    expect(error('((((')).toMatch(/no moves/);
  });
  it('a game can go on after a threefold repetition', () => {
    const g = good('Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8 e4 e5 1-0');
    expect(g.moves.length).toBe(10);
    expect(g.result).toBe('White wins');
  });
});

describe('writing a game', () => {
  it('reads back the same, names and quotes included', () => {
    const g = good(LICHESS);
    g.names = { w: 'A "B" \\ C', b: 'Bob' };
    const back = good(toPgn(g));
    expect(back.names).toEqual(g.names);
    expect(back.moves).toEqual(g.moves);
    expect(toPgn(g)).toMatch(/1\. f3 e5 2\. g4 Qh4# 0-1\n$/);
  });
  it('keeps a score that isn’t on the board, and a start with Black', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 7';
    const g = good(from(fen, '7... e5 8. Nf3'));
    const text = toPgn({ ...g, score: '0-1' });
    expect(text).toMatch(/7\.\.\. e5 8\. Nf3 0-1/);
    expect(good(text)).toMatchObject({ fen, score: '0-1', result: 'Black wins' });
  });
  it('random games survive the round trip', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let n = 0; n < 25; n++) {
      const g = new Game();
      const moves: Move[] = [];
      for (let i = 0; i < 160; i++) {
        const legal = g.legalMoves();
        if (!legal.length) break;
        const m = legal[rnd(legal.length)];
        g.makeMove(m);
        moves.push(m);
      }
      const want = moves.map(moveToUci).join(' ');
      const text = toPgn({ fen: START_FEN, moves, names: { w: 'White', b: 'Black' } });
      expect(ucis(text)).toBe(want);
      expect(ucis(want)).toBe(want);
      expect(Math.max(...text.split('\n').map((l) => l.length))).toBeLessThanOrEqual(80);
    }
  });
});
