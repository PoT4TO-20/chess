// ─────────────────────────────────────────────────────────────────────────────
//  The word filter for room chat and room names (tetris.ts). It masks rude
//  words with asterisks, keeping the first letter: "f***". It sees through
//  the usual disguises: upper case, letters repeated ("fuuuck"), digits and
//  symbols for letters ("sh1t", "@ss") and letters split by dots or spaces
//  ("f.u.c.k"). Kept short on purpose: it is a courtesy, not a guarantee.
// ─────────────────────────────────────────────────────────────────────────────

/** word roots that are masked wherever they start a word ("fucking", "shitty") */
const ROOTS = [
  'fuck', 'fuk', 'fck', 'shit', 'bitch', 'cunt', 'pussy', 'twat', 'wank', 'bastard', 'asshole',
  'arsehole', 'slut', 'whore', 'nigger', 'nigga', 'faggot', 'retard', 'bollock', 'tranny',
  'dickhead', 'cocksuck', 'dumbass', 'jackass',
];
/** words masked only on their own (inside other words they are harmless: "class", "Dickens", "cockpit") */
const WHOLE = ['ass', 'arse', 'tit', 'tits', 'cum', 'piss', 'dick', 'dicks', 'cock', 'cocks', 'prick', 'pricks', 'fag', 'fags', 'kys'];

/** what a character may stand for */
const LOOKS_LIKE: Record<string, string> = {
  '0': 'o', '1': 'i', '!': 'i', '|': 'i', '3': 'e', '4': 'a', '@': 'a', '5': 's', '$': 's', '7': 't', '+': 't', '8': 'b', '9': 'g',
};

/** each word's letters, any of them repeated, with dots, dashes, stars or single spaces between */
function pattern(word: string): string {
  return [...word]
    .map((ch) => {
      const alts = [ch, ...Object.keys(LOOKS_LIKE).filter((k) => LOOKS_LIKE[k] === ch)];
      return `[${alts.map((a) => a.replace(/[\\\]^-]/g, '\\$&')).join('')}]+`;
    })
    .join('[\\s._*-]?');
}

const LETTER = 'a-z0-9@$!|+';
const ROOT_RE = new RegExp(`(?<![${LETTER}])(?:${ROOTS.map(pattern).join('|')})[a-z]*`, 'gi');
const WHOLE_RE = new RegExp(`(?<![${LETTER}])(?:${WHOLE.map(pattern).join('|')})(?![${LETTER}])`, 'gi');

const mask = (found: string) => {
  const letters = found.replace(/[\s._*-]/g, '');
  return letters[0] + '*'.repeat(Math.max(letters.length - 1, 2));
};

/** The text with rude words masked. */
export function cleanWords(text: string): string {
  return text.replace(ROOT_RE, mask).replace(WHOLE_RE, mask);
}

/** A line of chat or a name as it may be shown: no control characters, spaces
 *  collapsed, at most max characters, rude words masked. '' if nothing is left. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const plain = v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleanWords([...plain].slice(0, max).join('')).trim();
}
