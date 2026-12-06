// Piece artwork: the game's own classic set, drawn by scripts/make-pieces.mjs
// (free to use anywhere; re-run the script to regenerate pieces/classic/).

import type { Piece } from '../types';

const files = import.meta.glob<string>('./pieces/classic/*.svg', { eager: true, query: '?url', import: 'default' });

/** "wN" → image URL */
const URLS: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) {
  const name = /([wb][KQRBNP])\.svg$/.exec(path)?.[1];
  if (name) URLS[name] = url;
}

export function pieceUrl(piece: Piece): string {
  return URLS[piece.color + piece.type.toUpperCase()];
}
