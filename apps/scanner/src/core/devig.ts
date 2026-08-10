// Math spec section 1 ("De-vig a single book"), prompt.md. Pure functions,
// implemented exactly as specified — do not improvise.

export type DevigMethod = "multiplicative" | "power";

/** overround = sum(1/d_i) across all outcomes in a market. Always > 1.0 for a real book. */
export function overround(decimalOdds: number[]): number {
  return decimalOdds.reduce((sum, d) => sum + 1 / d, 0);
}

/** Simple normalization: p_i = q_i / overround. Biased toward favorites. */
export function devigMultiplicative(decimalOdds: number[]): number[] {
  const q = decimalOdds.map((d) => 1 / d);
  const total = q.reduce((sum, x) => sum + x, 0);
  return q.map((x) => x / total);
}

const K_LOWER_BOUND = 0.5;
const K_UPPER_BOUND = 1.5;
const K_TOLERANCE = 1e-9;
const K_MAX_ITERATIONS = 200;

/**
 * Power method (default): find k such that sum(q_i^k) = 1, then p_i = q_i^k.
 * Solved by bisection over k in [0.5, 1.5] per math spec — f(k) = sum(q_i^k) - 1
 * is monotonically decreasing in k for q_i in (0, 1), so bisection is well-posed.
 */
export function devigPower(decimalOdds: number[]): number[] {
  const q = decimalOdds.map((d) => 1 / d);
  const f = (k: number) => q.reduce((sum, x) => sum + Math.pow(x, k), 0) - 1;

  let lo = K_LOWER_BOUND;
  let hi = K_UPPER_BOUND;
  let flo = f(lo);
  let fhi = f(hi);

  // f is monotonically decreasing, so a root in-range implies flo >= 0 >= fhi.
  // If the market is so lopsided the root falls outside [0.5, 1.5], clamp to
  // whichever bound is closer rather than throwing — this is deliberately
  // permissive since real-world two-way h2h markets never approach this edge.
  if (flo < 0) return q.map((x) => Math.pow(x, lo));
  if (fhi > 0) return q.map((x) => Math.pow(x, hi));

  let mid = (lo + hi) / 2;
  for (let i = 0; i < K_MAX_ITERATIONS; i++) {
    mid = (lo + hi) / 2;
    const fmid = f(mid);
    if (Math.abs(fmid) < K_TOLERANCE || hi - lo < K_TOLERANCE) break;
    if (fmid > 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return q.map((x) => Math.pow(x, mid));
}

export function devig(decimalOdds: number[], method: DevigMethod = "power"): number[] {
  return method === "multiplicative" ? devigMultiplicative(decimalOdds) : devigPower(decimalOdds);
}

export interface BookOutcomeQuote {
  outcome: string;
  priceDecimal: number;
}

export interface DevigedBook {
  overround: number;
  /** Fair (de-vigged) probability per outcome name, summing to 1. */
  fairProbByOutcome: Record<string, number>;
}

/** De-vigs one book's full market (all outcomes) in one shot. */
export function devigBook(quotes: BookOutcomeQuote[], method: DevigMethod = "power"): DevigedBook {
  const prices = quotes.map((q) => q.priceDecimal);
  const fairProbs = devig(prices, method);
  const fairProbByOutcome: Record<string, number> = {};
  quotes.forEach((q, i) => {
    fairProbByOutcome[q.outcome] = fairProbs[i]!;
  });
  return { overround: overround(prices), fairProbByOutcome };
}
