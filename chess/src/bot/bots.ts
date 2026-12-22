// The bots: edit this list to rename them or change their strength (one Elo
// each). From 1320 up Stockfish limits itself
// (UCI_Elo); below that, the bot searches shallowly and sometimes plays one of
// the engine's weaker candidate moves, more often the lower its Elo, so it
// makes human-looking mistakes rather than random moves.

import type { SearchOptions } from './engine';

/**
 * How a bot likes to play, among moves that are about as good as each other:
 * balanced takes the engine's best; aggressive checks and takes; defensive
 * plays quiet moves; trader swaps pieces off.
 */
export type BotStyle = 'balanced' | 'aggressive' | 'defensive' | 'trader';
export const BOT_STYLES: BotStyle[] = ['balanced', 'aggressive', 'defensive', 'trader'];

/** When a bot says something: a line picked at random from that moment's list. */
export type BotMoment =
  | 'start' | 'check' | 'capture' | 'blunder' | 'good' | 'thinking' | 'winning' | 'losing' | 'takeback' | 'win' | 'lose' | 'draw'
  // its random messages (facts, jokes): one now and then, whatever is going on
  | 'random';
export const BOT_MOMENTS: BotMoment[] = [
  'start', 'check', 'capture', 'blunder', 'good', 'thinking', 'winning', 'losing', 'takeback', 'win', 'lose', 'draw', 'random',
];
export type BotLines = Partial<Record<BotMoment, string[]>>;

export interface Bot {
  id: string;
  name: string;
  /** Emoji: its picture when it has no image (and in plain text). */
  avatar: string;
  /** Its picture: a URL (built-ins: drawn ones in public/bots; the Owner can upload others). */
  pic?: string;
  /**
   * Its opening book: lines of its own moves in SAN, in order, the same as White
   * or Black (e.g. ['d4', 'Bf4', 'e3', 'Nf3']). A move can list choices with a
   * slash ('Bc4/Bb5'). Whatever you play, it plays its line's next move, skipping
   * any it can't play yet; see openingMoves.
   */
  opening?: string[][];
  /** its strength */
  elo: number;
  about: string;
  /** XP for beating it (on top of the XP for a finished game). */
  winXp: number;
  /** its playing style (default balanced) */
  style?: BotStyle;
  /** what it says in the game, by moment */
  lines?: BotLines;
}

/** The built-in bots, before the Owner's changes from the site (applyBotChanges). */
export const BUILTIN_BOTS: Bot[] = [
  { id: 'bot1', name: 'Pebble', avatar: '🐣', elo: 400, about: 'Just learned how the pieces move', winXp: 40 },
  { id: 'bot2', name: 'Sprocket', avatar: '🤖', elo: 800, about: 'Knows the rules, misses a lot', winXp: 70 },
  { id: 'bot3', name: 'Rook-ie', avatar: '🦊', elo: 1200, about: 'A solid club beginner', winXp: 100 },
  { id: 'bot4', name: 'Gambit', avatar: '🦉', elo: 1600, about: 'Sees tactics, punishes loose pieces', winXp: 140 },
  { id: 'bot5', name: 'Bishop Prime', avatar: '🐉', elo: 2000, about: 'Expert: plans, traps and endgames', winXp: 190 },
  { id: 'bot6', name: 'Deep Potato', avatar: '👾', elo: 2500, about: 'Master strength. Good luck', winXp: 250 },
];

