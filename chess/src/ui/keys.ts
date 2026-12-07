// ─────────────────────────────────────────────────────────────────────────────
//  Keyboard shortcuts the player can change: each action has up to two keys,
//  kept in this browser ("chess-keys"). Ctrl+Z (undo) is fixed.
// ─────────────────────────────────────────────────────────────────────────────

export type KeyAction = 'flip' | 'sound' | 'close';

export const KEY_ACTIONS: { action: KeyAction; label: string }[] = [
  { action: 'flip', label: 'Flip board' },
  { action: 'sound', label: 'Sound on / off' },
  { action: 'close', label: 'Close / deselect' },
];

const DEFAULTS: Record<KeyAction, string[]> = { flip: ['f'], sound: ['m'], close: ['escape'] };
const STORE = 'chess-keys';

const NAMES: Record<string, string> = {
  ' ': 'Space',
  escape: 'Esc',
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
  shift: 'Shift',
  control: 'Ctrl',
  alt: 'Alt',
  enter: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
};

/**
 * The pressed key, lowercased ('f', ' ', 'escape'…). With a non-Latin keyboard
 * layout (Ukrainian, Greek…) a letter key types e.g. 'а': then the key's place on
 * the keyboard is used instead (KeyF → 'f'), so the shortcuts work in any language.
 */
export function keyOf(e: KeyboardEvent): string {
  const key = e.key.toLowerCase();
  if (key.length === 1 && key.charCodeAt(0) > 127) {
    if (/^Key[A-Z]$/.test(e.code)) return e.code[3].toLowerCase();
    if (/^Digit[0-9]$/.test(e.code)) return e.code[5];
  }
  return key;
}

// saved keys from before keyOf: a non-Latin letter can't be pressed any more
const latin = (k: string) => !(k.length === 1 && k.charCodeAt(0) > 127);

export const keyName = (k: string) => NAMES[k] ?? (k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1));

const copy = (b: Record<KeyAction, string[]>) =>
  Object.fromEntries(Object.entries(b).map(([a, keys]) => [a, [...keys]])) as Record<KeyAction, string[]>;

function load(): Record<KeyAction, string[]> {
  const out = copy(DEFAULTS);
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Record<KeyAction, unknown>>;
    for (const { action } of KEY_ACTIONS) {
      const keys = saved[action];
      if (!Array.isArray(keys)) continue;
      const kept = keys.filter((k): k is string => typeof k === 'string' && !!k && latin(k)).slice(0, 2);
      out[action] = kept.length || !keys.length ? kept : [...DEFAULTS[action]];
    }
  } catch {
    /* defaults */
  }
  return out;
}

export const bindings = load();

function save(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(bindings));
  } catch {
    /* fine */
  }
}

/** The action for a key press (keyOf(event)), if any. */
export function actionFor(key: string): KeyAction | null {
  const k = key.toLowerCase();
  for (const { action } of KEY_ACTIONS) if (bindings[action].includes(k)) return action;
  return null;
}

/** Give `key` to `action` (slot 0 or 1); returns a note if another action lost it. */
export function bindKey(action: KeyAction, slot: number, key: string): string {
  const k = key.toLowerCase();
  let note = '';
  for (const { action: other, label } of KEY_ACTIONS) {
    const keys = bindings[other];
    const at = keys.indexOf(k);
    if (at >= 0 && !(other === action && at === slot)) {
      keys.splice(at, 1);
      if (other !== action) note = `${keyName(k)} was taken from “${label}”.`;
    }
  }
  const keys = bindings[action];
  if (slot < keys.length) keys[slot] = k;
  else keys.push(k);
  save();
  return note;
}

export function resetKeys(): void {
  Object.assign(bindings, copy(DEFAULTS));
  save();
}
