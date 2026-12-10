// ─────────────────────────────────────────────────────────────────────────────
//  Pieces sliding between squares.
//
//  render() rebuilds the board from scratch, so a slide isn't tied to one DOM
//  element: we remember "a piece went from A to B at time T", and after every
//  render the piece now on B is animated from A, picking up where it left off.
//  That way a re-render mid-slide (e.g. a premove firing right after the
//  opponent's move) doesn't restart or cut the animation.
// ─────────────────────────────────────────────────────────────────────────────

import type { Square } from '../types';

const DURATION_MS = 180;
const EASING = 'cubic-bezier(0.25, 0.8, 0.35, 1)';

interface Slide {
  from: Square;
  to: Square;
  start: number;
}

let slides: Slide[] = [];
/** Settings → Piece animation (ui/menu.ts): off, pieces jump straight to their square. */
let enabled = true;
export function setSlidesEnabled(on: boolean): void {
  enabled = on;
  if (!on) slides = [];
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** Remember that a piece moved from `from` to `to`; the next render animates it. */
export function queueSlide(from: Square, to: Square): void {
  if (from === to || !enabled || reducedMotion()) return;
  const now = performance.now();
  // A newer slide onto the same square replaces an older one.
  slides = slides.filter((s) => s.to !== to && now - s.start < DURATION_MS);
  slides.push({ from, to, start: now });
}

/** Forget pending slides (new game, resync…). */
export function clearSlides(): void {
  slides = [];
}

/**
 * Animate every slide that is still in progress. Call after the board is rendered.
 * @param pieceAt  the piece element currently drawn on a square (or null)
 * @param cellOf   a square's screen cell (respects board flipping)
 */
export function applySlides(
  pieceAt: (sq: Square) => HTMLElement | null,
  cellOf: (sq: Square) => { row: number; col: number },
): void {
  const now = performance.now();
  slides = slides.filter((s) => now - s.start < DURATION_MS);
  for (const s of slides) {
    const el = pieceAt(s.to);
    if (!el) continue;
    const a = cellOf(s.from);
    const b = cellOf(s.to);
    // The piece fills its square, so 100% = one square.
    const offset = `translate(${(a.col - b.col) * 100}%, ${(a.row - b.row) * 100}%)`;
    el.style.zIndex = '5'; // glide over other pieces
    const anim = el.animate([{ transform: offset }, { transform: 'translate(0, 0)' }], {
      duration: DURATION_MS,
      easing: EASING,
    });
    anim.currentTime = now - s.start;
    anim.onfinish = () => (el.style.zIndex = '');
  }
}
