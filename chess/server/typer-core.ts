// Written by the peel-typer repo's `npm run build:site` from its src/core.ts: don't edit by hand.
// Peel Typer's rules: the sentences, the passages made from them, and how typing is
// scored. Pure code with no imports, shared by three places:
//   - the game (this repo),
//   - the website, which checks a run's keystrokes before it reaches a leaderboard
//     (demo-site src/typerCore.js, written from this file by `npm run build:site`),
//   - the match server, which picks the passage of every online round
//     (ts-chess chess/server/typer-core.ts, written the same way).
// Change the rules here only, then run `npm run build:site` so all three match.

/** Every sentence a passage can use. Plain keyboard characters only. */
export const SENTENCES: readonly string[] = [
  'The farmer peeled forty potatoes before the sun came up.',
  'A potato rolled off the table and hid under the stove.',
  'Grandma keeps her best potatoes in a sack by the door.',
  'Mashed potatoes taste better with a little garlic and butter.',
  'The potato field glowed gold in the evening light.',
  'Every potato in the cellar had a name and a story.',
  'We planted the seed potatoes in neat rows of twelve.',
  'The oven smelled of rosemary and roasted potatoes.',
  'He carved a tiny boat out of a very large potato.',
  'A cold potato salad is the star of every summer picnic.',
  'The peeler slipped, and the potato flew across the kitchen.',
  'Our town holds a potato festival every autumn.',
  'She won first prize for the roundest potato in the county.',
  'The chips were crisp, salty and gone in a minute.',
  'Potatoes first grew in the mountains of South America.',
  'A baked potato with cheese is a fine lunch on a rainy day.',
  'The rain soaked the soil, and the potatoes grew fat and happy.',
  'Fries need two trips into hot oil to turn out golden.',
  'He stacked the potatoes into a wobbly little tower.',
  'The potato cart squeaked down the cobbled street.',
  'Never store potatoes next to onions, or both will spoil.',
  'The chef cut the potatoes into perfect little cubes.',
  'A sprouting potato is just a plant that wants to grow.',
  'Hash browns sizzled on the griddle all morning long.',
  'The kids raced to dig up the first potato of the year.',
  'Purple potatoes look strange but taste just like the others.',
  'Soup with leeks and potatoes warms you on a winter night.',
  'The old barn was full of crates of fresh potatoes.',
  'Wedges with a pinch of paprika make a great snack.',
  'He juggled three potatoes and dropped only one.',
  'The robot sorted potatoes by size faster than any person.',
  'Sweet potatoes are not really potatoes at all.',
  'Every potato on the belt got a quick wash and a check.',
  'Mom cut a potato in half to make a stamp for the cards.',
  'The garden gnome guarded the potato patch day and night.',
  'A potato battery can light a very small bulb.',
  'The truck carried ten tons of potatoes to the city.',
  'Gnocchi are little dumplings made from potato and flour.',
  'Hot potato is a game where nobody wants to hold the ball.',
  'The potato peel curled into one long ribbon.',
  'She drew a smiling face on every potato in the bag.',
  'We roasted potatoes in the campfire wrapped in foil.',
  'The crow tried to steal a potato from the scarecrow.',
  'A good potato should feel firm and heavy in your hand.',
  'The diner served potato pancakes with apple sauce.',
  'Rows of green potato plants stretched to the hills.',
  'The potato masher hung on a hook above the sink.',
  'He planted a single potato and harvested twenty.',
  'Potato bread stays soft for days.',
  'The fox sniffed at the potatoes and walked away bored.',
  'Fresh potatoes from the market cost less than a coffee.',
  'Her grandfather grew potatoes on the same hill for fifty years.',
  'The cook added a potato to the stew to thicken it.',
  'Tiny new potatoes need only a quick boil and some salt.',
  'A potato in space would float around the cabin.',
  'The knight packed potatoes for his long journey.',
  'Potatoes like loose soil, plenty of sun and steady rain.',
  'The bakery sold potato rolls still warm from the oven.',
  'Our class counted the eyes on a potato and found nine.',
  'A frozen potato turns sweet and a little mushy.',
  'The farmer whistled while he loaded the potato sacks.',
  'Crispy roast potatoes are the best part of a Sunday dinner.',
  'He made a potato clock for the science fair.',
  'The mice in the cellar never touched the potatoes.',
  'Potato skins with cheese and onion vanished at the party.',
  'The storm flooded the field, but the potatoes survived.',
  'A wooden crate of potatoes sat by the cabin door.',
  'She sliced the potatoes so thin you could see through them.',
  'The ship carried potatoes across the ocean long ago.',
  'Boiled potatoes with dill are a simple, perfect side.',
  'Kids at the fair rolled potatoes down a wooden ramp.',
  'The potato harvest ended with a big supper for everyone.',
  'Leftover mash makes the best potato cakes in the morning.',
  'An owl watched the potato field from the old oak tree.',
  'The tractor dug up potatoes and dropped them in a trailer.',
  'A potato has more vitamin C than you might think.',
  'The chef tossed the potatoes in olive oil and sea salt.',
  'We tried to grow potatoes in a bucket on the balcony.',
  'The dog buried a potato in the yard like a bone.',
  'The museum had a gold statue of a potato.',
  'A slow cooker turns potatoes soft and creamy.',
  'Potato soup and fresh bread made the cold day better.',
  'The baker dusted the potato buns with a little flour.',
  'In the play, the hero was a brave young potato.',
  'Two potatoes raced down the hill after the sack split.',
  'The farm shop sold potatoes, eggs and fresh milk.',
  'Rain drummed on the roof of the potato shed all night.',
  'She grated the potatoes and fried them into crisp nests.',
  'A big pot of potatoes bubbled on the back of the stove.',
  'The potato grower checked the leaves for tiny beetles.',
  'Every Friday the family ate fish with thick cut chips.',
  'The cat slept on a warm sack of potatoes by the fire.',
  'His potato printing made the wallpaper look like a garden.',
  'A potato can grow new roots from a single eye.',
  'The children painted potatoes to look like planets.',
  'Loaded fries came with beans, cheese and green onions.',
  'The miller traded flour for a cart of potatoes.',
  'We counted three hundred potatoes in the first row alone.',
  'The ice storm froze the puddles near the potato barn.',
  'Potato flour makes cakes light and moist.',
  'The snail moved slower than a potato rolling uphill.',
  'Late in the summer the potato flowers turned white and purple.',
  'The cafe served potato soup in a hollow loaf of bread.',
  'He wrapped the warm potatoes in a towel for the walk home.',
  'The scientist studied why some potatoes resist cold.',
  'Potatoes taste best when they are dug on the day you cook them.',
  'The wind blew the empty potato sacks across the yard.',
  'She cut the potatoes into fans and baked them with butter.',
  'The pirate buried a chest full of golden potatoes.',
  'A rusty spade leaned against the potato fence.',
  'Thick potato chips crunch louder than the thin ones.',
  'The giant ate a whole field of potatoes for breakfast.',
  'Fog rolled over the potato fields before dawn.',
  'He stirred cheese into the potatoes until they were gooey.',
  'The postman delivered a parcel shaped like a potato.',
  'A potato cannot type, but you can.',
  'The best typists keep their eyes on the words, not the keys.',
  'Slow and steady fingers win the potato race.',
  'Keep your wrists relaxed and let your fingers do the work.',
  'Every mistake must be fixed before the next word counts.',
  'The quick brown fox jumps over the lazy potato.',
  'Practice for ten minutes a day and watch your speed climb.',
  'Type the words as they come, one gentle tap at a time.',
  'The dragon guarded a hoard of shiny golden potatoes.',
  'A wizard turned the frog back into a potato by mistake.',
  'The castle cook served potatoes to the king every night.',
  'Under the full moon the potatoes seemed to glow.',
  'The train to the farm left at seven sharp.',
  'Seven sleepy potatoes waited in a row on the windowsill.',
  'The cowboy cooked potatoes in a black iron pan.',
  'Astronauts tested how potatoes grow in red desert soil.',
  'Our robot chef can peel a potato in two seconds flat.',
  'The library had a whole shelf of books about potatoes.',
  'The bees buzzed around the potato flowers all afternoon.',
  'A fresh potato squeaks a little when you cut it.',
  'The farmer and his dog walked the rows at sunrise.',
  'He wrote a short poem about a lonely potato.',
  'The potato van played a happy tune as it drove by.',
  'Thin slices of potato make a lovely layered bake.',
  'She packed potato pancakes for the long train ride.',
  'Snow covered the field, and the potatoes slept below.',
  'At the market the potato man knew everyone by name.',
  'Spicy potato curry tastes even better the next day.',
  'The kitten chased a tiny potato across the floor.',
  'A heap of potatoes sat steaming in the middle of the table.',
  'Twelve potatoes fit in the basket if you stack them well.',
  'The potato knight rode out to face the hungry crows.',
  'Pressure cookers turn potatoes soft in a few minutes.',
  'Nobody could beat her at the potato and spoon race.',
  'The lighthouse keeper grew potatoes in a garden by the sea.',
  'A warm potato in each pocket kept his hands from freezing.',
];

