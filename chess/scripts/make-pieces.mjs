// Draws the game's own chess pieces and writes each set to src/ui/pieces/<set>/
// as wK.svg … bP.svg (the outline set, for the menus: K.svg … P.svg).
//
//   node scripts/make-pieces.mjs
//
// Every piece is drawn once, as a list of shapes on a 45×45 canvas; the white
// and black files are the same shapes in two colourings. This artwork was made
// for this game, so it can be used anywhere (no outside licence).

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';


// Shared parts: the stepped base every piece stands on
const PLINTH = 'M9.5 39.6h26v-2.7c0-1-.8-1.8-1.8-1.8H11.3c-1 0-1.8.8-1.8 1.8z';
const STEP = 'M12.4 35.1h20.2l-1.3-2.6H13.7z';
// a rounded collar (ring) at height y, half-width w
const collar = (y, w) => `M${22.5 - w} ${y + 1.3}h${2 * w}a1.3 1.3 0 0 0 0-2.6h${-2 * w}a1.3 1.3 0 0 0 0 2.6z`;

// Each piece: shapes from back to front. kind: 'fill' (filled + outlined),
// 'line' (an inner detail line), 'dot' (a small accent, e.g. an eye),
// 'shine' (candle light caught on a round part: the classic set only)
const PIECES = {
  P: [
    ['fill', 'M19.7 19.4c0 5.3-2.5 9.8-5.1 13.1h15.8c-2.6-3.3-5.1-7.8-5.1-13.1z'],
    ['fill', collar(18.3, 5.4)],
    ['fill', 'M22.5 7.1a5.4 5.4 0 1 1 0 10.8a5.4 5.4 0 1 1 0-10.8z'],
    ['shine', 'M20.6 8.9c-1.7.8-2.7 2.3-2.5 3.8c1.5-.3 3-1.9 2.5-3.8z'],
    ['shine', 'M20.9 21.4c-.4 3.6-1.6 7-3.5 10h1.4c1.7-3 2.7-6.3 2.9-10z'],
    ['fill', STEP],
    ['fill', PLINTH],
  ],
  R: [
    ['fill', 'M15.6 16.8h13.8l1.1 15.7H14.5z'],
    ['fill', 'M13.6 14.4h17.8l-1.8 2.6H15.4z'],
    ['fill', 'M12.4 7.6h4.2v2.8h2.9V7.6h6v2.8h2.9V7.6h4.2v6.8H12.4z'],
    ['line', 'M15.4 21.2h14.2M15 28h15'],
    ['shine', 'M17.2 18.2h1.6l-.5 13.3h-1.9z'],
    ['fill', STEP],
    ['fill', PLINTH],
  ],
  N: [
    // a horse's head and neck in profile, looking left, with a flowing mane
    ['fill', 'M14.4 32.5C15.2 28 18.2 25.4 20.7 22.7C17.7 23.5 15.1 24.7 12.5 25.7C11 26.3 9.5 25.4 9.3 23.7C9.1 22.1 9.2 21 9.8 19.8C11.8 16.2 14.2 13.4 17.1 11.4L18.7 8.1L20 4.3L22.6 8.3C27.7 9.2 31.7 13 32.7 18.6C33.5 23.6 32.7 28.4 31.3 32.5Z'],
    ['line', 'M23.6 9.8c3.5 1.7 6 5.3 6.7 10.2M24.2 14.6c2 1.3 3.3 3.4 3.7 6.2'],
    ['line', 'M9.8 23.5l2.5-.5'],
    ['shine', 'M18.9 12.3c-2.6 1.7-4.9 4.2-6.5 7.1c2.7-1 5.4-3.7 6.5-7.1z'],
    ['dot', 'M16.1 13.7a1.15 1.15 0 1 1 0 2.3a1.15 1.15 0 1 1 0-2.3z'],
    ['dot', 'M11.3 20.4a.7.7 0 1 1 0 1.4a.7.7 0 1 1 0-1.4z'],
    ['fill', STEP],
    ['fill', PLINTH],
  ],
  B: [
    ['fill', 'M18.7 27c0 2.1-1.7 4.1-4 5.5h15.6c-2.3-1.4-4-3.4-4-5.5z'],
    ['fill', collar(25.7, 5.9)],
    ['fill', 'M22.5 9.2c-4.7 3.4-7.1 7.1-7.1 10.7c0 3.3 2.7 5.1 7.1 5.1s7.1-1.8 7.1-5.1c0-3.6-2.4-7.3-7.1-10.7z'],
    ['line', 'M24.9 13.2l-3.9 5.6'],
    ['shine', 'M20.8 12.6c-2.4 2.2-3.7 4.8-3.6 7.2c1.9-1.3 3.4-4.2 3.6-7.2z'],
    ['fill', 'M22.5 4.8a2.2 2.2 0 1 1 0 4.4a2.2 2.2 0 1 1 0-4.4z'],
    ['fill', STEP],
    ['fill', PLINTH],
  ],
  Q: [
    ['fill', 'M17.4 28.8c-.6 1.5-1.6 2.7-2.9 3.7h16c-1.3-1-2.3-2.2-2.9-3.7z'],
    ['fill', collar(27.5, 7.3)],
    // a crown with five points
    ['fill', 'M14.6 26.2L12 13.4L17.3 21L17.6 10.8L21 20.1L22.5 9.2L24 20.1L27.4 10.8L27.7 21L33 13.4L30.4 26.2Z'],
    ['line', 'M14.4 23.4h16.2'],
    ['shine', 'M16.2 24.5l-1.2-5.4l2.5 3.3v2.1z'],
    ...[[12, 13.4], [17.6, 10.8], [22.5, 9.2], [27.4, 10.8], [33, 13.4]].map(([x, y]) => ['fill', `M${x} ${y - 1.8}a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6z`]),
    ['fill', STEP],
    ['fill', PLINTH],
  ],
  K: [
    ['fill', 'M17.4 28.8c-.6 1.5-1.6 2.7-2.9 3.7h16c-1.3-1-2.3-2.2-2.9-3.7z'],
    ['fill', collar(27.5, 7.3)],
    // a domed crown
    ['fill', 'M22.5 11.2c-6.6 0-10.2 3.4-10.2 7.6c0 3.4 1.6 5.9 3 7.4h14.4c1.4-1.5 3-4 3-7.4c0-4.2-3.6-7.6-10.2-7.6z'],
    ['line', 'M22.5 11.4v14.6M15.9 13.4c1.5 3.5 2.2 8.3 2 12.6M29.1 13.4c-1.5 3.5-2.2 8.3-2 12.6M13.7 22.4h17.6'],
    ['shine', 'M18.5 13c-2.6.7-4.4 2.2-4.7 4.5c1.7.2 3.9-1.7 4.7-4.5z'],
    // the cross
    ['fill', 'M21.3 2.6h2.4v2.7h2.7v2.4h-2.7v3.6h-2.4V7.7h-2.7V5.3h2.7z'],
    ['fill', STEP],
    ['fill', PLINTH],
  ],
};

