// Game review: how good each move was, from the engine's evaluations, and what
// Potato Larper (the review's coach, a potato who LARPs as a knight) says about it.
// Plain functions, no DOM: src/ui/review.ts runs the engine and draws the review.
//
// Evaluations are centipawns for the side to move (mate: ±100000 minus the
// distance, as src/bot/engine.ts reports them). Moves are graded by how much of
// the mover's chance to win they gave away (win%, 0–100, lichess's curve), with
// the usual chess annotation symbols: !! brilliant, ! great, ?! inaccuracy,
// ? mistake, ?? blunder.

import type { Color, PieceType } from './types';

export type Grade =
  | 'brilliant' | 'great' | 'best' | 'excellent' | 'good'
  | 'inaccuracy' | 'mistake' | 'miss' | 'blunder' | 'forced';

export const GRADE_INFO: Record<Grade, { label: string; symbol: string }> = {
  brilliant: { label: 'Brilliant', symbol: '!!' },
  great: { label: 'Great move', symbol: '!' },
  best: { label: 'Best', symbol: '★' },
  excellent: { label: 'Excellent', symbol: '✓' },
  good: { label: 'Good', symbol: '•' },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!' },
  mistake: { label: 'Mistake', symbol: '?' },
  miss: { label: 'Missed chance', symbol: '✗' },
  blunder: { label: 'Blunder', symbol: '??' },
  forced: { label: 'Only move', symbol: '□' },
};

/** The grades in the order the summary lists them. */
export const GRADE_ORDER: Grade[] = [
  'brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder', 'forced',
];

