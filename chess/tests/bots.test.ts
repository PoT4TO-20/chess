import { afterEach, describe, expect, it } from 'vitest';
import { BOTS, BOT_BY_ID, BUILTIN_BOTS, type MoveTraits, applyBotChanges, botLine, chooseMove, lineSide, nextRandomLine, mirrorMove, openingMoves, pickElo, plainSan, searchFor } from '../src/bot/bots';

// three near-equal candidates (within the style margin) and one far worse
const LINES = [
  { uci: 'e2e4', score: 30 }, // quiet
  { uci: 'd1h5', score: 10 }, // check
  { uci: 'f3e5', score: 5 }, // takes a pawn with a knight
  { uci: 'c4f7', score: -300 }, // takes, but loses material
];
const TRAITS: Record<string, MoveTraits> = {
  e2e4: { check: false, takes: 0, mover: 1 },
  d1h5: { check: true, takes: 0, mover: 9 },
  f3e5: { check: false, takes: 1, mover: 3 },
  c4f7: { check: false, takes: 1, mover: 3 },
};
const traits = (uci: string) => TRAITS[uci] ?? null;
const legal = Object.keys(TRAITS);

describe('bot styles', () => {
  it('balanced plays the best move', () => {
    expect(chooseMove(2000, LINES, legal, 'balanced', traits)).toBe('e2e4');
  });
  it('aggressive prefers the check among near-best moves', () => {
    expect(chooseMove(2000, LINES, legal, 'aggressive', traits)).toBe('d1h5');
  });
  it('defensive prefers the quiet move', () => {
    expect(chooseMove(2000, [LINES[1], LINES[0], LINES[2]], legal, 'defensive', traits)).toBe('e2e4');
  });
  it('trader swaps, but never for a far worse move', () => {
    expect(chooseMove(2000, LINES, legal, 'trader', traits)).toBe('f3e5');
    expect(chooseMove(2000, [LINES[0], LINES[3]], legal, 'trader', traits)).toBe('e2e4');
  });
  it('strong styled bots look at several candidates', () => {
    expect(searchFor(2000).multiPv).toBe(1);
    expect(searchFor(2000, 'aggressive').multiPv).toBe(4);
    // Above Stockfish's limit it plays at the limit, not at its default.
    expect(searchFor(3200).elo).toBe(3190);
    expect(searchFor(3190).elo).toBe(3190);
    expect(searchFor(2500).elo).toBe(2500);
  });
});

describe("the Owner's bot changes", () => {
  afterEach(() => applyBotChanges([]));

  it('edits, hides and adds bots', () => {
    applyBotChanges([
      { id: 'bot1', name: 'Pebbles', avatar: '🐥', elo: 300, about: 'x', winXp: 30, style: 'aggressive', lines: { start: ['Hello!'] } },
      { id: 'bot2', name: 'Sprocket', avatar: '🤖', elo: 800, about: '', winXp: 70, hidden: true },
      { id: 'c-abc123', name: 'Potato Jr', avatar: '🥔', elo: [1000, 1100], about: 'New', winXp: 90, style: 'nonsense', lines: { win: ['Mash!'] } },
      { id: 'bot5', deleted: true },
      { id: 'broken' },
    ]);
    expect(BOTS.map((b) => b.id)).toEqual(['bot1', 'bot3', 'bot4', 'bot6', 'c-abc123']);
    // an old range [lo, hi] counts as its low end
    expect(BOT_BY_ID['c-abc123'].elo).toBe(1000);
    expect(BOT_BY_ID.bot1.elo).toBe(300);
    expect(BOT_BY_ID.bot1).toMatchObject({ name: 'Pebbles', style: 'aggressive' });
    expect(botLine(BOT_BY_ID.bot1, 'start')).toBe('Hello!');
    expect(botLine(BOT_BY_ID.bot1, 'win')).toBeNull();
    expect(BOT_BY_ID['c-abc123'].style).toBe('balanced');
    expect(BOT_BY_ID.bot2).toBeUndefined();
  });

  it('built-ins have one Elo each', () => {
    expect(BUILTIN_BOTS.map((b) => b.elo)).toEqual([400, 800, 1200, 1600, 2000, 2500]);
    expect(pickElo(BUILTIN_BOTS[2])).toBe(1200);
    expect(BUILTIN_BOTS.every((b) => b.lines?.good?.length && b.lines?.thinking?.length)).toBe(true);
  });

  it('keeps the built-ins (with their lines) without changes', () => {
    applyBotChanges([]);
    expect(BOTS).toEqual(BUILTIN_BOTS);
    expect(botLine(BOT_BY_ID.bot6, 'win')).toBe('Inevitable.');
  });
});