// The sets. Each colours the same shapes its own way:
//   classic  turned ivory and ebony, lit from the left by a candle (the default)
//   flat     one tone per side, no shading
//   neon     dark glass with a glowing outline (cyan for white, pink for black)
//   outline  just the outlines, in black: the menu buttons use these as masks
//            (ui/menu-art.ts), so any colour can show through
const SETS = {
  classic: {
    w: { turned: ['#d3bf98', '#fffdf5', '#f3e8d0', '#bca176'], stroke: '#2f2113', line: 'rgba(66,44,22,.6)', dot: '#2f2113', shine: 'rgba(255,255,255,.75)', width: 1.35, shadow: .5 },
    b: { turned: ['#2a221c', '#6f5d4b', '#352b24', '#120d0a'], stroke: '#0b0705', line: 'rgba(240,214,170,.62)', dot: '#f3dfb8', shine: 'rgba(255,226,178,.34)', width: 1.35, shadow: .55 },
  },
  flat: {
    w: { light: '#f3efe6', dark: '#f3efe6', stroke: '#3b3631', line: 'rgba(59,54,49,.5)', dot: '#3b3631', width: 1.2, shadow: .34 },
    b: { light: '#34312d', dark: '#34312d', stroke: '#1a1816', line: 'rgba(243,239,230,.55)', dot: '#f3efe6', width: 1.2, shadow: .34 },
  },
  neon: {
    w: { light: 'rgba(10,40,48,.78)', dark: 'rgba(6,24,30,.88)', stroke: '#62f0ff', line: 'rgba(98,240,255,.75)', dot: '#62f0ff', width: 1.7, glow: '#62f0ff' },
    b: { light: 'rgba(48,10,30,.78)', dark: 'rgba(28,6,18,.88)', stroke: '#ff5fae', line: 'rgba(255,95,174,.75)', dot: '#ff5fae', width: 1.7, glow: '#ff5fae' },
  },
  outline: {
    w: { light: 'none', dark: 'none', stroke: '#000', line: '#000', dot: '#000', width: 1.6, flat: true },
  },
};

function svg(type, c) {
  const width = c.width ?? 1.5;
  const fill = c.flat ? 'none' : 'url(#g)';
  const body = PIECES[type]
    .map(([kind, d]) => {
      if (kind === 'fill') return `<path d="${d}" fill="${fill}" stroke="${c.stroke}" stroke-width="${width}" stroke-linejoin="round"/>`;
      if (kind === 'line') return `<path d="${d}" fill="none" stroke="${c.line}" stroke-width="1.1" stroke-linecap="round"/>`;
      if (kind === 'shine') return c.shine ? `<path d="${d}" fill="${c.shine}"/>` : '';
      return `<path d="${d}" fill="${c.dot}"/>`;
    })
    .join('');
  const defs = [
    c.shadow ? `<radialGradient id="s"><stop offset=".35" stop-color="#140a02" stop-opacity="${c.shadow}"/><stop offset="1" stop-color="#140a02" stop-opacity="0"/></radialGradient>` : '',
    c.turned ? `<linearGradient id="g">${c.turned.map((t, i) => `<stop offset="${[0, 0.28, 0.6, 1][i]}" stop-color="${t}"/>`).join('')}</linearGradient>` :
    c.flat ? '' : `<linearGradient id="g" x1="0" y1="0" x2="1" y2=".35"><stop offset="0" stop-color="${c.light}"/><stop offset="1" stop-color="${c.dark}"/></linearGradient>`,
    c.glow ? `<filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.1" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>` : '',
  ].join('');
  // where it stands: a soft shadow under the foot, falling away from the light
  const ground = c.shadow ? '<ellipse cx="24.6" cy="39.7" rx="17" ry="3.9" fill="url(#s)"/>' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45">${defs ? `<defs>${defs}</defs>` : ''}${c.glow ? `<g filter="url(#glow)">${body}</g>` : ground + body}</svg>\n`;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui', 'pieces');
let n = 0;
for (const [set, colours] of Object.entries(SETS)) {
  const dir = join(root, set);
  mkdirSync(dir, { recursive: true });
  for (const [colour, c] of Object.entries(colours)) {
    for (const type of Object.keys(PIECES)) {
      writeFileSync(join(dir, `${set === 'outline' ? '' : colour}${type}.svg`), svg(type, c));
      n++;
    }
  }
}
console.log(`Wrote ${n} pieces to ${root}`);
