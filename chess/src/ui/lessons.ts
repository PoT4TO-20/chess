// ─────────────────────────────────────────────────────────────────────────────
//  Lessons: the chess tutorials, in three tiers, plus the rules that run them
//  (no page code here, so tests can play every lesson: tests/lessons.test.ts).
//  The UI (ui/main.ts) shows them with the coach (ui/coach.ts). The ids must
//  match the website's list (demo-site src/lessons.js).
//
//  Every lesson is played as White. A step starts from its own position (FEN)
//  and has a goal:
//    move    one move that does what the step asks (`ok`)
//    stars   collect every star: move the piece onto each starred square
//    mate    checkmate within `within` moves
//    line    play exactly these moves (Black answers in between)
//    premove play a move, then queue the next one while Black is thinking
//    stalemate  reach stalemate within `within` moves: Black stuck after your
//               move, or you stuck after Black's answer (saving a lost game)
//  Black answers with `replies` (UCI moves, one per White move) when given,
//  otherwise by a simple rule (see blackReply).
// ─────────────────────────────────────────────────────────────────────────────

import type { ChessGame, GameStatus, Move, PieceType, Square } from '../types';
import { moveToUci } from '../net/uci';

const FILES = 'abcdefgh';

/** "e4" → 28 */
export const sq = (name: string): Square => (Number(name[1]) - 1) * 8 + FILES.indexOf(name[0]);

export type Goal =
  | { kind: 'move'; ok: (move: Move, after: GameStatus | null, game: ChessGame) => boolean }
  | { kind: 'stars'; stars: string[] }
  | { kind: 'mate'; within: number }
  | { kind: 'line'; moves: string[] }
  | { kind: 'premove'; first: string }
  | { kind: 'stalemate'; within: number };

export interface LessonStep {
  fen: string;
  /** What to do; may hold simple HTML (<b>). */
  goal: string;
  why?: string;
  check: Goal;
  /** Said after a move that doesn't do it (the step then starts again). */
  retry: string;
  /** "Show me": White's moves, in UCI. */
  demo: string[];
  /** Black's answers, one per White move (UCI); without them Black uses `black`. */
  replies?: string[];
  /** How Black answers when there's no scripted reply: run from the king ('flee', the default) or stay near its corner ('stay'). */
  black?: 'flee' | 'stay';
  /** Squares to ring while the step is on. */
  focus?: string[];
}

export interface Lesson {
  id: string;
  tier: 'basics' | 'smarter' | 'advanced';
  title: string;
  steps: LessonStep[];
}

export const TIERS: [Lesson['tier'], string, string][] = [
  ['basics', 'Basics', 'How the pieces move and the rules. Start here if you’re new.'],
  ['smarter', 'Play smarter', 'The ideas good players use every game.'],
  ['advanced', 'Advanced', 'Finishing a won game, and playing online.'],
];

// Stars lessons keep a locked pair of pawns on a6/a7 so a lone piece against
// a lone king isn't a draw by "insufficient material".
const stars = (pieces: string): string => `7k/p7/P7/8/8/8/8/${pieces} w - - 0 1`;
const STARS_WHY = 'Collect them in as few moves as you can. Black just shuffles its king.';

