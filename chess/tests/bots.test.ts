import { afterEach, describe, expect, it } from 'vitest';
import { BOTS, BOT_BY_ID, BUILTIN_BOTS, type MoveTraits, applyBotChanges, botLine, chooseMove, openingMoves, pickElo, plainSan, searchFor } from '../src/bot/bots';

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
      { id: 'c-abc123', name: 'Spud Jr', avatar: '🥔', elo: [1000, 1100], about: 'New', winXp: 90, style: 'nonsense', lines: { win: ['Mash!'] } },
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

describe('openings and pictures', () => {
  afterEach(() => applyBotChanges([]));

  it('plays its line while you follow it', () => {
    const bot = { ...BUILTIN_BOTS[0], opening: [['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']] };
    expect(openingMoves(bot, [])).toEqual(['e4']);
    expect(openingMoves(bot, ['e4', 'e5'])).toEqual(['Nf3']);
    expect(openingMoves(bot, ['e4', 'e5', 'Nf3', 'Nc6+'])).toEqual(['Bc4']); // check marks don't matter
    expect(openingMoves(bot, ['e4', 'c5'])).toEqual([]); // you left the line
    expect(openingMoves(bot, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])).toEqual([]); // the line is over
    expect(openingMoves(BUILTIN_BOTS[0], [])).toEqual([]); // no book
    expect(plainSan('0-0+')).toBe('O-O');
  });

  it('answers your move by its book, and picks among choices', () => {
    const bot = {
      ...BUILTIN_BOTS[0],
      opening: [
        ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4/Bb5'],
        ['e4', 'c5', 'Nf3', 'd6/Nc6', 'd4'],
        ['e4', 'e6/c6', 'd4'],
      ],
    };
    expect(openingMoves(bot, ['e4', 'e5', 'Nf3', 'Nc6']).sort()).toEqual(['Bb5', 'Bc4']);
    expect(openingMoves(bot, ['e4', 'c5'])).toEqual(['Nf3']);
    expect(openingMoves(bot, ['e4', 'c5', 'Nf3', 'Nc6'])).toEqual(['d4']); // either of your choices keeps it going
    expect(openingMoves(bot, ['e4', 'c6'])).toEqual(['d4']);
    expect(openingMoves(bot, ['e4', 'd5'])).toEqual([]); // no line for that: it thinks for itself
    // playing Black, from the first move
    const black = { ...BUILTIN_BOTS[0], opening: [['e4', 'c5'], ['d4', 'Nf6'], ['c4/Nf3', 'e5/Nf6']] };
    expect(openingMoves(black, ['d4'])).toEqual(['Nf6']);
    expect(openingMoves(black, ['Nf3']).sort()).toEqual(['Nf6', 'e5']);
  });

  it('built-ins keep their drawn pictures unless one was uploaded', () => {
    expect(BUILTIN_BOTS[2].pic).toBe('bots/bot3.svg');
    applyBotChanges([
      { id: 'bot1', name: 'Pebble', avatar: '🐣', elo: 400, winXp: 40 },
      { id: 'bot2', name: 'Sprocket', avatar: '🤖', elo: 800, winXp: 70, pic: 'abc123' },
      { id: 'c-abc123', name: 'Spud', avatar: '🥔', elo: 900, winXp: 9, opening: ['d4', 'd5', '<b>'] },
      { id: 'c-def456', name: 'Book', avatar: '📖', elo: 900, winXp: 9, opening: [['e4', 'e5'], ['d4', 'd5/Nf6']] },
    ]);
    expect(BOT_BY_ID.bot1.pic).toBe('bots/bot1.svg');
    expect(BOT_BY_ID.bot2.pic).toBe('/api/chess?botpic=bot2&v=abc123');
    expect(BOT_BY_ID['c-abc123'].pic).toBeUndefined();
    expect(BOT_BY_ID['c-abc123'].opening).toEqual([['d4', 'd5']]); // an old one-line opening
    expect(BOT_BY_ID['c-def456'].opening).toEqual([['e4', 'e5'], ['d4', 'd5/Nf6']]);
  });
});
