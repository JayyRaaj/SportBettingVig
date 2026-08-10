// Math spec sections 3 ("Expected value") and 4 ("Position sizing"),
// prompt.md. Position sizing is recorded, never acted on — paper-tracking
// only. Nothing in this system ever places a wager.

export interface EvResult {
  ev: number;
  evPct: number;
}

/** EV = p*(d-1) - (1-p), against consensus fair probability p and book price d. */
export function calculateEv(consensusFairProb: number, bookDecimal: number): EvResult {
  const ev = consensusFairProb * (bookDecimal - 1) - (1 - consensusFairProb);
  return { ev, evPct: ev * 100 };
}

const KELLY_FRACTION = 0.25;
const KELLY_CAP = 0.02;

/** kelly_used = min(0.25 * kelly_full, 0.02), quarter Kelly capped at 2% bankroll. */
export function calculateKelly(consensusFairProb: number, bookDecimal: number): number {
  const kellyFull = (consensusFairProb * bookDecimal - 1) / (bookDecimal - 1);
  return Math.min(KELLY_FRACTION * kellyFull, KELLY_CAP);
}

export const EV_FLAG_THRESHOLD_PCT = 2.0;