// ── Passages ─────────────────────────────────────────────

/** A small fast random generator: the same seed gives the same numbers everywhere. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sentences from the seed, joined by spaces, until the passage is at least `minChars` long. */
export function passage(seed: number, minChars: number): string {
  const next = random(seed);
  const order = SENTENCES.map((_, i) => i);
  const out: string[] = [];
  let length = -1;
  let i = order.length;
  while (length < minChars) {
    if (i >= order.length) {
      // a new shuffle when every sentence was used
      for (let j = order.length - 1; j > 0; j--) {
        const k = Math.floor(next() * (j + 1));
        [order[j], order[k]] = [order[k], order[j]];
      }
      i = 0;
    }
    const s = SENTENCES[order[i++]];
    out.push(s);
    length += s.length + 1;
  }
  return out.join(' ');
}

export type Mode = 't30' | 't60' | 'sack';
export interface ModeInfo {
  label: string;
  /** the leaderboard (demo-site src/leaderboards.js) */
  board: string;
  /** timed modes: how long a run lasts; otherwise the passage is typed to its end */
  ms: number | null;
  minChars: number;
}
export const MODES: Record<Mode, ModeInfo> = {
  t30: { label: '30 seconds', board: 'typer-30', ms: 30_000, minChars: 1000 },
  t60: { label: '60 seconds', board: 'typer-60', ms: 60_000, minChars: 1800 },
  sack: { label: 'Sack', board: 'typer-sack', ms: null, minChars: 250 },
};
/** An online race round: a short passage typed to its end. */
export const RACE_CHARS = 180;