describe('random messages', () => {
  afterEach(() => applyBotChanges([]));
  it('says each before repeating any, then starts over', () => {
    const bot = { ...BUILTIN_BOTS[0], lines: { random: ['a', 'b', 'c'] } };
    const said = new Set<string>();
    const first = [nextRandomLine(bot, said), nextRandomLine(bot, said), nextRandomLine(bot, said)];
    expect([...first].sort()).toEqual(['a', 'b', 'c']);
    expect(['a', 'b', 'c']).toContain(nextRandomLine(bot, said)); // all said: starts over
    expect(said.size).toBe(1);
    expect(nextRandomLine(BUILTIN_BOTS[0], new Set())).toBeNull(); // built-ins have none
  });

  it('keeps random messages from the site, up to 140 characters', () => {
    const long = 'x'.repeat(200);
    applyBotChanges([{ id: 'c-fact01', name: 'Facts', avatar: '📚', elo: 900, winXp: 9, lines: { random: ['Did you know?', long] } }]);
    expect(BOT_BY_ID['c-fact01'].lines?.random).toEqual(['Did you know?', 'x'.repeat(140)]);
  });
});

describe('openings and pictures', () => {
  afterEach(() => applyBotChanges([]));

  it('plays its own moves in order, whatever you play', () => {
    const bot = { ...BUILTIN_BOTS[0], opening: [['d4', 'Bf4', 'e3', 'Nf3']] };
    expect(openingMoves(bot, [])).toEqual(['d4']);
    expect(openingMoves(bot, ['d4'])).toEqual(['Bf4']);
    expect(openingMoves(bot, ['d4+', 'Bf4'])).toEqual(['e3']); // check marks don't matter
    expect(openingMoves(bot, ['d4', 'Bf4', 'e3', 'Nf3'])).toEqual([]); // the line is over
    expect(openingMoves(bot, ['e4'])).toEqual([]); // it played something else: the book is done
    expect(openingMoves(BUILTIN_BOTS[0], [])).toEqual([]); // no book
    expect(plainSan('0-0+')).toBe('O-O');
  });

  it('skips a move it cannot play yet, and keeps to the line', () => {
    const bot = { ...BUILTIN_BOTS[0], opening: [['d4', 'Bf4', 'e3', 'Nf3']] };
    // Bf4 blocked (say a pawn on e3 is in the way): it goes on with e3
    expect(openingMoves(bot, ['d4'], (san) => san !== 'Bf4')).toEqual(['e3']);
    // then the skipped Bf4 stays skipped
    expect(openingMoves(bot, ['d4', 'e3'])).toEqual(['Nf3']);
    // nothing left it can play: it thinks for itself
    expect(openingMoves(bot, ['d4'], () => false)).toEqual([]);
  });

  it('plays a line written for one side mirrored on the other', () => {
    const white = { ...BUILTIN_BOTS[0], opening: [['d4', 'Bf4', 'e3', 'Nf3']] };
    expect(openingMoves(white, [], undefined, 'b')).toEqual(['d5']);
    expect(openingMoves(white, ['d5', 'Bf5'], undefined, 'b')).toEqual(['e6']);
    const black = { ...BUILTIN_BOTS[0], opening: [['e5', 'Nc6', 'Bc5']] };
    expect(lineSide(black.opening[0])).toBe('b');
    expect(lineSide(['O-O'])).toBe('w');
    expect(openingMoves(black, ['e5'], undefined, 'b')).toEqual(['Nc6']);
    expect(openingMoves(black, ['e4'], undefined, 'w')).toEqual(['Nc3']);
    expect(mirrorMove('exd4/Nf3+')).toBe('exd5/Nf6+');
  });

  it('is the same as White or Black, and picks among choices and lines', () => {
    const bot = { ...BUILTIN_BOTS[0], opening: [['e4', 'Nf3', 'Bc4/Bb5'], ['d4', 'c4']] };
    // first move of either line, as White or as Black (it only sees its own moves)
    expect(openingMoves(bot, []).sort()).toEqual(['d4', 'e4']);
    expect(openingMoves(bot, ['e4'])).toEqual(['Nf3']);
    expect(openingMoves(bot, ['e4', 'Nf3']).sort()).toEqual(['Bb5', 'Bc4']);
    expect(openingMoves(bot, ['d4'])).toEqual(['c4']);
  });

  it('built-ins keep their drawn pictures unless one was uploaded', () => {
    expect(BUILTIN_BOTS[2].pic).toBe('bots/bot3.svg');
    applyBotChanges([
      { id: 'bot1', name: 'Pebble', avatar: '🐣', elo: 400, winXp: 40 },
      { id: 'bot2', name: 'Sprocket', avatar: '🤖', elo: 800, winXp: 70, pic: 'abc123' },
      { id: 'c-abc123', name: 'Potato', avatar: '🥔', elo: 900, winXp: 9, opening: ['d4', 'd5', '<b>'] },
      { id: 'c-def456', name: 'Book', avatar: '📖', elo: 900, winXp: 9, opening: [['e4', 'e5'], ['d4', 'd5/Nf6']] },
    ]);
    expect(BOT_BY_ID.bot1.pic).toBe('bots/bot1.svg');
    expect(BOT_BY_ID.bot2.pic).toBe('/api/chess?botpic=bot2&v=abc123');
    expect(BOT_BY_ID['c-abc123'].pic).toBeUndefined();
    expect(BOT_BY_ID['c-abc123'].opening).toEqual([['d4', 'd5']]); // an old one-line opening
    expect(BOT_BY_ID['c-def456'].opening).toEqual([['e4', 'e5'], ['d4', 'd5/Nf6']]);
  });
});
