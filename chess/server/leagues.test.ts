import { describe, expect, it } from 'vitest';
import { memoryArcadeStore, rateMatch } from './arcade-ratings';
import { DEMOTE_BUFFER, LOSS_CAP, PLACEMENTS, WIN_FLOOR, lineOf, rankFor, rankName } from './leagues';
import { type PlayerRecord, freshRecord, memoryStore, rateGame } from './ratings';

const placed = (r: number, extra: Partial<PlayerRecord> = {}): PlayerRecord => ({
  ...freshRecord(),
  r,
  rd: 60,
  games: 20,
  rank: rankFor(r),
  ...extra,
});

describe('ranks', () => {
  it('tiers and divisions follow the MMR lines', () => {
    expect(rankName(rankFor(100))).toBe('Peel I');
    expect(rankName(rankFor(499))).toBe('Peel III');
    expect(rankName(rankFor(500))).toBe('Chip I');
    expect(rankName(rankFor(800))).toBe('Wedge II');
    expect(rankName(rankFor(900))).toBe('Hash Brown I');
    expect(rankName(rankFor(1699))).toBe('Golden III');
    expect(rankName(rankFor(1700))).toBe('Legendary Spud');
    expect(rankName(rankFor(3000))).toBe('Legendary Spud');
  });

  it('goes up at once, but down only past the demotion buffer', () => {
    const hb1 = rankFor(905); // Hash Brown I, line 900
    expect(rankName(rankFor(899, hb1))).toBe('Hash Brown I');
    expect(rankName(rankFor(900 - DEMOTE_BUFFER + 1, hb1))).toBe('Hash Brown I');
    expect(rankName(rankFor(900 - DEMOTE_BUFFER - 1, hb1))).toBe('Wedge III');
    // a big drop falls through every division it's well below
    expect(rankName(rankFor(600, hb1))).toBe('Chip II');
    expect(rankName(rankFor(lineOf(7) + 1, rankFor(800)))).toBe(rankName(rankFor(lineOf(7) + 1)));
  });
});

describe('placements and the floor', () => {
  it('no rank until the last placement match, then one is revealed', () => {
    let a = freshRecord();
    let b = freshRecord();
    for (let i = 1; i <= PLACEMENTS; i++) {
      const out = rateGame(a, b, 1, Date.now());
      a = out.white;
      b = out.black;
      if (i < PLACEMENTS) expect(a.rank).toBeNull();
    }
    expect(a.rank).not.toBeNull();
    expect(b.rank).not.toBeNull();
  });

  it('placed players win at least the floor and lose at most the cap', () => {
    // beating a much weaker player would give almost nothing
    const strong = placed(1400);
    const weak = placed(900);
    expect(rateGame(strong, weak, 1, Date.now()).white.r).toBeGreaterThanOrEqual(1400 + WIN_FLOOR);
    // losing to a much weaker player after a long break would cost a lot
    const rusty = placed(1400, { rd: 250 });
    expect(rateGame(rusty, weak, 0, Date.now()).white.r).toBeGreaterThanOrEqual(1400 - LOSS_CAP);
  });

  it('no floor during placements', () => {
    const out = rateGame(freshRecord(), freshRecord(), 0, Date.now());
    expect(out.white.r).toBeLessThan(800 - LOSS_CAP);
  });
});

describe('seasons and leagues', () => {
  it('a first season match starts from the old rating, uncertain again', async () => {
    const store = memoryArcadeStore(new Map([['rating:tetris-battle:player:a', placed(1250)]]));
    const rec = await store.get('a', 'tetris-battle');
    expect(rec?.r).toBe(1250);
    expect(rec?.rd).toBe(350);
    expect(rec?.games).toBe(0);
    // the phone league starts from the same old rating
    expect((await store.get('a', 'tetris-battle-mobile'))?.r).toBe(1250);
  });

  it('computer and phone leagues are rated separately', async () => {
    const store = memoryArcadeStore();
    const ann = { uid: 'a', name: 'Ann' };
    const bob = { uid: 'b', name: 'Bob' };
    const { change } = await rateMatch(store, 'minesweeper-mobile', 'm1', [ann, bob], 0, 'clear');
    expect(change[0].placement).toBe(1);
    expect(await store.get('a', 'minesweeper')).toBeNull();
    expect((await store.get('a', 'minesweeper-mobile'))?.games).toBe(1);
    expect(store.history.get('a')?.[0].league).toBe('minesweeper-mobile');
  });

  it('chess store reads the old chess rating for the speed', async () => {
    const store = memoryStore(new Map([['chess:player:a:blitz', placed(1111)]]));
    expect((await store.get('a', 'blitz-mobile'))?.r).toBe(1111);
    expect(await store.get('a', 'rapid')).toBeNull();
  });

  it('only placed players are on the leaderboard', async () => {
    const store = memoryArcadeStore();
    const ann = { uid: 'a', name: 'Ann' };
    const bob = { uid: 'b', name: 'Bob' };
    for (let i = 0; i < PLACEMENTS - 1; i++) await rateMatch(store, 'tetris-race', `m${i}`, [ann, bob], 0, 'race');
    expect(store.boards.get('tetris-race')?.size ?? 0).toBe(0);
    const { change } = await rateMatch(store, 'tetris-race', 'm9', [ann, bob], 0, 'race');
    expect(change[0].placement).toBe(PLACEMENTS);
    expect(change[0].rankAfter).not.toBeNull();
    expect(store.boards.get('tetris-race')?.size).toBe(2);
  });
});
