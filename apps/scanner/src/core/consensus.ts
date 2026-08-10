// Math spec section 2 ("Consensus fair probability"), prompt.md.
//
// To evaluate book B on a given event + outcome:
//   1. Collect the de-vigged fair probability from every book EXCEPT B
//   2. Discard books with overround > 1.12
//   3. Require at least 5 remaining books, else skip
//   4. Take the median
//
// Excluding B from its own consensus is not optional — including it drags
// the consensus toward the outlier and systematically understates EV.

const MAX_OVERROUND = 1.12;
const MIN_BOOKS = 5;

export interface ConsensusBookInput {
  bookmaker: string;
  outcome: string;
  priceDecimal: number;
  fairProb: number;
  overround: number;
}

export type ConsensusResult =
  | { outcome: "ok"; fairProb: number; nBooks: number }
  | { outcome: "insufficient_books"; nBooks: number; reason: string };

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/**
 * Builds the consensus fair probability for `targetOutcome`, evaluated
 * against `evaluatedBookmaker` (which is excluded from its own consensus).
 */
function consensusFromEligible(eligible: ConsensusBookInput[], minBooks: number): ConsensusResult {
  if (eligible.length < minBooks) {
    return {
      outcome: "insufficient_books",
      nBooks: eligible.length,
      reason: `only ${eligible.length} book(s) available for consensus (need ${minBooks})`,
    };
  }

  return {
    outcome: "ok",
    fairProb: median(eligible.map((b) => b.fairProb)),
    nBooks: eligible.length,
  };
}

export function buildConsensus(
  books: ConsensusBookInput[],
  evaluatedBookmaker: string,
  targetOutcome: string,
  maxOverround: number = MAX_OVERROUND,
  minBooks: number = MIN_BOOKS,
): ConsensusResult {
  const eligible = books
    .filter((b) => b.outcome === targetOutcome)
    .filter((b) => b.bookmaker !== evaluatedBookmaker)
    .filter((b) => b.overround <= maxOverround);

  return consensusFromEligible(eligible, minBooks);
}

/**
 * Whole-market consensus (no book excluded) — used for the closing line,
 * which represents the market's fair price rather than an edge evaluated
 * against one specific book.
 */
export function buildMarketConsensus(
  books: ConsensusBookInput[],
  targetOutcome: string,
  maxOverround: number = MAX_OVERROUND,
  minBooks: number = MIN_BOOKS,
): ConsensusResult {
  const eligible = books.filter((b) => b.outcome === targetOutcome).filter((b) => b.overround <= maxOverround);
  return consensusFromEligible(eligible, minBooks);
}
