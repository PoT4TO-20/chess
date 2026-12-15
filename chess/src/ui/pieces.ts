// Piece artwork: the game's own sets, drawn by scripts/make-pieces.mjs
// (free to use anywhere; re-run the script to regenerate src/ui/pieces/).
//   classic, flat, neon: the sets to play with (Skins; the choice is kept in this browser)
//   outline: one outline per piece type, used as a mask by the menu buttons (menu-art.ts)

import type { Piece, PieceType } from '../types';

export const PIECE_SETS = [
  { id: 'classic', label: 'Classic' },
  { id: 'flat', label: 'Flat' },
  { id: 'neon', label: 'Neon' },
] as const;
export type PieceSet = (typeof PIECE_SETS)[number]['id'];

const files = import.meta.glob<string>('./pieces/*/*.svg', { eager: true, query: '?url', import: 'default' });

/** "classic/wN" → image URL; "outline/N" too */
const URLS: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) {
  const m = /\/pieces\/(\w+)\/([wb]?[KQRBNP])\.svg$/.exec(path);
  if (m) URLS[`${m[1]}/${m[2]}`] = url;
}

const KEY = 'chess:pieces';
let current: PieceSet = 'classic';
try {
  const saved = localStorage.getItem(KEY);
  if (PIECE_SETS.some((s) => s.id === saved)) current = saved as PieceSet;
} catch {
  /* storage blocked */
}

export const pieceSet = (): PieceSet => current;
export function setPieceSet(id: string): boolean {
  if (!PIECE_SETS.some((s) => s.id === id) || id === current) return false;
  current = id as PieceSet;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* fine */
  }
  return true;
}

export function pieceUrl(piece: Piece, set: PieceSet = current): string {
  return URLS[`${set}/${piece.color}${piece.type.toUpperCase()}`];
}

/** The outline of a piece type, black on transparent: for CSS masks. */
export const outlineUrl = (type: PieceType): string => URLS[`outline/${type.toUpperCase()}`];

/** Every set has all twelve pieces (tests). */
export const setComplete = (set: string): boolean =>
  ['w', 'b'].every((c) => ['K', 'Q', 'R', 'B', 'N', 'P'].every((t) => URLS[`${set}/${c}${t}`]));
