// ─────────────────────────────────────────────────────────────────────────────
//  Move sounds, synthesized with the Web Audio API (no audio files needed).
//
//  Every sound is built from a "wood tap": a short filtered noise click (the
//  contact) plus a low sine thump with a quick pitch drop (the body).
// ─────────────────────────────────────────────────────────────────────────────

export type SoundKind = 'move' | 'capture' | 'castle' | 'check';

const MUTE_KEY = 'chess:muted';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let muted = loadMuted();

function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  try {
    localStorage.setItem(MUTE_KEY, value ? '1' : '0');
  } catch {
    // Not saved (private mode etc.); still applies for this visit.
  }
}

/**
 * Browsers only allow audio after the user has interacted with the page.
 * Called on the first click/key press; later sounds (like the opponent's
 * moves) can then play on their own.
 */
export function unlockAudio(): void {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);
    // 0.1 s of white noise, reused for every click.
    noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.1), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

/** For tests/debugging: the audio context's state, or null before the first interaction. */
export function audioState(): AudioContextState | null {
  return ctx?.state ?? null;
}

export function playSound(kind: SoundKind): void {
  if (muted || !ctx || !master || ctx.state !== 'running') return;
  const t = ctx.currentTime + 0.005;
  switch (kind) {
    case 'move':
      tap(t, { pitch: 190, gain: 0.55, click: 1900 });
      break;
    case 'capture':
      tap(t, { pitch: 150, gain: 0.75, click: 1500 });
      tap(t + 0.025, { pitch: 260, gain: 0.5, click: 2600 });
      break;
    case 'castle':
      tap(t, { pitch: 190, gain: 0.5, click: 1900 });
      tap(t + 0.09, { pitch: 170, gain: 0.5, click: 1700 });
      break;
    case 'check':
      tap(t, { pitch: 190, gain: 0.5, click: 1900 });
      chime(t + 0.03, 880, 0.16);
      chime(t + 0.03, 1320, 0.1);
      break;
  }
}

/** One wooden "tock": noise click through a band-pass filter + a pitched thump. */
function tap(t: number, o: { pitch: number; gain: number; click: number }): void {
  const c = ctx!;

  // Contact click
  const src = c.createBufferSource();
  src.buffer = noise;
  const band = c.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = o.click;
  band.Q.value = 1.4;
  const clickGain = c.createGain();
  clickGain.gain.setValueAtTime(0.0001, t);
  clickGain.gain.exponentialRampToValueAtTime(o.gain, t + 0.002);
  clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
  src.connect(band).connect(clickGain).connect(master!);
  src.start(t);
  src.stop(t + 0.06);

  // Body thump
  const osc = c.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(o.pitch, t);
  osc.frequency.exponentialRampToValueAtTime(o.pitch * 0.6, t + 0.06);
  const bodyGain = c.createGain();
  bodyGain.gain.setValueAtTime(0.0001, t);
  bodyGain.gain.exponentialRampToValueAtTime(o.gain * 0.9, t + 0.004);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  osc.connect(bodyGain).connect(master!);
  osc.start(t);
  osc.stop(t + 0.1);
}

/** A short bell-like tone, used for check. */
function chime(t: number, freq: number, gain: number): void {
  const c = ctx!;
  const osc = c.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = freq;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  osc.connect(g).connect(master!);
  osc.start(t);
  osc.stop(t + 0.4);
}