export const MATE = 100000;
const VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Centipawns for the side to move → its chance to win, 0–100 (mate = 0 or 100). */
export function winChance(cp: number): number {
  if (cp >= MATE - 1000) return 100;
  if (cp <= -(MATE - 1000)) return 0;
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** A move's accuracy (0–100) from the win% it gave away (lichess's formula). */
export function moveAccuracy(loss: number): number {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

/** Mate in how many moves for the side to move (negative: it gets mated), or null. */
export function mateIn(cp: number): number | null {
  if (Math.abs(cp) < MATE - 1000) return null;
  return Math.sign(cp) * (MATE - Math.abs(cp));
}

/** What the review knows about one position (before a move). */
export interface PositionEval {
  /** The engine's best line's score, for the side to move. */
  best: number;
  /** The second-best move's score (null: there is only one move, or none). */
  second: number | null;
  /** The best move (UCI), or null when the game is over here. */
  bestUci: string | null;
  /** The best reply's capture here, if the best move takes something: what it takes. */
  bestTakes: PieceType | null;
}

export interface MoveFacts {
  color: Color;
  uci: string;
  /** What this move captured, if anything. */
  captured: PieceType | null;
  /** How many legal moves there were. */
  legal: number;
}

export interface GradedMove {
  grade: Grade;
  /** Win% the move gave away (mover's view), 0+. */
  loss: number;
  accuracy: number;
  /** Win% for the mover before (best play) and after the move. */
  before: number;
  after: number;
}

/**
 * Grade the move from position `pos` to position `next` (both from the engine).
 * prevGrade: the grade of the move just before it (the opponent's), for "missed chance".
 */
export function gradeMove(pos: PositionEval, next: PositionEval, m: MoveFacts, prevGrade: Grade | null): GradedMove {
  const before = winChance(pos.best);
  const after = 100 - winChance(next.best); // next is the opponent's view
  const loss = Math.max(0, before - after);
  const accuracy = moveAccuracy(loss);
  const done = (grade: Grade): GradedMove => ({ grade, loss, accuracy, before, after });
  if (m.legal === 1) return done('forced');
  const isBest = m.uci === pos.bestUci || loss < 1;
  if (isBest) {
    // a sacrifice that works: the opponent's best reply wins more than this move took,
    // and the mover is still fine (not a position that was already won anyway)
    const lost = next.bestTakes ? VALUE[next.bestTakes] : 0;
    const took = m.captured ? VALUE[m.captured] : 0;
    if (lost - took >= 2 && after >= 50 && before < 97) return done('brilliant');
    // the only good move: the second-best was far worse
    if (pos.second !== null && before - winChance(pos.second) >= 20 && after >= 35 && before < 97) return done('great');
    return done('best');
  }
  if (loss < 3) return done('excellent');
  if (loss < 7) return done('good');
  // the opponent had just slipped, and this lets them off
  const chance = (prevGrade === 'mistake' || prevGrade === 'blunder' || prevGrade === 'miss') && before >= 65;
  if (loss < 14) return done(chance ? 'miss' : 'inaccuracy');
  if (loss < 28) return done(chance ? 'miss' : 'mistake');
  return done('blunder');
}

/** A side's accuracy: the mean of its moves' (forced moves left out), or null if none. */
export function sideAccuracy(moves: GradedMove[]): number | null {
  const counted = moves.filter((m) => m.grade !== 'forced');
  if (!counted.length) return null;
  return counted.reduce((a, m) => a + m.accuracy, 0) / counted.length;
}

// ── Potato Larper ───────────────────────────────────────────────────────────

export interface CommentFacts {
  grade: Grade;
  san: string;
  /** The engine's best move in SAN (null if none, or it was played). */
  bestSan: string | null;
  /** Who moved: "You", "White", "Pebble"… */
  who: string;
  /** The move gave checkmate. */
  mates: boolean;
  /** Mate in n is now on the board for the mover (n > 0) or against them (n < 0), or null. */
  mateAfter: number | null;
  /** There was a mate for the mover before this move (and it wasn't kept): its length. */
  mateMissed: number | null;
  /** What the opponent's best reply now wins (a piece left hanging), if anything. */
  hangs: PieceType | null;
  castles: boolean;
  promotes: boolean;
  /** Which move of the game (half-moves from 0): picks among the lines. */
  ply: number;
}

const PIECE: Record<PieceType, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

const LINES: Record<Grade, string[]> = {
  brilliant: [
    'By my starchy sword! {san} gives up material and it still works. The bards of the Root Cellar shall sing of this!',
    'Huzzah! {san}!! A sacrifice most noble. I have seen dragons with less courage.',
    'Hold thy horses (and thy knights): {san} is brilliant! Even my cardboard armour is trembling.',
  ],
  great: [
    '{san}! The only path through the dark forest, and {who} found it.',
    'A great move! {san} was the one move that kept the quest alive.',
    'Well struck! Every other move stumbles, but {san} holds the castle.',
  ],
  best: [
    '{san}: exactly what my enchanted scroll recommends.',
    'Potato-tacular. {san} is the best move on the board.',
    'A true knight of the Round Potato would play {san}. And so it was.',
    '{san}. Crisp, golden, perfectly cooked. The best move.',
  ],
  excellent: [
    '{san} is fine work, squire. {best} was a hair better, but I shall not complain.',
    'Excellent! {san} keeps everything under control.',
    '{san}: a strong move. My foam sword salutes it.',
  ],
  good: [
    '{san} is solid enough. {best} was a touch crispier.',
    'A decent move. {san} keeps the peace, though {best} was stronger.',
    '{san}: good, not legendary. The scroll prefers {best}.',
  ],
  inaccuracy: [
    'Hmm. {san} is a little undercooked. {best} was the better spell.',
    '{san}?! Not a disaster, but the advantage leaks out like steam from a baked potato. {best} was better.',
    'A small slip, squire. {best} would have kept more.',
  ],
  mistake: [
    'Alas! {san} lets the advantage slide off like butter off a hot potato. {best} held firm.',
    '{san}? A mistake. The foe gets a real chance now. {best} was the way.',
    'By the great root! {san} is a mistake. Mine scroll says {best}.',
  ],
  miss: [
    'The foe stumbled, but {san} lets them back up! {best} would have punished them.',
    'A missed chance, squire! After that slip, {best} would have won the day.',
    '{san} walks right past the treasure. {best} was the move to grab it.',
  ],
  blunder: [
    'Ye gods of the garden! {san} is a blunder most foul. {best} was the way.',
    '{san}?? Mashed! Absolutely mashed. {best} would have saved the day.',
    'Oh no, oh no, OH NO. {san} hands the quest to the enemy. {best} was needed.',
  ],
  forced: [
    '{san}: the only legal move. Not even a wizard could choose otherwise.',
    'No choice here: {san} it had to be.',
  ],
};

const pick = (lines: string[], ply: number) => lines[(ply * 7 + 3) % lines.length];

/** What Potato Larper says about a move. */
export function comment(f: CommentFacts): string {
  if (f.mates) {
    return pick(
      [
        'Checkmate! {san} ends the quest. Raise the banners, sound the potato horns!',
        '{san}#! The enemy king is surrounded. Victory, glorious victory!',
      ],
      f.ply,
    ).replace(/\{san\}/g, f.san.replace(/#$/, ''));
  }
  let text = pick(LINES[f.grade], f.ply);
  const best = f.bestSan ?? 'another move';
  text = text.replace(/\{san\}/g, f.san).replace(/\{best\}/g, best).replace(/\{who\}/g, f.who);
  const extra: string[] = [];
  if (f.mateMissed && (f.mateAfter === null || f.mateAfter <= 0)) {
    extra.push(`There was mate in ${f.mateMissed}${f.bestSan ? `, starting with ${f.bestSan}` : ''}!`);
  } else if (f.mateAfter !== null && f.mateAfter < 0 && (f.grade === 'blunder' || f.grade === 'mistake')) {
    extra.push(`Now the enemy has mate in ${-f.mateAfter}.`);
  } else if (f.mateAfter !== null && f.mateAfter > 0 && (f.grade === 'best' || f.grade === 'great' || f.grade === 'brilliant')) {
    extra.push(`Mate in ${f.mateAfter} is coming.`);
  } else if (f.hangs && f.hangs !== 'p' && (f.grade === 'blunder' || f.grade === 'mistake')) {
    extra.push(`It leaves the ${PIECE[f.hangs]} hanging.`);
  }
  if (f.castles && (f.grade === 'best' || f.grade === 'excellent' || f.grade === 'good')) extra.push('The king hides in his castle. Wise.');
  if (f.promotes && f.grade !== 'blunder') extra.push('A pawn becomes royalty!');
  return extra.length ? `${text} ${extra.join(' ')}` : text;
}

/** Potato Larper's opening words for the whole game. */
export function summary(names: Record<Color, string>, acc: Record<Color, number | null>, counts: Record<Color, Record<Grade, number>>, result: string): string {
  const fmt = (c: Color) => (acc[c] === null ? '—' : `${acc[c]!.toFixed(1)}%`);
  const better: Color | null = acc.w !== null && acc.b !== null && Math.abs(acc.w - acc.b) >= 3 ? (acc.w > acc.b ? 'w' : 'b') : null;
  const parts = [`Hear ye, hear ye! ${result}. ${names.w}: ${fmt('w')} accuracy, ${names.b}: ${fmt('b')}.`];
  const brill = counts.w.brilliant + counts.b.brilliant;
  const blunders = counts.w.blunder + counts.b.blunder;
  if (brill) parts.push(`I spotted ${brill === 1 ? 'a brilliant move' : `${brill} brilliant moves`}!`);
  if (better) parts.push(`${names[better]} played the cleaner game.`);
  if (blunders === 0) parts.push('Not a single blunder. Truly a tournament of champions.');
  else if (blunders >= 4) parts.push(`${blunders} blunders… a chaotic melee, like a potato sack race in the mud.`);
  parts.push('Step through the moves with ← →, and I shall explain each one.');
  return parts.join(' ');
}
