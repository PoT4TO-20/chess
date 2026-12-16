// ─────────────────────────────────────────────────────────────────────────────
//  fx.ts: game feel. Popouts over the board (CHECK, CHECKMATE!, a puzzle
//  streak), small bursts of particles (captures, mate) and a shake on mate.
//  Settings › Effects: Full; Reduced (popouts only, no particles or shake);
//  Off (nothing). It starts at Reduced with prefers-reduced-motion.
// ─────────────────────────────────────────────────────────────────────────────

import { fxLevel } from './menu';

const frame = () => document.querySelector<HTMLElement>('.board-frame');

/** A word over the board for a moment. kind: the colour (check, mate, draw, streak). */
export function popout(text: string, kind: 'check' | 'mate' | 'draw' | 'streak' | 'good' = 'good'): void {
  const host = frame();
  if (!host || fxLevel() === 'off') return;
  host.querySelectorAll(`.fx-pop.${kind}`).forEach((el) => el.remove());
  const el = document.createElement('div');
  el.className = `fx-pop ${kind}`;
  el.setAttribute('aria-hidden', 'true');
  el.textContent = text;
  host.append(el);
  el.addEventListener('animationend', () => el.remove());
  setTimeout(() => el.remove(), 2500);
}

/** Particles flying out from the middle of `target` (a square, or the board). */
export function burst(target: Element | null, colors: string[], count = 14, spread = 1): void {
  if (!target || fxLevel() !== 'full') return;
  const r = target.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const size = Math.max(4, Math.min(r.width, r.height) * (spread > 1 ? 0.03 : 0.11));
  for (let i = 0; i < count; i++) {
    const p = document.createElement('span');
    p.className = 'fx-bit';
    const a = Math.random() * Math.PI * 2;
    const dist = (0.6 + Math.random() * 0.8) * Math.max(r.width, r.height) * 0.55 * spread;
    const s = size * (0.6 + Math.random() * 0.8);
    Object.assign(p.style, {
      left: `${cx - s / 2}px`,
      top: `${cy - s / 2}px`,
      width: `${s}px`,
      height: `${s}px`,
      background: colors[i % colors.length],
    });
    document.body.append(p);
    const anim = p.animate(
      [
        { transform: 'translate(0, 0) scale(1) rotate(0deg)', opacity: 1 },
        { transform: `translate(${Math.cos(a) * dist}px, ${Math.sin(a) * dist + dist * 0.25}px) scale(0.3) rotate(${Math.random() * 360}deg)`, opacity: 0 },
      ],
      { duration: 500 + Math.random() * 450, easing: 'cubic-bezier(.15,.7,.3,1)' },
    );
    anim.onfinish = () => p.remove();
    setTimeout(() => p.remove(), 1200);
  }
}

/** A short shake of the board. */
export function shake(): void {
  const host = frame();
  if (!host || fxLevel() !== 'full') return;
  host.classList.remove('fx-shake');
  void host.offsetWidth;
  host.classList.add('fx-shake');
  setTimeout(() => host.classList.remove('fx-shake'), 600);
}

export const PIECE_COLORS = { w: ['#fbf8f1', '#e7dcc4', '#ffffff'], b: ['#3a3631', '#22201d', '#5a544c'] } as const;
export const GOLD = ['#efe6d2', '#f7f1e3', '#d9d0bd'];
