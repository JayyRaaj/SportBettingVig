import { devigBook, type DevigMethod } from "./devig.js";
import { applyBookEligibility } from "./bookEligibility.js";
import { buildMarketConsensus, type ConsensusBookInput } from "./consensus.js";

export interface ClosingSnapshotRow {
  bookmaker: string;
  outcome: string;
  priceDecimal: number;
}

export interface ClosingLineRow {
  outcome: string;
  closingFairProb: number;
  closingDecimal: number;
  nBooks: number;
}

export interface ClosingLineSkip {
  outcome: string;
  reason: string;
}

export interface ClosingLineComputation {
  rows: ClosingLineRow[];
  skipped: ClosingLineSkip[];
}

/**
 * Computes the closing line (whole-market consensus fair price) for every
 * outcome quoted in the final pre-start snapshot of one event, after
 * running the same FIX 4 eligibility pipeline used for live signals (a
 * frozen/erroneous book shouldn't corrupt the closing line any more than it
 * should corrupt a live signal). Math spec section 5 (CLV): p_close from
 * the final snapshot, d_close = 1 / p_close.
 */
export function computeClosingLines(
  snapshotRows: ClosingSnapshotRow[],
  devigMethod: DevigMethod = "power",
  continuityEligible: ReadonlySet<string> | null = null,
): ClosingLineComputation {
  const byBookmaker = new Map<string, ClosingSnapshotRow[]>();
  for (const row of snapshotRows) {
    const existing = byBookmaker.get(row.bookmaker);
    if (existing) existing.push(row);
    else byBookmaker.set(row.bookmaker, [row]);
  }

  const consensusInputs: ConsensusBookInput[] = [];
  const outcomes = new Set<string>();

  for (const [bookmaker, rows] of byBookmaker) {
    const quotes = rows.map((r) => ({ outcome: r.outcome, priceDecimal: r.priceDecimal }));
    const deviged = devigBook(quotes, devigMethod);
    for (const row of rows) {
      outcomes.add(row.outcome);
      consensusInputs.push({
        bookmaker,
        outcome: row.outcome,
        priceDecimal: row.priceDecimal,
        fairProb: deviged.fairProbByOutcome[row.outcome]!,
        overround: deviged.overround,
      });
    }
  }

  const eligibility = applyBookEligibility(consensusInputs, continuityEligible);
  const consensus = buildMarketConsensus(eligibility.eligibleByOutcome);

  const rows: ClosingLineRow[] = [];
  const skipped: ClosingLineSkip[] = [];

  if (consensus.status !== "ok") {
    for (const outcome of outcomes) {
      skipped.push({ outcome, reason: consensus.reasons[outcome] ?? "market-wide insufficient_books" });
    }
    return { rows, skipped };
  }

  for (const outcome of outcomes) {
    const outcomeConsensus = consensus.perOutcome[outcome];
    if (!outcomeConsensus) {
      skipped.push({ outcome, reason: "no eligible books quoted this outcome" });
      continue;
    }
    rows.push({
      outcome,
      closingFairProb: outcomeConsensus.fairProb,
      closingDecimal: 1 / outcomeConsensus.fairProb,
      nBooks: outcomeConsensus.nBooks,
    });
  }

  return { rows, skipped };
}
