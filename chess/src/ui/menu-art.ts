// ─────────────────────────────────────────────────────────────────────────────
//  menu-art.ts: how the menus look and move.
//
//  - Piece buttons (.pc-btn): three outlines of one chess piece, layered and
//    gently swaying (each button gets a piece at random; its three layers are
//    the same piece), the button's icon in the middle, a few tiny pieces
//    drifting round it. The outlines are masks (pieces/outline/*.svg), so the
//    colours come from CSS.
//  - Behind the menus: pieces of the current set drifting down (#menu-fall).
//  - Opening a screen: the pressed button's outlines swell and fade, and the
//    new screen's buttons come in one after another.
//  Effects Off (or reduced motion) keeps everything still.
// ─────────────────────────────────────────────────────────────────────────────

import type { PieceType } from '../types';
import { fxLevel } from './menu';
import { outlineUrl, pieceUrl } from './pieces';

const TYPES: PieceType[] = ['k', 'q', 'r', 'b', 'n', 'p'];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const still = () => fxLevel() === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Stroke icons on a 48×48 grid (the middle of a piece button). */
const ICONS: Record<string, string> = {
  play: '<path d="M18 12 37 24 18 36z"/>',
  puzzle: '<path d="M11 15h8a4.5 4.5 0 1 1 9 0h8v8a4.5 4.5 0 1 1 0 9v8H28a4.5 4.5 0 1 0-9 0h-8z"/>',
  daily: '<path d="M9 13h30v26H9z"/><path d="M9 21h30M17 8v9M31 8v9"/><path d="m18 30 4.5 4.5L31 26"/>',
  skins:
    '<path d="M24 8a16 16 0 1 0 0 32c2.5 0 3.2-2.2 2-3.8s-.8-3.7 1.8-3.7H32a8 8 0 0 0 8-8C40 15 32.8 8 24 8z"/><circle cx="16" cy="22" r="2.2"/><circle cx="21" cy="15" r="2.2"/><circle cx="29" cy="15" r="2.2"/><circle cx="33.5" cy="22" r="2.2"/>',
  settings:
    '<circle cx="24" cy="24" r="5.5"/><circle cx="24" cy="24" r="11.5"/><path d="M24 7v5M24 36v5M7 24h5M36 24h5M12 12l3.5 3.5M32.5 32.5 36 36M12 36l3.5-3.5M32.5 15.5 36 12"/>',
  people: '<circle cx="18" cy="17" r="5.5"/><path d="M7 37a11 11 0 0 1 22 0z"/><circle cx="32" cy="15" r="4.5"/><path d="M29 25.5A9 9 0 0 1 41 34h-9"/>',
  bot: '<path d="M12 18h24v18H12z"/><path d="M24 18v-6"/><circle cx="24" cy="10" r="2"/><path d="M19 26h.01M29 26h.01M19 31h10M8 24v6M40 24v6"/>',
  globe: '<circle cx="24" cy="24" r="15"/><path d="M9 24h30"/><path d="M24 9c-5 4-7.5 9-7.5 15S19 35 24 39c5-4 7.5-9 7.5-15S29 13 24 9z"/>',
  shield: '<path d="M24 6 39 11.5V23c0 9.5-6.5 15.5-15 19-8.5-3.5-15-9.5-15-19V11.5z"/><path d="M24 6v36"/>',
  smile: '<circle cx="24" cy="24" r="15"/><path d="M17 28c2 3 4.5 4.3 7 4.3s5-1.3 7-4.3M19 20h.01M29 20h.01"/>',
  check: '<path d="m13 25 7.5 7.5L35 17"/>',
  cross: '<path d="m15 15 18 18M33 15 15 33"/>',
};

