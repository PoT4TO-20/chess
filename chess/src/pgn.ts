// Reading and writing a game as text: PGN, the format chess.com and Lichess give
// you, or just its moves. The Review tab's paste box and the review's Copy button.
// Every move is played on our own rules, so only a legal game gets through.

import { Game } from './game';
import { START_FEN, type Color, type Move, type PieceType } from './types';
import { toSan } from './ui/notation';

export type Score = '1-0' | '0-1' | '1/2-1/2' | '*';

export interface ParsedGame {
  ok: true;
  fen: string;
  moves: Move[];
  names: Record<Color, string>;
  /** In words: "Checkmate: Ann wins", "Draw", "Unfinished game"… */
  result: string;
  score: Score;
  /** There was another game after this one in the text. */
  more: boolean;
}
export type ParseResult = ParsedGame | { ok: false; error: string };

const MAX_TEXT = 200_000;
const MAX_PLIES = 600;
const MAX_NAME = 40;
const DEFAULT_NAMES: Record<Color, string> = { w: 'White', b: 'Black' };
const fail = (error: string): ParseResult => ({ ok: false, error });

/** The text with one way of writing things: plain dashes and spaces, letters for piece symbols. */
function tidy(text: string): string {
  return text
    .replace(/[\uFEFF\u200B-\u200F\uFE0E\uFE0F]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/½/g, '1/2')
    .replace(/…/g, '...')
    .replace(/[♔♚]/g, 'K').replace(/[♕♛]/g, 'Q').replace(/[♖♜]/g, 'R').replace(/[♗♝]/g, 'B').replace(/[♘♞]/g, 'N').replace(/[♙♟]/g, '');
}

interface Pieces {
  tags: Record<string, string>;
  /** Everything that should be a move, in order. */
  tokens: string[];
  score: Score | null;
  more: boolean;
}