export const LESSONS: Lesson[] = [
  // ── Basics ──
  {
    id: 'moves',
    tier: 'basics',
    title: 'How the pieces move',
    steps: [
      {
        fen: stars('R3K3'),
        goal: 'The <b>rook</b> moves in straight lines, any distance: up, down, left or right. Move it onto both stars.',
        why: STARS_WHY,
        check: { kind: 'stars', stars: ['a5', 'e5'] },
        retry: 'Try again.',
        demo: ['a1a5', 'a5e5'],
        black: 'stay',
      },
      {
        fen: stars('2B1K3'),
        goal: 'The <b>bishop</b> moves diagonally, any distance. It stays on squares of one colour all game. Collect the stars.',
        why: STARS_WHY,
        check: { kind: 'stars', stars: ['f4', 'd6'] },
        retry: 'Try again.',
        demo: ['c1f4', 'f4d6'],
        black: 'stay',
      },
      {
        fen: stars('1N2K3'),
        goal: 'The <b>knight</b> jumps in an L: two squares one way, then one to the side. It’s the only piece that can jump over others. Collect the stars.',
        why: STARS_WHY,
        check: { kind: 'stars', stars: ['c3', 'd5'] },
        retry: 'Try again.',
        demo: ['b1c3', 'c3d5'],
        black: 'stay',
      },
      {
        fen: stars('3QK3'),
        goal: 'The <b>queen</b> moves like a rook and a bishop together: straight or diagonal, any distance. Collect the stars.',
        why: 'The queen is the strongest piece. Keep it safe!',
        check: { kind: 'stars', stars: ['d6', 'a3'] },
        retry: 'Try again.',
        demo: ['d1d6', 'd6a3'],
        black: 'stay',
      },
      {
        fen: stars('4K3'),
        goal: 'The <b>king</b> moves one square in any direction. Collect the stars.',
        why: 'The king is slow but it’s the piece the whole game is about: lose it and you lose.',
        check: { kind: 'stars', stars: ['d2', 'd3'] },
        retry: 'Try again.',
        demo: ['e1d2', 'd2d3'],
        black: 'stay',
      },
      {
        fen: '7k/p7/P7/8/8/8/4P3/4K3 w - - 0 1',
        goal: 'The <b>pawn</b> moves one square forward, or two on its very first move. Collect the stars.',
        why: 'Pawns capture differently: one square diagonally forward. You’ll see that soon.',
        check: { kind: 'stars', stars: ['e4', 'e5'] },
        retry: 'Try again.',
        demo: ['e2e4', 'e4e5'],
        black: 'stay',
      },
    ],
  },
  {
    id: 'check',
    tier: 'basics',
    title: 'Check & getting out of it',
    steps: [
      {
        fen: '4r2k/8/8/8/8/8/3P1P2/4K3 w - - 0 1',
        goal: 'The black rook attacks your king: that’s <b>check</b>. You must get out of it. Move your king out of the rook’s line.',
        why: 'You may never leave your king in check, or move into one.',
        check: { kind: 'move', ok: (m) => m.piece === 'k' },
        retry: 'Move the king.',
        demo: ['e1f1'],
        focus: ['e8'],
      },
      {
        fen: '4r2k/8/8/8/8/8/3P1P2/3BK3 w - - 0 1',
        goal: 'Check again. This time <b>block</b> it: put a piece between the rook and your king.',
        why: 'There are three ways out of check: move the king, block, or capture the attacker.',
        check: { kind: 'move', ok: (m) => m.piece !== 'k' && !m.captured },
        retry: 'That gets out of check too, but this time block it with your bishop.',
        demo: ['d1e2'],
        focus: ['e8'],
      },
      {
        fen: '7k/8/8/8/8/5N2/3P1P2/4K1r1 w - - 0 1',
        goal: 'Check from the rook on g1. <b>Capture</b> it!',
        why: 'Capturing the attacker is often the best way out: it wins material too.',
        check: { kind: 'move', ok: (m) => !!m.captured },
        retry: 'That escapes, but you could capture the rook instead. Which piece reaches g1?',
        demo: ['f3g1'],
        focus: ['g1'],
      },
    ],
  },
  {
    id: 'mate',
    tier: 'basics',
    title: 'Checkmate',
    steps: [
      {
        fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
        goal: '<b>Checkmate</b> is check with no way out: it wins the game. The black king is stuck behind its own pawns. Mate it in one move.',
        why: 'This is the “back-rank mate”. Watch out for it with your own king too!',
        check: { kind: 'mate', within: 1 },
        retry: 'Not mate. Look at the back row.',
        demo: ['a1a8'],
      },
      {
        fen: 'k7/8/1K6/8/8/8/7Q/8 w - - 0 1',
        goal: 'Mate in one with the queen. Your king covers some escape squares for you.',
        why: 'King and queen together: the queen gives check, the king guards the escape squares.',
        check: { kind: 'mate', within: 1 },
        retry: 'Not mate. Where can the black king still go?',
        demo: ['h2h8'],
      },
    ],
  },
  {
    id: 'castle',
    tier: 'basics',
    title: 'Castling',
    steps: [
      {
        fen: '4k3/8/8/8/8/8/PPP2PPP/R3K2R w KQ - 0 1',
        goal: '<b>Castle</b>: move the king two squares toward a rook, and the rook jumps over it. Drag the king two squares sideways.',
        why: 'Castling tucks your king behind pawns and brings a rook into the game, in one move.',
        check: { kind: 'move', ok: (m) => m.flag === 'castle' },
        retry: 'Not a castle. Move the king two squares sideways.',
        demo: ['e1g1'],
      },
      {
        fen: '4kr2/8/8/8/8/8/PPP3PP/R3K2R w KQ - 0 1',
        goal: 'The black rook guards f1. Your king can’t castle through an attacked square, so one side is closed. Castle the other way.',
        why: 'You also can’t castle out of check, or once the king or that rook has moved.',
        check: { kind: 'move', ok: (m) => m.flag === 'castle' },
        retry: 'Not a castle. Try the queen’s side.',
        demo: ['e1c1'],
        focus: ['f8'],
      },
    ],
  },
  {
    id: 'enpassant',
    tier: 'basics',
    title: 'En passant',
    steps: [
      {
        fen: '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1',
        goal: 'Black’s pawn just jumped two squares, past your pawn. Right now (and only now) you can take it <b>en passant</b>: move diagonally behind it, to d6.',
        why: 'It stops a pawn sneaking past yours with its double step.',
        check: { kind: 'move', ok: (m) => m.flag === 'en-passant' },
        retry: 'Move your pawn diagonally to d6.',
        demo: ['e5d6'],
        focus: ['d5'],
      },
    ],
  },
  {
    id: 'promotion',
    tier: 'basics',
    title: 'Promotion',
    steps: [
      {
        fen: '8/1P5k/8/8/8/8/8/4K3 w - - 0 1',
        goal: 'A pawn that reaches the far side becomes any piece you like. Push it to b8 and pick a <b>queen</b>.',
        why: 'That’s why pawns near the end of the board are so dangerous.',
        check: { kind: 'move', ok: (m) => m.promotion === 'q' },
        retry: 'Pick the queen: it’s the strongest.',
        demo: ['b7b8q'],
      },
    ],
  },
  {
    id: 'draws',
    tier: 'basics',
    title: 'Stalemate & draws',
    steps: [
      {
        fen: '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1',
        goal: 'The black king can only go to g8. Take that square away <b>without</b> giving check: Black then has no legal move but isn’t in check. That’s <b>stalemate</b>. Make one, to see it.',
        why: 'Stalemate is a draw, however far ahead you are. Remember the picture: a king with no moves, and no check.',
        check: { kind: 'stalemate', within: 1 },
        retry: 'Black can still move. Guard g8 with the queen, without checking the king.',
        demo: ['f1f7'],
        focus: ['g8'],
      },
      {
        fen: '7k/5K2/8/6Q1/8/8/8/8 w - - 0 1',
        goal: 'Now win it: mate in one. One quiet queen move looks strong but leaves Black with no move and no check. Don’t fall for it!',
        why: 'Before a quiet move in a winning ending, ask: does Black still have a legal move? If not, it had better be check.',
        check: { kind: 'mate', within: 1 },
        retry: 'Not mate. Give check so the king has nowhere to go.',
        demo: ['g5h5'],
      },
      {
        fen: '7k/6pp/8/3Q4/8/p7/P1q5/K7 w - - 0 1',
        goal: 'You’re lost: Black threatens Qb2, mate. But your king and pawn can’t move. Give your queen away <b>with check</b>, so Black must take it: then you have no legal move, and it’s stalemate!',
        why: 'When you’re losing, look for stalemate: a king with no moves is a chance to save the game. Games are also drawn by the same position three times, 50 moves with no capture or pawn move, or too little material to mate.',
        check: { kind: 'stalemate', within: 1 },
        retry: 'Not stalemate. Give your queen away with check, so Black’s only answer is to take it.',
        demo: ['d5g8'],
        replies: ['h8g8'],
        focus: ['a1'],
      },
    ],
  },

  // ── Play smarter ──
  {
    id: 'opening',
    tier: 'smarter',
    title: 'Opening principles',
    steps: [
      {
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        goal: 'Start by taking the <b>centre</b>: put a pawn on e4 or d4.',
        why: 'Pieces in the middle of the board reach more squares. Pawns there give them room.',
        check: { kind: 'move', ok: (m) => m.piece === 'p' && (m.to === sq('e4') || m.to === sq('d4')) },
        retry: 'Push the e-pawn or the d-pawn two squares.',
        demo: ['e2e4'],
        focus: ['e4', 'd4', 'e5', 'd5'],
      },
      {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        goal: '<b>Develop</b>: bring a knight or a bishop out toward the centre.',
        why: 'Get your pieces out before moving the same one twice or bringing the queen out early.',
        check: {
          kind: 'move',
          ok: (m) => (m.piece === 'n' || m.piece === 'b') && Math.floor(m.to / 8) >= 2 && m.to % 8 >= 1 && m.to % 8 <= 6,
        },
        retry: 'Move a knight or a bishop toward the middle (not to the edge).',
        demo: ['g1f3'],
      },
      {
        fen: 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
        goal: 'Your knight and bishop are out. Now <b>castle</b> to keep your king safe.',
        why: 'Centre, develop, castle: those three habits make for a good opening almost every time.',
        check: { kind: 'move', ok: (m) => m.flag === 'castle' },
        retry: 'Castle: move the king two squares toward the rook.',
        demo: ['e1g1'],
      },
    ],
  },
  {
    id: 'hanging',
    tier: 'smarter',
    title: 'Don’t leave pieces hanging',
    steps: [
      {
        fen: '4k3/8/8/3n4/8/2N5/8/4K3 w - - 0 1',
        goal: 'Nothing defends the black knight: it’s <b>hanging</b>. Take it for free.',
        why: 'Before every move, check: can I take something for free? Can they?',
        check: { kind: 'move', ok: (m) => m.captured === 'n' },
        retry: 'Take the knight on d5.',
        demo: ['c3d5'],
        focus: ['d5'],
      },
      {
        fen: '4k3/8/8/2p5/1B6/8/8/4K3 w - - 0 1',
        goal: 'Now it’s your bishop that’s attacked, by the pawn on c5. Move it somewhere safe (or take something that’s free).',
        why: 'A piece is safe when nothing can take it, or when taking it would cost the attacker more.',
        check: { kind: 'move', ok: (m, _after, g) => m.piece === 'b' && !safeLegal(g).some((r) => r.to === m.to) },
        retry: 'Your bishop can still be taken there. Find a square the pawn doesn’t attack.',
        demo: ['b4c5'],
        focus: ['c5'],
      },
    ],
  },
  {
    id: 'fork',
    tier: 'smarter',
    title: 'Forks',
    steps: [
      {
        fen: 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1',
        goal: 'A <b>fork</b> attacks two things at once. Jump your knight to where it checks the king and attacks the rook, then take the rook.',
        why: 'Knights are the best forkers: their L-jump hits squares other pieces can’t defend in the same way.',
        check: { kind: 'line', moves: ['b5c7', 'c7a8'] },
        retry: 'Look for the knight move that checks the king and attacks the rook.',
        demo: ['b5c7', 'c7a8'],
        focus: ['a8', 'e8'],
      },
    ],
  },
  {
    id: 'pin',
    tier: 'smarter',
    title: 'Pins',
    steps: [
      {
        fen: '4k3/3n4/8/8/8/8/8/4KB2 w - - 0 1',
        goal: 'A <b>pin</b>: attack a piece that can’t move because the king is behind it. Put your bishop on the line through the knight and the king.',
        why: 'A pinned piece is stuck. Attack it again and it falls.',
        check: { kind: 'move', ok: (m) => m.to === sq('b5') },
        retry: 'Line the bishop up with the knight on d7 and the king on e8.',
        demo: ['f1b5'],
        focus: ['d7', 'e8'],
      },
    ],
  },
  {
    id: 'skewer',
    tier: 'smarter',
    title: 'Skewers',
    steps: [
      {
        fen: '4q3/8/8/4k3/8/8/8/R5K1 w - - 0 1',
        goal: 'A <b>skewer</b> is a pin the other way round: check the king, and when it steps aside, take what was behind it. Check on the e-file, then take the queen.',
        why: 'Line up checks with a valuable piece behind the king.',
        check: { kind: 'line', moves: ['a1e1', 'e1e8'] },
        retry: 'Give check from e1 so the queen behind the king is exposed.',
        demo: ['a1e1', 'e1e8'],
        focus: ['e5', 'e8'],
      },
    ],
  },

  // ── Advanced ──
  {
    id: 'qmate',
    tier: 'advanced',
    title: 'Queen + king mate',
    steps: [
      {
        fen: 'k7/8/2K5/8/8/8/8/7Q w - - 0 1',
        goal: 'Mate with queen and king. The black king will run, so first take away squares, then deliver mate.',
        why: 'The trick: keep the queen a knight’s jump from the king to box it in, bring your king close, then mate on the edge. Watch out for stalemate!',
        check: { kind: 'mate', within: 3 },
        retry: 'Not mate in time. Box the king in first, then mate.',
        demo: ['h1b1', 'b1b7'],
      },
      {
        fen: '8/3k4/8/3K4/8/8/8/7Q w - - 0 1',
        goal: 'Now from further out: push the king to the edge and mate it, within 5 moves.',
        why: 'Shrink the box move by move, and bring your king up: the queen can’t mate alone.',
        check: { kind: 'mate', within: 5 },
        retry: 'That took too long. Cut the king off with the queen, walk your king up, then mate.',
        demo: ['h1e1', 'd5c6', 'e1e8'],
      },
    ],
  },
  {
    id: 'rmate',
    tier: 'advanced',
    title: 'Rook + king mate',
    steps: [
      {
        fen: '4k3/8/4K3/8/8/8/8/R7 w - - 0 1',
        goal: 'Rook and king: when the kings stand face to face, a rook check on the edge is mate. Mate in one.',
        why: 'The rook takes the whole row, your king takes the three squares in front of the black king.',
        check: { kind: 'mate', within: 1 },
        retry: 'Not mate. Check on the back row.',
        demo: ['a1a8'],
      },
      {
        fen: '2k5/8/3K4/8/8/8/8/7R w - - 0 1',
        goal: 'The kings aren’t face to face yet. Make a <b>waiting move</b> with the rook, so the black king has to step in front of yours, then mate.',
        why: 'A waiting move changes nothing except whose turn it is. In endgames that can be everything.',
        check: { kind: 'mate', within: 3 },
        retry: 'Not mate in time. Move the rook along its row, without checking, and let the king come to you.',
        demo: ['h1g1', 'g1g8'],
      },
      {
        fen: '8/1k6/8/2K5/8/8/8/7R w - - 0 1',
        goal: 'Now push the king to the edge yourself: cut it off with the rook, bring your king up, and mate within 5 moves.',
        why: 'The rook cuts off a whole row, so the box only shrinks. Your king does the rest.',
        check: { kind: 'mate', within: 5 },
        retry: 'That took too long. Cut the king off with the rook first.',
        demo: ['h1h7', 'c5d6', 'h7h8'],
      },
    ],
  },
  {
    id: 'clocks',
    tier: 'advanced',
    title: 'Online: clocks & premoves',
    steps: [
      {
        fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1',
        goal: 'Online, each player has a clock that only runs on their turn. Play e2-e4. Then, <b>while Black is thinking</b>, drag your pawn on to e5: that queues a <b>premove</b>, which plays the moment Black has moved.',
        why: 'A premove takes almost no time off your clock. In fast games that wins on time.',
        check: { kind: 'premove', first: 'e2e4' },
        retry: 'Too late: drag the next move while Black is still thinking.',
        demo: ['e2e4', 'e4e5'],
      },
    ],
  },
];

