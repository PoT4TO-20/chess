import { describe, expect, it } from 'vitest';
import { decay, update } from './glicko2';
import { MIN_RD, RATING_FLOOR, freshRecord, isProvisional, memoryStore, rateGame, speedOf } from './ratings';
import { signTicket, verifyTicket } from './tickets';

describe('Glicko-2', () => {
  it("reproduces Glickman's worked example", () => {
    // http://www.glicko.net/glicko/glicko2.pdf, section "Example of the Glicko-2 system"
    const out = update({ r: 1500, rd: 200, vol: 0.06 }, [
      { r: 1400, rd: 30, score: 1 },
      { r: 1550, rd: 100, score: 0 },
      { r: 1700, rd: 300, score: 0 },
    ]);
    expect(out.r).toBeCloseTo(1464.06, 1);
    expect(out.rd).toBeCloseTo(151.52, 1);
    expect(out.vol).toBeCloseTo(0.05999, 4);
  });

  it('no games: only the uncertainty grows', () => {
    const out = update({ r: 1200, rd: 50, vol: 0.06 }, []);
    expect(out.r).toBe(1200);
    expect(out.rd).toBeGreaterThan(50);
  });

  it('inactivity raises RD, capped', () => {
    expect(decay({ r: 900, rd: 60, vol: 0.06 }, 30).rd).toBeGreaterThan(60);
    expect(decay({ r: 900, rd: 300, vol: 0.06 }, 10_000).rd).toBe(350);
  });
});

describe('ratings', () => {
  it('new players start at 800 and are provisional', () => {
    const rec = freshRecord();
    expect(rec.r).toBe(800);
    expect(isProvisional(rec)).toBe(true);
  });

  it('a win between two new players moves them apart symmetrically', () => {
    const { white, black } = rateGame(freshRecord(), freshRecord(), 1, Date.now());
    expect(white.r).toBeGreaterThan(800);
    expect(black.r).toBeLessThan(800);
    expect(white.r - 800).toBeCloseTo(800 - black.r, 5);
    expect(white).toMatchObject({ games: 1, wins: 1, losses: 0 });
    expect(black).toMatchObject({ games: 1, wins: 0, losses: 1 });
  });

  it('a draw between equals changes little', () => {
    const { white } = rateGame(freshRecord(), freshRecord(), 0.5, Date.now());
    expect(Math.abs(white.r - 800)).toBeLessThan(1);
    expect(white.draws).toBe(1);
  });

  it('never drops below the floor, and RD never below the minimum', () => {
    let me = { ...freshRecord(), r: RATING_FLOOR + 5 };
    let pro = { ...freshRecord(), r: 2000, rd: 50 };
    for (let i = 0; i < 300; i++) ({ white: me, black: pro } = rateGame(me, pro, 0, Date.now()));
    expect(me.r).toBeGreaterThanOrEqual(RATING_FLOOR);
    const low = { ...freshRecord(), r: RATING_FLOOR + 3, rd: 60, games: 20 };
    expect(rateGame(low, low, 0, Date.now()).white.r).toBe(RATING_FLOOR);
    expect(pro.rd).toBeGreaterThanOrEqual(MIN_RD);
  });

  it('speeds follow chess.com (start + 40 × increment)', () => {
    const tc = (m: number, s: number) => speedOf({ initialMs: m * 60_000, incrementMs: s * 1000 });
    expect([tc(1, 0), tc(1, 1), tc(2, 1)]).toEqual(['bullet', 'bullet', 'bullet']);
    expect([tc(3, 0), tc(3, 2), tc(5, 0)]).toEqual(['blitz', 'blitz', 'blitz']);
    expect([tc(10, 0), tc(15, 10), tc(30, 0)]).toEqual(['rapid', 'rapid', 'rapid']);
  });

  it('memory store: leaderboard only lists established players', async () => {
    const store = memoryStore();
    const entry = { at: 0, speed: 'blitz' as const, league: 'blitz', gameId: 'g', color: 'w' as const, oppUid: 'x', oppName: 'X', result: 'win' as const, reason: 'resign', before: 800, after: 900, tc: { initialMs: 180_000, incrementMs: 0 } };
    await store.save('a', 'blitz', { ...freshRecord(), r: 900 }, entry);
    expect(store.boards.get('blitz')?.has('a')).toBe(false);
    await store.save('a', 'blitz', { ...freshRecord(), r: 950, rd: 80, games: 12 }, entry);
    expect(store.boards.get('blitz')?.get('a')).toBe(950);
    expect(store.history.get('a')).toHaveLength(2);
  });
});

describe('tickets', () => {
  const secret = 'test-secret';
  const now = 1_000_000;
  it('accepts a valid ticket', () => {
    const t = signTicket(secret, { uid: 'u1', name: 'Alice' }, now + 600);
    expect(verifyTicket(t, secret, now)).toEqual({ uid: 'u1', name: 'Alice' });
  });
  it('carries the Owner flag, and only when it is signed', () => {
    const t = signTicket(secret, { uid: 'u1', name: 'Alice', owner: true }, now + 600);
    expect(verifyTicket(t, secret, now)).toEqual({ uid: 'u1', name: 'Alice', owner: true });
    // a ticket without the flag can't be given one
    const plain = signTicket(secret, { uid: 'u2', name: 'Bob' }, now + 600);
    const [, sig] = plain.split('.');
    const forged = Buffer.from(JSON.stringify({ uid: 'u2', name: 'Bob', owner: true, exp: now + 600 })).toString('base64url');
    expect(verifyTicket(`${forged}.${sig}`, secret, now)).toBeNull();
    expect(verifyTicket(plain, secret, now)).toEqual({ uid: 'u2', name: 'Bob' });
  });
  it('rejects expired, tampered and wrongly signed tickets', () => {
    const t = signTicket(secret, { uid: 'u1', name: 'Alice' }, now + 600);
    expect(verifyTicket(t, secret, now + 601)).toBeNull();
    expect(verifyTicket(t, 'other-secret', now)).toBeNull();
    const [, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ uid: 'admin', name: 'Alice', exp: now + 600 })).toString('base64url');
    expect(verifyTicket(`${forged}.${sig}`, secret, now)).toBeNull();
    expect(verifyTicket('garbage', secret, now)).toBeNull();
    expect(verifyTicket(t, undefined, now)).toBeNull();
  });
});
