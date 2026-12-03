// ─────────────────────────────────────────────────────────────────────────────
//  Glicko-2 rating system (Mark Glickman, http://www.glicko.net/glicko/glicko2.pdf).
//
//  A rating has three numbers:
//    r   – the rating itself (e.g. 812)
//    rd  – rating deviation: how unsure we are (350 = brand new, ~50 = well known)
//    vol – volatility: how erratic the player's results are
//
//  The internal scale is centred on 1500 (that's just the math's reference
//  point); players can start anywhere, here at 800.
// ─────────────────────────────────────────────────────────────────────────────

export interface Glicko {
  r: number;
  rd: number;
  vol: number;
}

export interface GameResult {
  /** Opponent's rating before the game. */
  r: number;
  rd: number;
  /** 1 = win, 0.5 = draw, 0 = loss */
  score: number;
}

const SCALE = 173.7178;
const CENTER = 1500;
/** How much volatility may change; 0.3–1.2 is typical. Smaller = steadier. */
export const TAU = 0.5;
const EPSILON = 1e-6;

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const expected = (mu: number, muJ: number, phiJ: number) => 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));

/** One rating period: the player's new rating after these games. */
export function update(player: Glicko, games: GameResult[], tau = TAU): Glicko {
  const mu = (player.r - CENTER) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.vol;

  if (games.length === 0) {
    // Didn't play: only the uncertainty grows.
    return { r: player.r, rd: Math.sqrt(phi * phi + sigma * sigma) * SCALE, vol: sigma };
  }

  const opp = games.map((x) => ({ mu: (x.r - CENTER) / SCALE, phi: x.rd / SCALE, s: x.score }));

  // Step 3–4: estimated variance and improvement
  let vInv = 0;
  let sum = 0;
  for (const o of opp) {
    const gj = g(o.phi);
    const e = expected(mu, o.mu, o.phi);
    vInv += gj * gj * e * (1 - e);
    sum += gj * (o.s - e);
  }
  const v = 1 / vInv;
  const delta = v * sum;

  // Step 5: new volatility (Illinois algorithm)
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    const d = phi * phi + v + ex;
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * d * d) - (x - a) / (tau * tau);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPSILON) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  const newSigma = Math.exp(A / 2);

  // Step 6–7: new deviation and rating
  const phiStar = Math.sqrt(phi * phi + newSigma * newSigma);
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const newMu = mu + newPhi * newPhi * sum;

  return { r: newMu * SCALE + CENTER, rd: newPhi * SCALE, vol: newSigma };
}

/**
 * Time without games makes a rating less certain: RD grows as if `periods`
 * empty rating periods had passed (capped at `maxRd`).
 */
export function decay(player: Glicko, periods: number, maxRd = 350): Glicko {
  if (periods <= 0) return player;
  const phi = player.rd / SCALE;
  const rd = Math.sqrt(phi * phi + periods * player.vol * player.vol) * SCALE;
  return { ...player, rd: Math.min(maxRd, rd) };
}
