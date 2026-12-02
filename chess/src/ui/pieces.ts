// Piece artwork: the Staunty set by sadsnake1 (CC BY-NC-SA 4.0, see pieces/staunty/LICENSE.md).

import type { Piece } from '../types';

const files = import.meta.glob<string>('./pieces/staunty/*.svg', { eager: true, query: '?url', import: 'default' });

/** "wN" → image URL */
const URLS: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) {
  const name = /([wb][KQRBNP])\.svg$/.exec(path)?.[1];
  if (name) URLS[name] = url;
}

export function pieceUrl(piece: Piece): string {
  return URLS[piece.color + piece.type.toUpperCase()];
}