/** The built-in bots' lines (the Owner can change them on the site's Owner tools page). */
const DEFAULT_LINES: Record<string, BotLines> = {
  bot1: {
    start: ['Hi! Is the horsey the one that jumps?', 'I just learned this game. Be nice!'],
    capture: ['Ooh, I got one!', 'Yum!'],
    blunder: ['Wait, can I take that?'],
    good: ['Whoa, how did you see that?', 'Ooh, sneaky!'],
    thinking: ['Hmm… which one is the horsey again?'],
    winning: ['Am I… winning? Yay!'],
    losing: ['Uh oh. My pieces keep disappearing.'],
    takeback: ['Do-overs are fine by me!'],
    win: ['I won?! Wow!'],
    lose: ['Good game! You’re really good.'],
    draw: ['Nobody wins? Okay!'],
  },
  bot2: {
    start: ['Booting up… ready to play.', 'Beep boop. Your move, human.'],
    check: ['Check. Beep.'],
    capture: ['Piece acquired.'],
    blunder: ['Error detected in your move.'],
    good: ['Unexpected input. Impressive.'],
    thinking: ['Processing… processing…', 'Calculating. Please wait.'],
    winning: ['Advantage detected. Beep!'],
    losing: ['Warning: position critical.'],
    takeback: ['Rewinding…'],
    win: ['Victory computed.'],
    lose: ['Shutting down in shame.'],
    draw: ['Result: equal. Acceptable.'],
  },
  bot3: {
    start: ['Let’s have a good game!', 'I’ve been practising my openings.'],
    check: ['Check!'],
    capture: ['I’ll take that, thanks.'],
    blunder: ['Hmm, are you sure about that one?'],
    good: ['Nice move!', 'Ooh, good one.'],
    thinking: ['Let me think about this one…'],
    winning: ['I think I’m doing well here!'],
    losing: ['This isn’t going my way…'],
    takeback: ['Sure, take it back.'],
    win: ['Got you this time!'],
    lose: ['Well played. I’ll get you next time.'],
    draw: ['A fair draw.'],
  },
  bot4: {
    start: ['Watch your loose pieces.', 'Shall we?'],
    check: ['Check. Mind your king.'],
    capture: ['A loose piece is a lost piece.'],
    blunder: ['I see something there…'],
    good: ['Sharp. I didn’t see that.'],
    thinking: ['Interesting position…', 'So many tactics here.'],
    winning: ['Your position is crumbling.'],
    losing: ['You’re outplaying me. For now.'],
    takeback: ['Taking it back? Wise.'],
    win: ['Tactics decide games.'],
    lose: ['Impressive. You saw further than me.'],
    draw: ['Balanced to the end.'],
  },
  bot5: {
    start: ['Every move has a plan.', 'Let’s see what you know.'],
    check: ['Check.'],
    blunder: ['That was a mistake.'],
    good: ['A strong move.', 'Precise.'],
    thinking: ['A critical moment.'],
    winning: ['The plan is working.'],
    losing: ['You’ve earned this advantage.'],
    takeback: ['I’ll allow it.'],
    win: ['As planned.'],
    lose: ['You outplayed me. Well done.'],
    draw: ['A draw. Respectable.'],
  },
  bot6: {
    start: ['Good luck. You’ll need it.', 'I’ve calculated this already.'],
    check: ['Check.'],
    blunder: ['Thank you.'],
    good: ['Hm. Not bad.'],
    thinking: ['Calculating every line…'],
    winning: ['Resistance is futile.'],
    losing: ['This was not in my calculations.'],
    takeback: ['It won’t help.'],
    win: ['Inevitable.'],
    lose: ['…How?'],
    draw: ['You held. Not bad.'],
  },
};
for (const b of BUILTIN_BOTS) {
  b.lines = DEFAULT_LINES[b.id] ?? {};
  b.pic = `bots/${b.id}.svg`; // relative to the game's page (public/bots)
}

/** The bots on offer: the built-ins with the Owner's changes (applyBotChanges). */
export let BOTS: Bot[] = BUILTIN_BOTS.slice();
export let BOT_BY_ID: Record<string, Bot> = Object.fromEntries(BOTS.map((b) => [b.id, b]));

