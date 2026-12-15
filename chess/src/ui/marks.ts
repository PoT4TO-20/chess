// ─────────────────────────────────────────────────────────────────────────────
//  marks.ts: arrows and highlighted squares the player draws on the board.
//
//  Right-click a square to highlight it; right-drag from one square to another
//  to draw an arrow (knight jumps get an L-shaped one). Doing the same again
//  removes it. Hold a key for another colour: none = orange, Shift = green,
//  Ctrl = red, Alt = blue. A left click on the board clears them all.
//
//  Marks are kept by board square, so they stay put when the board flips.
// ─────────────────────────────────────────────────────────────────────────────

import type { Square } from '../types';

export type MarkColor = 'orange' | 'green' | 'red' | 'blue';
export interface Arrow {
  from: Square;
  to: Square;
  color: MarkColor;
}

export interface Marks {
  arrows: Arrow[];
  squares: Map<Square, MarkColor>;
}

export const newMarks = (): Marks => ({ arrows: [], squares: new Map() });
export const hasMarks = (m: Marks): boolean => m.arrows.length > 0 || m.squares.size > 0;

/** The colour for the keys held while drawing. */
export function markColor(e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): MarkColor {
  if (e.altKey) return 'blue';
  if (e.ctrlKey || e.metaKey) return 'red';
  if (e.shiftKey) return 'green';
  return 'orange';
}

/** Draw (or erase) a mark: from === to is a square, else an arrow. The same mark in another colour is recoloured. */
export function toggleMark(m: Marks, from: Square, to: Square, color: MarkColor): void {
  if (from === to) {
    if (m.squares.get(from) === color) m.squares.delete(from);
    else m.squares.set(from, color);
    return;
  }
  const i = m.arrows.findIndex((a) => a.from === from && a.to === to);
  if (i < 0) m.arrows.push({ from, to, color });
  else if (m.arrows[i].color === color) m.arrows.splice(i, 1);
  else m.arrows[i] = { from, to, color };
}

type Pt = [number, number];
type Cell = (sq: Square) => { row: number; col: number };

const SHAFT = 0.19; // in squares
const HEAD_LEN = 0.42;
const HEAD_HALF = 0.3;
const START_GAP = 0.28; // the tail starts a little off the centre of its square
const TIP_GAP = 0.06; // the tip stops just short of the centre of its square
const FILL: Record<MarkColor, string> = {
  orange: 'rgb(255, 170, 0)',
  green: 'rgb(21, 120, 27)',
  red: 'rgb(220, 40, 40)',
  blue: 'rgb(0, 90, 200)',
};

/** The points an arrow passes through, in board cells (0–8, from the top left), from tail to tip. */
export function arrowPoints(from: Square, to: Square, cell: Cell): Pt[] {
  const a = cell(from);
  const b = cell(to);
  const start: Pt = [a.col + 0.5, a.row + 0.5];
  const end: Pt = [b.col + 0.5, b.row + 0.5];
  const dc = Math.abs(b.col - a.col);
  const dr = Math.abs(b.row - a.row);
  const knight = (dc === 1 && dr === 2) || (dc === 2 && dr === 1);
  // a knight's arrow goes the long way first, then turns
  const pts: Pt[] = knight ? [start, dr === 2 ? [start[0], end[1]] : [end[0], start[1]], end] : [start, end];
  // pull the tail off the centre and the tip short of it
  const move = (p: Pt, q: Pt, by: number): Pt => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [p[0] + ((q[0] - p[0]) / len) * by, p[1] + ((q[1] - p[1]) / len) * by];
  };
  pts[0] = move(pts[0], pts[1], START_GAP);
  const n = pts.length - 1;
  pts[n] = move(pts[n], pts[n - 1], TIP_GAP);
  return pts;
}

const f = (n: number) => Number(n.toFixed(3));

function arrowSvg(arrow: Arrow, cell: Cell, preview: boolean): string {
  const pts = arrowPoints(arrow.from, arrow.to, cell);
  const tip = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const len = Math.hypot(tip[0] - prev[0], tip[1] - prev[1]) || 1;
  const ux = (tip[0] - prev[0]) / len;
  const uy = (tip[1] - prev[1]) / len;
  const base: Pt = [tip[0] - ux * HEAD_LEN, tip[1] - uy * HEAD_LEN];
  const shaft = [...pts.slice(0, -1), base].map((p) => `${f(p[0])},${f(p[1])}`).join(' ');
  const head = [tip, [base[0] - uy * HEAD_HALF, base[1] + ux * HEAD_HALF], [base[0] + uy * HEAD_HALF, base[1] - ux * HEAD_HALF]]
    .map((p) => `${f(p[0])},${f(p[1])}`)
    .join(' ');
  const fill = FILL[arrow.color];
  return (
    `<g class="mark-arrow${preview ? ' is-preview' : ''}" fill="${fill}" stroke="${fill}">` +
    `<polyline points="${shaft}" fill="none" stroke-width="${SHAFT}" stroke-linejoin="miter" />` +
    `<polygon points="${head}" stroke="none" /></g>`
  );
}

/** The arrows (plus one being drawn, if any) as SVG, for an overlay with viewBox 0 0 8 8. */
export function marksSvg(m: Marks, cell: Cell, drawing: Arrow | null = null): string {
  const arrows = m.arrows.filter((a) => !(drawing && a.from === drawing.from && a.to === drawing.to));
  return [...arrows.map((a) => arrowSvg(a, cell, false)), drawing && drawing.from !== drawing.to ? arrowSvg(drawing, cell, true) : '']
    .filter(Boolean)
    .join('');
}

/** The fill behind a highlighted square. */
export const squareFill = (c: MarkColor): string => FILL[c].replace('rgb', 'rgba').replace(')', ', 0.6)');