export const LESSON_BY_ID: Record<string, Lesson> = Object.fromEntries(LESSONS.map((l) => [l.id, l]));
export const BASICS = LESSONS.filter((l) => l.tier === 'basics').map((l) => l.id);

// ── Running a step (shared by the page and the tests) ──────────────────────

function safeLegal(g: ChessGame): Move[] {
  try {
    return g.legalMoves();
  } catch {
    return [];
  }
}

const VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Black's answer: the scripted one for this White move, else the step's rule. */
export function blackReply(step: LessonStep, g: ChessGame, whiteMoves: number): Move | null {
  const moves = safeLegal(g);
  if (moves.length === 0) return null;
  const scripted = step.replies?.[whiteMoves - 1];
  if (scripted) {
    const m = moves.find((x) => moveToUci(x) === scripted);
    if (m) return m;
  }
  const king = moves.filter((m) => m.piece === 'k');
  if (step.black === 'stay') {
    // stay near the corner it started in, and don't take anything
    const quiet = king.filter((m) => !m.captured);
    const pool = quiet.length ? quiet : moves;
    return pool.reduce((best, m) => (dist(m.to, sq('h8')) < dist(best.to, sq('h8')) ? m : best));
  }
  // flee: take a free piece if it can (the biggest), else run toward the middle
  const captures = moves.filter((m) => m.captured);
  if (captures.length) return captures.reduce((best, m) => (VALUE[m.captured!] > VALUE[best.captured!] ? m : best));
  const pool = king.length ? king : moves;
  return pool.reduce((best, m) => (centre(m.to) > centre(best.to) ? m : best));
}

