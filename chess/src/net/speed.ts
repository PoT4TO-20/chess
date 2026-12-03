// Game speeds, shared by the browser (time-control menu, labels) and the server (ratings).
// Like chess.com: estimated length = starting time + 40 × increment.

import type { TimeControl } from './protocol';

export type Speed = 'bullet' | 'blitz' | 'rapid';
export const SPEEDS: Speed[] = ['bullet', 'blitz', 'rapid'];
export const SPEED_NAME: Record<Speed, string> = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid' };

export function speedOf(tc: TimeControl): Speed {
  const seconds = (tc.initialMs + 40 * tc.incrementMs) / 1000;
  if (seconds < 180) return 'bullet';
  if (seconds < 600) return 'blitz';
  return 'rapid';
}