/** Splits the first game into its tags and moves, leaving out comments, variations, clocks and marks. */
function split(text: string): Pieces {
  const out: Pieces = { tags: {}, tokens: [], score: null, more: false };
  const tag = /\[\s*(\w+)\s+"(.*?)"\s*\]/y;
  const word = /[^\s,{}()[\];]+/y;
  let i = 0;
  const skipTo = (end: string) => {
    const at = text.indexOf(end, i);
    i = at < 0 ? text.length : at + 1;
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') skipTo('}');
    else if (ch === ';' || (ch === '%' && (i === 0 || text[i - 1] === '\n'))) skipTo('\n');
    else if (ch === '(') {
      let depth = 0;
      do {
        if (text[i] === '{') { skipTo('}'); continue; }
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
        i++;
      } while (depth > 0 && i < text.length);
    } else if (ch === '[') {
      tag.lastIndex = i;
      const m = tag.exec(text);
      if (!m) { skipTo(']'); continue; }
      if (out.tokens.length || out.score) { out.more = true; break; }
      out.tags[m[1].toLowerCase()] = m[2].replace(/\\(["\\])/g, '$1').trim();
      i = tag.lastIndex;
    } else {
      word.lastIndex = i;
      const m = word.exec(text);
      if (!m) { i++; continue; }
      i = word.lastIndex;
      let t = m[0];
      if (/^(1-0|0-1|1\/2-1\/2|1\/2|\*)$/.test(t)) {
        if (out.score) { out.more = true; break; }
        out.score = t === '1/2' ? '1/2-1/2' : (t as Score);
        continue;
      }
      if (/^\d+(:\d+)+(\.\d+)?$/.test(t) || /^\d+(\.\d+)?s$/.test(t)) continue; // a clock
      t = t.replace(/^\d+\.+/, '').replace(/^\.+/, ''); // "1.e4", "1...e5"
      if (!t || /^\d+$/.test(t) || /^\$\d+$/.test(t) || /^[!?=+\-±∓∞#]+$/.test(t) || /^e\.?p\.?$/i.test(t)) continue;
      if (out.score) { out.more = true; break; } // moves after the result: another game
      out.tokens.push(t);
    }
  }
  return out;
}

const fileOf = (sq: number) => 'abcdefgh'[sq % 8];
const rankOf = (sq: number) => String(Math.floor(sq / 8) + 1);

/** The legal moves a written move can mean: SAN ("Nbd7", "exd8=Q+"), long ("Ng1-f3") or coordinates ("e2e4"). */
function matching(text: string, legal: Move[]): Move[] {
  const t = text.replace(/(e\.p\.?)$/i, '').replace(/[+#!?]+$/, '');
  if (/^[0Oo]-?[0Oo](-?[0Oo])?$/.test(t)) {
    const short = t.replace(/-/g, '').length === 2;
    return legal.filter((m) => m.flag === 'castle' && (m.to > m.from) === short);
  }
  // without a piece named, a pawn that reaches the end becomes a queen
  const promoted = (moves: Move[], to: string | undefined) => {
    const want = (to?.toLowerCase() ?? 'q') as PieceType;
    return moves.filter((m) => (m.promotion ? m.promotion === want : !to));
  };
  const c = /^([a-h])([1-8])[-x]?([a-h])([1-8])=?([qrbn])?$/i.exec(t);
  if (c) {
    const from = (c[1] + c[2]).toLowerCase(), to = (c[3] + c[4]).toLowerCase();
    return promoted(legal.filter((m) => fileOf(m.from) + rankOf(m.from) === from && fileOf(m.to) + rankOf(m.to) === to), c[5]);
  }
  const s = /^([KQRBN]?)([a-h]?)([1-8]?)[x:-]?([a-h])([1-8])=?([QRBNqrbn])?$/.exec(t);
  if (!s) return /^[kqrn][a-h1-8x]/.test(t) ? matching(t[0].toUpperCase() + t.slice(1), legal) : [];
  const piece = (s[1].toLowerCase() || 'p') as PieceType;
  return promoted(
    legal.filter((m) => m.piece === piece && (!s[2] || fileOf(m.from) === s[2]) && (!s[3] || rankOf(m.from) === s[3]) && fileOf(m.to) === s[4] && rankOf(m.to) === s[5]),
    s[6],
  );
}

/** A start position from a FEN tag, or null if it can't be played. */
function readFen(fen: string): string | null {
  const parts = fen.split(/\s+/);
  const [board, side = 'w', castling = '-', ep = '-', half = '0', full = '1'] = parts;
  if (!/^[wb]$/.test(side) || !/^(-|[KQkq]+)$/.test(castling) || !/^(-|[a-h][36])$/.test(ep)) return null;
  const rows = board.split('/');
  if ((board.match(/K/g) ?? []).length !== 1 || (board.match(/k/g) ?? []).length !== 1) return null;
  if (/p/i.test(rows[0] ?? '') || /p/i.test(rows[7] ?? '')) return null;
  try {
    // the side that just moved can't be in check: nobody may take a king
    if (new Game(`${board} ${side}`).legalMoves().some((m) => m.captured === 'k')) return null;
  } catch {
    return null;
  }
  return [board, side, castling, ep, /^\d+$/.test(half) ? half : '0', /^[1-9]\d*$/.test(full) ? full : '1'].join(' ');
}

/** The number of a position's next move, and whose it is. */
export function firstMove(fen: string): { number: number; black: boolean } {
  const parts = fen.split(/\s+/);
  return { number: Number(parts[5]) || 1, black: parts[1] === 'b' };
}

const nameFrom = (tag: string | undefined, color: Color) => {
  const name = (tag ?? '').replace(/\s+/g, ' ').trim();
  return !name || /^\?+$/.test(name) ? DEFAULT_NAMES[color] : name.slice(0, MAX_NAME);
};

/** The score a finished position has by itself, or null while it could go on. */
export function scoreOf(game: Game): Score | null {
  const st = game.status();
  if (st.kind === 'playing') return null;
  if (st.kind === 'checkmate') return st.winner === 'w' ? '1-0' : '0-1';
  return '1/2-1/2';
}

export function parseGame(raw: string): ParseResult {
  if (!raw.trim()) return fail('Paste a game first.');
  if (raw.length > MAX_TEXT) return fail('That’s too much text. Paste one game at a time.');
  const { tags, tokens, score: written, more } = split(tidy(raw));

  const variant = (tags.variant ?? '').toLowerCase();
  if (variant && !/^(standard|chess|normal|from position)$/.test(variant)) return fail(`Only standard chess can be reviewed, not ${tags.variant}.`);
  let fen: string = START_FEN;
  if (tags.fen) {
    const own = readFen(tags.fen);
    if (!own) return fail('The start position in this game can’t be read.');
    fen = own;
  }
  if (!tokens.length) return fail('There are no moves in that text.');
  if (tokens.length > MAX_PLIES) return fail(`That game is too long: the most is ${MAX_PLIES / 2} moves each.`);

  const game = new Game(fen);
  const moves: Move[] = [];
  const first = firstMove(fen);
  for (const token of tokens) {
    const found = matching(token, game.legalMoves());
    if (found.length !== 1) {
      const number = first.number + Math.floor((moves.length + (first.black ? 1 : 0)) / 2);
      const where = `move ${number} for ${game.turn() === 'w' ? 'White' : 'Black'}: ${token.slice(0, 20)}`;
      return fail(found.length ? `Two pieces could play ${where}.` : `Couldn’t read ${where}`);
    }
    game.makeMove(found[0]);
    moves.push(found[0]);
  }

  const names = { w: nameFrom(tags.white, 'w'), b: nameFrom(tags.black, 'b') };
  const tagged = /^(1-0|0-1|1\/2-1\/2)$/.test(tags.result ?? '') ? (tags.result as Score) : null;
  const end = game.status();
  const decided = end.kind === 'checkmate' || end.kind === 'stalemate' ? scoreOf(game) : null;
  const score: Score = decided ?? tagged ?? (written && written !== '*' ? written : null) ?? scoreOf(game) ?? '*';
  const winner = score === '1-0' ? names.w : score === '0-1' ? names.b : null;
  // chess.com says how it ended: "Ann won by resignation"
  const told = /\b(won|drawn)\b/i.test(tags.termination ?? '') ? tags.termination.slice(0, 80) : null;
  const result =
    end.kind === 'checkmate' ? `Checkmate: ${winner} wins`
    : end.kind === 'stalemate' ? 'Stalemate: Draw'
    : score === '*' ? 'Unfinished game'
    : told ?? (winner ? `${winner} wins` : 'Draw');
  return { ok: true, fen, moves, names, result, score, more };
}

/** A game as PGN. */
export function toPgn(g: { fen: string; moves: Move[]; names: Record<Color, string>; score?: Score }): string {
  const game = new Game(g.fen);
  const first = firstMove(g.fen);
  const words: string[] = [];
  g.moves.forEach((move, i) => {
    const ply = i + (first.black ? 1 : 0);
    const number = first.number + Math.floor(ply / 2);
    if (ply % 2 === 0) words.push(`${number}.`);
    else if (i === 0) words.push(`${number}...`);
    const legal = game.legalMoves();
    game.makeMove(move);
    words.push(toSan(move, legal, game.status()));
  });
  const score = scoreOf(game) ?? g.score ?? '*';
  words.push(score);
  const lines = [''];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last && last.length + w.length >= 80) lines.push(w);
    else lines[lines.length - 1] = last ? `${last} ${w}` : w;
  }
  const tag = (k: string, v: string) => `[${k} "${v.replace(/\s+/g, ' ').replace(/(["\\])/g, '\\$1')}"]`;
  const head = [
    tag('Event', 'Potato Cavern game'), tag('Site', 'https://potato-me.com'), tag('Date', '????.??.??'), tag('Round', '-'),
    tag('White', g.names.w), tag('Black', g.names.b), tag('Result', score),
    ...(g.fen === START_FEN ? [] : [tag('SetUp', '1'), tag('FEN', g.fen)]),
  ];
  return `${head.join('\n')}\n\n${lines.join('\n')}\n`;
}