export const modePassage = (mode: Mode, seed: number) => passage(seed, MODES[mode].minChars);

// ── Typing ───────────────────────────────────────────────

/** Backspace in a key log. */
export const BACK = '\b';
/** After a mistake, at most this many more letters are taken until it's fixed. */
export const MAX_WRONG = 8;

/** Straight quotes for the curly ones phones put in, and plain spaces. */
export const cleanKey = (ch: string) =>
  ch.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u00a0\u2009]/g, ' ');

/** One run's typing: what's typed so far against the passage. */
export class Typing {
  typed = '';
  /** keys that added a letter (Backspace doesn't count) */
  keys = 0;
  /** of those, the ones that were right */
  goodKeys = 0;

  constructor(readonly text: string) {}

  /** where the first mistake is, or the typed length when there's none */
  get correct(): number {
    const n = this.typed.length;
    for (let i = 0; i < n; i++) if (this.typed[i] !== this.text[i]) return i;
    return n;
  }

  get done(): boolean {
    return this.typed.length === this.text.length && this.correct === this.text.length;
  }

  /** One key: a letter, or BACK. Returns whether it changed what's typed. */
  key(ch: string): boolean {
    if (ch === BACK) {
      if (!this.typed) return false;
      this.typed = this.typed.slice(0, -1);
      return true;
    }
    if (this.done) return false;
    const at = this.typed.length;
    const correct = this.correct;
    this.keys += 1;
    const right = correct === at && this.text[at] === ch;
    if (right) this.goodKeys += 1;
    // too far past a mistake, or past the end: the key counts as a miss but isn't typed
    if (at - correct >= MAX_WRONG || at >= this.text.length) return false;
    this.typed += ch;
    return true;
  }

