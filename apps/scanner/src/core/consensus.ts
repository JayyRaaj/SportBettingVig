// Math spec section 2 ("Consensus fair probability"), prompt.md, as amended
// by the remediation spec (FIX 3, FIX 4):
//
// To evaluate book B on a given event:
//   1. Collect the de-vigged fair probability from every book EXCEPT B
//   2. Run the FIX 4 eligibility pipeline (entity dedup, overround
//      floor/ceiling, deviation, continuity, extreme price)
//   3. Require at least 5 remaining books per outcome, else skip
//   4. Take the median per outcome (raw), then renormalize across outcomes
//      so they sum to exactly 1 (FIX 3) — medians computed independently
//      per outcome don't sum to 1 on their own, and that drift lands
//      directly in EV.
//
// Excluding B from its own consensus is not optional — including it drags
// the consensus toward the outlier and systematically understates EV.

import { canonicalizeBookmaker } from "../config/bookEntityMap.js";

export const MIN_BOOKS = 5;
export const RAW_SUM_DRIFT_WARNING_THRESHOLD = 0.03;

export interface ConsensusBookInput {
  bookmaker: string;
  outcome: string;
  priceDecimal: number;
  fairProb: number;
  overround: number;
}

export interface OutcomeConsensus {
  outcome: string;
  rawProb: number;
  fairProb: number;
  nBooks: number;
}

export type RenormalizedConsensusResult =
  | { status: "ok"; rawSum: number; perOutcome: Record<string, OutcomeConsensus> }
  | { status: "insufficient_books"; reasons: Record<string, string> };

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/**
 * Whole-market consensus: takes the per-outcome eligible book pool (already
 * run through the FIX 4 eligibility pipeline), medians each outcome
 * independently, then renormalizes across outcomes so the market's
 * consensus fair probabilities sum to exactly 1. If any outcome has fewer
 * than `minBooks` eligible books, the whole market is `insufficient_books`
 * (renormalization is meaningless with a missing outcome).
 */
export function buildMarketConsensus(
  eligibleByOutcome: Readonly<Record<string, ConsensusBookInput[]>>,
  minBooks: number = MIN_BOOKS,
): RenormalizedConsensusResult {
  const outcomes = Object.keys(eligibleByOutcome);
  const rawByOutcome: Record<string, number> = {};
  const nBooksByOutcome: Record<string, number> = {};
  const reasons: Record<string, string> = {};

  for (const outcome of outcomes) {
    const books = eligibleByOutcome[outcome] ?? [];
    nBooksByOutcome[outcome] = books.length;
    if (books.length < minBooks) {
      reasons[outcome] = `only ${books.length} book(s) available for consensus (need ${minBooks})`;
      continue;
    }
    rawByOutcome[outcome] = median(books.map((b) => b.fairProb));
  }

  if (Object.keys(reasons).length > 0) {
    return { status: "insufficient_books", reasons };
  }

  const rawSum = Object.values(rawByOutcome).reduce((sum, v) => sum + v, 0);
  const perOutcome: Record<string, OutcomeConsensus> = {};
  for (const outcome of outcomes) {
    const rawProb = rawByOutcome[outcome]!;
    perOutcome[outcome] = {
      outcome,
      rawProb,
      fairProb: rawProb / rawSum,
      nBooks: nBooksByOutcome[outcome]!,
    };
  }

  return { status: "ok", rawSum, perOutcome };
}

/**
 * Same as `buildMarketConsensus`, but first excludes `evaluatedBookmaker`
 * (and anything the entity map collapses onto the same canonical book) from
 * every outcome's eligible pool — a book must never vote in its own
 * consensus.
 */
export function buildConsensus(
  eligibleByOutcome: Readonly<Record<string, ConsensusBookInput[]>>,
  evaluatedBookmaker: string,
  minBooks: number = MIN_BOOKS,
): RenormalizedConsensusResult {
  const canonicalEvaluated = canonicalizeBookmaker(evaluatedBookmaker);
  const filtered: Record<string, ConsensusBookInput[]> = {};
  for (const [outcome, books] of Object.entries(eligibleByOutcome)) {
    filtered[outcome] = books.filter((b) => canonicalizeBookmaker(b.bookmaker) !== canonicalEvaluated);
  }
  return buildMarketConsensus(filtered, minBooks);
}