/** Dress a piece button: its piece (random unless data-piece says), three outlines, the icon, the drifting bits. */
function dress(btn: HTMLElement, avoid: Set<PieceType>): void {
  let frame = btn.querySelector<HTMLElement>(':scope > .pc');
  if (!frame) {
    frame = document.createElement('span');
    frame.className = 'pc';
    btn.prepend(frame);
  }
  const fixed = btn.dataset.piece as PieceType | undefined;
  const choices = TYPES.filter((t) => !avoid.has(t));
  const type = fixed ?? choices[Math.floor(Math.random() * choices.length)] ?? 'n';
  avoid.add(type);
  frame.style.setProperty('--piece', `url("${outlineUrl(type)}")`);
  const icon = ICONS[btn.dataset.icon ?? ''];
  frame.innerHTML =
    '<i></i><i></i><i></i>' +
    (icon ? `<svg class="ic" viewBox="0 0 48 48" aria-hidden="true">${icon}</svg>` : '') +
    (btn.dataset.badge ? `<b class="pc-badge">${btn.dataset.badge}</b>` : '');
  // tiny pieces drifting round it, any type
  for (let k = 0; k < 3; k++) {
    const a = rnd(0, Math.PI * 2);
    const r = rnd(58, 74);
    const bit = document.createElement('span');
    bit.className = 'pc-bit';
    bit.style.cssText =
      `--bit:url("${outlineUrl(TYPES[Math.floor(Math.random() * TYPES.length)])}");` +
      `--x:${(50 + Math.cos(a) * r).toFixed(1)}%;--y:${(50 + Math.sin(a) * r).toFixed(1)}%;` +
      `--r:${Math.floor(rnd(-30, 30))}deg;--t:${rnd(5, 9).toFixed(1)}s;--d:${(-rnd(0, 8)).toFixed(1)}s;` +
      `--dx:${rnd(-9, 9).toFixed(0)}px;--dy:${rnd(-12, 6).toFixed(0)}px`;
    frame.append(bit);
  }
}

/** Dress every piece button in `scope` (neighbours get different pieces where they can). */
export function dressButtons(scope: ParentNode): void {
  for (const row of scope.querySelectorAll<HTMLElement>('.pc-row')) {
    const used = new Set<PieceType>();
    for (const btn of row.querySelectorAll<HTMLElement>('.pc-btn')) {
      if (used.size >= TYPES.length - 1) used.clear();
      dress(btn, used);
    }
  }
}

/** The pressed button's outlines swell and fade (the way into the next screen). */
export function launchFrom(btn: HTMLElement): void {
  const frame = btn.querySelector<HTMLElement>(':scope > .pc');
  if (!frame || fxLevel() === 'off' || still()) return;
  const r = frame.getBoundingClientRect();
  const ghost = frame.cloneNode(true) as HTMLElement;
  ghost.classList.add('pc-launch');
  ghost.querySelectorAll('.pc-bit, .ic, .pc-badge').forEach((el) => el.remove());
  Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  document.body.append(ghost);
  ghost.addEventListener('animationend', () => ghost.remove());
  setTimeout(() => ghost.remove(), 900);
}

/** The new screen's buttons come in one by one. */
export function enterScreen(el: HTMLElement): void {
  if (still()) return;
  el.classList.remove('entering');
  void el.offsetWidth; // restart the animation
  el.classList.add('entering');
  el.querySelectorAll<HTMLElement>('.pc-btn').forEach((b, i) => b.style.setProperty('--i', String(i)));
}

// ── Pieces drifting down behind the menus ──
interface Faller {
  img: HTMLImageElement;
  x: number;
  y: number;
  size: number;
  speed: number;
  spin: number;
  angle: number;
  alpha: number;
}
const images = new Map<string, HTMLImageElement>();
function image(url: string): HTMLImageElement {
  let img = images.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    images.set(url, img);
  }
  return img;
}
function newFaller(w: number, h: number, anywhere: boolean): Faller {
  const type = TYPES[Math.floor(Math.random() * TYPES.length)];
  const color = Math.random() < 0.5 ? 'w' : 'b';
  const size = rnd(34, 86);
  return {
    img: image(pieceUrl({ type, color })),
    x: rnd(0, w),
    y: anywhere ? rnd(-size, h) : -size - rnd(0, h * 0.3),
    size,
    speed: rnd(8, 22) * (size / 60),
    spin: rnd(-0.25, 0.25),
    angle: rnd(-0.4, 0.4),
    alpha: rnd(0.06, 0.16),
  };
}

/** Pieces drifting down on `canvas` until the returned function is called. */
export function startFall(canvas: HTMLCanvasElement): () => void {
  let raf = 0;
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const fit = () => {
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
  };
  fit();
  const w = () => canvas.clientWidth;
  const h = () => canvas.clientHeight;
  const fallers = Array.from({ length: 16 }, () => newFaller(w(), h(), true));
  let last = performance.now();
  const draw = (now: number) => {
    if (canvas.width !== canvas.clientWidth * dpr || canvas.height !== canvas.clientHeight * dpr) fit();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w(), h());
    const moving = !still();
    for (let i = 0; i < fallers.length; i++) {
      const f = fallers[i];
      if (moving) {
        f.y += f.speed * dt;
        f.angle += f.spin * dt;
        if (f.y > h() + f.size) fallers[i] = newFaller(w(), h(), false);
      }
      if (!f.img.complete) continue;
      ctx.save();
      ctx.globalAlpha = f.alpha;
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);
      ctx.drawImage(f.img, -f.size / 2, -f.size / 2, f.size, f.size);
      ctx.restore();
    }
    raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(raf);
}