  /** right keys out of all, in whole percent (100 before any key) */
  get accuracy(): number {
    return this.keys ? Math.round((this.goodKeys / this.keys) * 100) : 100;
  }
}

/** Words a minute: five letters to a word, only letters typed right count. */
export const wpm = (chars: number, ms: number) => (ms > 0 ? Math.round((chars / 5) * (60_000 / ms)) : 0);

// ── Checking a run ───────────────────────────────────────
// A run reaches a leaderboard with its key log: every key and when it came (ms after
// the first). The website plays the log again with these rules, so its words a minute
// and accuracy must come out the same, and the timing must look like a person typing.

export interface KeyLog {
  v: 1;
  seed: number;
  /** the keys, in order (BACK for Backspace) */
  k: string;
  /** ms after the first key, one per key */
  t: number[];
}

export interface RunResult {
  wpm: number;
  accuracy: number;
  /** how long the run took (timed modes: their length) */
  ms: number;
}

export const MAX_WPM = 250;
export const MIN_ACCURACY = 85;
/** the most keys in any one second */
export const MAX_KEYS_PER_SECOND = 25;
/** gaps between keys vary when people type: below this spread (std / mean) it's a machine */
export const MIN_SPREAD = 0.2;
/** the spread is only judged over this many gaps or more */
const SPREAD_FROM = 40;
/** pauses longer than this (looking away, thinking) are left out of the spread */
const PAUSE_MS = 1500;
export const MAX_LOG_KEYS = 3000;

/** Why a log's timing can't be a person's, or null when it's fine. */
export function timingProblem(t: readonly number[]): string | null {
  for (let i = 0, j = 0; i < t.length; i++) {
    while (t[i] - t[j] >= 1000) j++;
    if (i - j + 1 > MAX_KEYS_PER_SECOND) return 'too-fast';
  }
  const gaps: number[] = [];
  for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] <= PAUSE_MS) gaps.push(t[i] - t[i - 1]);
  if (gaps.length >= SPREAD_FROM) {
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
    if (mean > 0 && sd / mean < MIN_SPREAD) return 'too-even';
  }
  return null;
}

/** Plays a key log again. Returns the run's result, or the reason it can't count. */
export function replayRun(mode: Mode, log: unknown): RunResult | { problem: string } {
  const info = MODES[mode];
  if (!info) return { problem: 'mode' };
  const l = log as Partial<KeyLog> | null;
  if (!l || l.v !== 1 || !Number.isInteger(l.seed) || (l.seed as number) < 0 || (l.seed as number) > 0xffffffff) return { problem: 'format' };
  if (typeof l.k !== 'string' || !Array.isArray(l.t) || l.k.length !== l.t.length || !l.k.length || l.k.length > MAX_LOG_KEYS) return { problem: 'format' };
  const t = l.t;
  for (let i = 0; i < t.length; i++) {
    const v = t[i];
    if (!Number.isInteger(v) || v < 0 || (i === 0 ? v !== 0 : v < t[i - 1])) return { problem: 'format' };
    if (info.ms !== null && v >= info.ms) return { problem: 'late-key' };
  }
  const typing = new Typing(modePassage(mode, l.seed as number));
  for (const ch of l.k) typing.key(ch);
  let ms: number;
  if (info.ms !== null) ms = info.ms;
  else {
    if (!typing.done) return { problem: 'unfinished' };
    ms = t[t.length - 1];
    if (ms <= 0) return { problem: 'format' };
  }
  const result = { wpm: wpm(typing.correct, ms), accuracy: typing.accuracy, ms };
  const timing = timingProblem(t);
  if (timing) return { problem: timing };
  if (result.wpm > MAX_WPM) return { problem: 'too-fast' };
  return result;
}