const dist = (a: Square, b: Square) => Math.max(Math.abs((a % 8) - (b % 8)), Math.abs(Math.floor(a / 8) - Math.floor(b / 8)));
const centre = (s: Square) => Math.min(s % 8, 7 - (s % 8)) + Math.min(Math.floor(s / 8), 7 - Math.floor(s / 8));

export type Verdict = { kind: 'done' } | { kind: 'go-on' } | { kind: 'fail'; note: string };

/**
 * After a White move in a lesson (before Black answers): is the step done?
 * `whiteMoves` counts this move; `starsLeft` is updated for stars steps.
 */
export function judge(
  step: LessonStep,
  move: Move,
  after: GameStatus | null,
  game: ChessGame,
  whiteMoves: number,
  starsLeft: Set<string>,
  viaPremove = false,
): Verdict {
  const c = step.check;
  const stalemate = after?.kind === 'stalemate';
  const stalemateNote = 'Stalemate! Black can’t move but isn’t in check, so it’s a draw. Try again.';
  switch (c.kind) {
    case 'move':
      return c.ok(move, after, game) ? { kind: 'done' } : { kind: 'fail', note: step.retry };
    case 'stars': {
      for (const s of [...starsLeft]) if (sq(s) === move.to) starsLeft.delete(s);
      if (starsLeft.size === 0) return { kind: 'done' };
      if (stalemate) return { kind: 'fail', note: 'That’s stalemate: Black’s king can’t move. Try a different route.' };
      return { kind: 'go-on' };
    }
    case 'mate':
      if (after?.kind === 'checkmate') return { kind: 'done' };
      if (stalemate) return { kind: 'fail', note: stalemateNote };
      if (after?.kind === 'draw') return { kind: 'fail', note: 'That’s a draw. Try again.' };
      return whiteMoves >= c.within ? { kind: 'fail', note: step.retry } : { kind: 'go-on' };
    case 'line': {
      if (moveToUci(move) !== c.moves[whiteMoves - 1]) return { kind: 'fail', note: step.retry };
      return whiteMoves >= c.moves.length ? { kind: 'done' } : { kind: 'go-on' };
    }
    case 'stalemate':
      if (stalemate) return { kind: 'done' };
      if (after?.kind === 'checkmate') return { kind: 'fail', note: 'That’s checkmate: great in a real game! Here, aim for stalemate.' };
      return { kind: 'go-on' }; // Black answers; afterReply decides
    case 'premove':
      if (whiteMoves === 1) return moveToUci(move) === c.first ? { kind: 'go-on' } : { kind: 'fail', note: `First play ${c.first.slice(0, 2)}-${c.first.slice(2)}.` };
      return viaPremove ? { kind: 'done' } : { kind: 'fail', note: step.retry };
  }
}

/** After Black's answer (White to move again): did that end the step? */
export function afterReply(step: LessonStep, game: ChessGame, whiteMoves: number): Verdict {
  const c = step.check;
  if (c.kind !== 'stalemate') return { kind: 'go-on' };
  const now = game.status();
  if (now.kind === 'stalemate') return { kind: 'done' };
  return whiteMoves >= c.within ? { kind: 'fail', note: step.retry } : { kind: 'go-on' };
}

/** Did Black's answer spoil the step (it took your queen or rook)? */
export function spoiled(step: LessonStep, reply: Move): string | null {
  if (step.check.kind === 'mate' && reply.captured && reply.captured !== 'p') {
    return `Black took your ${reply.captured === 'q' ? 'queen' : 'rook'}! Keep it away from the king, or protected by yours.`;
  }
  return null;
}