/** A bot as the site sends it (GET /api/chess?bots=1), or null if it doesn't look like one. */
function siteBot(raw: unknown): (Bot & { hidden: boolean }) | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string') return null;
  // a deleted built-in: just its id
  if (r.deleted === true) return { ...BUILTIN_BOTS[0], id: r.id, hidden: true };
  // one Elo (an old range [lo, hi] counts as its low end)
  const elo = Number(Array.isArray(r.elo) ? r.elo[0] : r.elo);
  if (typeof r.name !== 'string' || !r.name || !Number.isFinite(elo)) return null;
  const lines: BotLines = {};
  const src = (r.lines && typeof r.lines === 'object' ? r.lines : {}) as Record<string, unknown>;
  for (const m of BOT_MOMENTS) {
    const list = Array.isArray(src[m]) ? (src[m] as unknown[]).filter((t): t is string => typeof t === 'string' && !!t).map((t) => t.slice(0, m === 'random' ? 140 : 80)) : [];
    if (list.length) lines[m] = list;
  }
  // its opening book: a list of lines (an older one-line opening is a list of moves)
  const rawLines = Array.isArray(r.opening) ? (r.opening.every((t) => typeof t === 'string') ? [r.opening] : r.opening) : [];
  const opening = (rawLines as unknown[])
    .filter(Array.isArray)
    .slice(0, 30)
    .map((line) => (line as unknown[]).filter((t): t is string => typeof t === 'string' && /^[A-Za-z0-9+#=/\-]{2,40}$/.test(t)).slice(0, 40))
    .filter((line) => line.length);
  return {
    id: r.id,
    name: r.name.slice(0, 24),
    // an uploaded picture, served by the site (versioned, so it can be cached for good)
    ...(typeof r.pic === 'string' && /^[a-z0-9]{1,16}$/.test(r.pic) ? { pic: `/api/chess?botpic=${encodeURIComponent(r.id)}&v=${r.pic}` } : {}),
    ...(opening.length ? { opening } : {}),
    avatar: typeof r.avatar === 'string' && r.avatar ? r.avatar.slice(0, 8) : '🤖',
    elo: Math.round(Math.max(100, Math.min(3200, elo))),
    about: typeof r.about === 'string' ? r.about.slice(0, 80) : '',
    winXp: Math.max(0, Math.min(500, Number(r.winXp) || 0)),
    style: BOT_STYLES.includes(r.style as BotStyle) ? (r.style as BotStyle) : 'balanced',
    lines,
    hidden: r.hidden === true,
  };
}

/**
 * The Owner's bot changes from the site: a change to a built-in replaces it
 * (hidden or deleted: left out), and new bots come after the built-ins.
 */
export function applyBotChanges(changes: unknown): void {
  const list = (Array.isArray(changes) ? changes : []).map(siteBot).filter((b): b is Bot & { hidden: boolean } => !!b);
  const byId = new Map(list.map((b) => [b.id, b]));
  const out: Bot[] = [];
  for (const b of BUILTIN_BOTS) {
    const c = byId.get(b.id);
    if (!c) out.push(b);
    else if (!c.hidden) out.push({ ...stripHidden(c), pic: c.pic ?? b.pic }); // its drawn picture unless one was uploaded
  }
  for (const c of list) if (!BUILTIN_BOTS.some((b) => b.id === c.id) && !c.hidden) out.push(stripHidden(c));
  BOTS = out;
  BOT_BY_ID = Object.fromEntries(out.map((b) => [b.id, b]));
}
const stripHidden = ({ hidden: _hidden, ...b }: Bot & { hidden: boolean }): Bot => b;

/**
 * One of the bot's random messages it hasn't said yet this game (said: what it
 * has; the pick is added). All said: it starts over. null if it has none.
 */
export function nextRandomLine(bot: Bot, said: Set<string>): string | null {
  const all = bot.lines?.random ?? [];
  if (!all.length) return null;
  let left = all.filter((t) => !said.has(t));
  if (!left.length) {
    for (const t of all) said.delete(t);
    left = all;
  }
  const pick = left[Math.floor(Math.random() * left.length)];
  said.add(pick);
  return pick;
}

/** One of the bot's lines for this moment, or null if it has none. */
export function botLine(bot: Bot, moment: BotMoment): string | null {
  const list = bot.lines?.[moment];
  return list?.length ? list[Math.floor(Math.random() * list.length)] : null;
}

/** This game's Elo for a bot. */
export const pickElo = (bot: Bot) => bot.elo;

/** Below this Stockfish can't limit itself: the bot weakens its own choices. */
const FLOOR = 1320;
/** Stockfish's UCI_Elo stops here; a higher setting would be ignored, so play at this. */
export const CEILING = 3190;

/** 0 at 1320 Elo and up, 1 at 400 and below. */
const weakness = (elo: number) => Math.min(1, Math.max(0, (FLOOR - elo) / (FLOOR - 400)));

/** How the engine should search for a bot of this Elo (a styled bot looks at a few candidates to choose from). */
export function searchFor(elo: number, style: BotStyle = 'balanced'): SearchOptions {
  if (elo >= FLOOR) {
    return { elo: Math.min(elo, CEILING), skill: 20, multiPv: style === 'balanced' ? 1 : 4, depth: 30, movetime: elo >= 2000 ? 900 : 500 };
  }
  const w = weakness(elo);
  return { elo: null, skill: Math.round(3 * (1 - w)), multiPv: 5, depth: Math.max(1, Math.round(8 - 6 * w)), movetime: 250 };
}

/** What a candidate move does, for a bot's style: does it check, does it take, and what. */
export interface MoveTraits {
  check: boolean;
  /** value of the piece taken (pawn 1 … queen 9), 0 if none */
  takes: number;
  /** value of the piece that moves */
  mover: number;
}

/** How much a style likes a move (higher is better). */
function liking(style: BotStyle, t: MoveTraits): number {
  switch (style) {
    case 'aggressive':
      return (t.check ? 2 : 0) + (t.takes ? 1 + t.takes / 10 : 0);
    case 'defensive':
      return t.check || t.takes ? 0 : 1;
    case 'trader':
      // a fair swap: taking something worth about as much as the piece that takes
      return t.takes ? 2 - Math.min(1.5, Math.abs(t.takes - t.mover) / 3) : 0;
    default:
      return 0;
  }
}

/** Among the candidates close to the best (by eval), the one the style likes most. */
function styledPick(elo: number, lines: { uci: string; score: number }[], style: BotStyle, traits: (uci: string) => MoveTraits | null): string {
  const best = lines[0];
  if (style === 'balanced' || Math.abs(best.score) >= 99000) return best.uci;
  const margin = 35 + 60 * weakness(elo); // centipawns a bot will give up for its style
  let pick = best.uci;
  let top = -1;
  for (const l of lines) {
    if (best.score - l.score > margin) continue;
    const t = traits(l.uci);
    if (!t) continue;
    const like = liking(style, t);
    if (like > top) [pick, top] = [l.uci, like];
  }
  return pick;
}

/**
 * The move to play from the engine's candidates (best first). A strong bot
 * plays the best (or, with a style, the near-best move it likes most); a weak
 * one sometimes takes a worse candidate, or (weakest) any legal move. A mate
 * in one is never missed by any bot above 600.
 */
export function chooseMove(
  elo: number,
  lines: { uci: string; score: number }[],
  legal: string[],
  style: BotStyle = 'balanced',
  traits: (uci: string) => MoveTraits | null = () => null,
): string {
  if (lines.length === 0) return legal[0];
  const best = styledPick(elo, lines, style, traits);
  if (elo >= FLOOR) return best;
  const w = weakness(elo);
  if (lines[0].score >= 99999 && elo > 600) return lines[0].uci; // mate in one
  const roll = Math.random();
  if (roll < 0.1 * w && legal.length > 1) return legal[Math.floor(Math.random() * legal.length)]; // a real blunder
  if (roll < 0.1 * w + 0.15 + 0.4 * w && lines.length > 1) {
    // one of the other candidates, the nearer to best the likelier
    const rest = lines.slice(1);
    const weights = rest.map((_, i) => 1 / (i + 1));
    let pick = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < rest.length; i++) {
      pick -= weights[i];
      if (pick <= 0) return rest[i].uci;
    }
  }
  return best;
}

/** A natural wait before the bot's move shows (ms): never instant, a bit longer in sharp positions. */
export function thinkDelay(legalCount: number, inCheck: boolean): number {
  const base = 350 + Math.random() * 600;
  return Math.round(base + Math.min(500, legalCount * 8) + (inCheck ? 250 : 0));
}

/** Tidy SAN for comparing: no check marks or annotations, castling with letter O. */
export const plainSan = (san: string) => san.replace(/[+#!?]/g, '').replace(/0/g, 'O');

/** The choices one opening move allows ('Bc4/Bb5' → Bc4, Bb5), tidied. */
const choices = (token: string) => token.split('/').map(plainSan).filter(Boolean);

/** A move seen from the other side: ranks flipped (Nf3 → Nf6, exd4 → exd5). */
export const mirrorMove = (token: string) => token.replace(/[1-8]/g, (d) => String(9 - Number(d)));

/** Which side a line is written for, from its first move: to rank 5–8 is Black's (d5, Nf6), else White's. */
export function lineSide(line: string[]): 'w' | 'b' {
  const first = choices(line[0] ?? '')[0] ?? '';
  const rank = first.match(/[a-h]([1-8])(?:=[QRBN])?$/)?.[1];
  return rank && Number(rank) >= 5 ? 'b' : 'w';
}

/**
 * The bot's next opening moves (SAN, tidied), whatever you've played, on
 * side ('w' or 'b'); a line written for the other side is played mirrored. mine: its own moves so far; canPlay: whether a move
 * is legal now. Each line is followed in order: its next move that can be
 * played now (moves that can't yet are skipped, and stay skipped). A line drops
 * out once the bot has played something not on it; all lines over: [].
 */
export function openingMoves(bot: Bot, mine: string[], canPlay: (san: string) => boolean = () => true, side: 'w' | 'b' = 'w'): string[] {
  const out = new Set<string>();
  const played = mine.map(plainSan);
  for (const written of bot.opening ?? []) {
    // written for the other side: play its mirror image (d4 Bf4 Nf3 as Black: d5 Bf5 Nf6)
    const line = lineSide(written) === side ? written : written.map(mirrorMove);
    let at = 0; // the first move of the line not yet used
    let fits = true;
    for (const san of played) {
      const j = line.findIndex((token, k) => k >= at && choices(token).includes(san));
      if (j < 0) { fits = false; break; }
      at = j + 1;
    }
    if (!fits) continue;
    for (const token of line.slice(at)) {
      const now = choices(token).filter(canPlay);
      if (now.length) { for (const m of now) out.add(m); break; }
    }
  }
  return [...out];
}
