import { devigBook, type DevigMethod } from "./devig.js";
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
 * outcome quoted in the final pre-start snapshot of one event. Math spec
 * section 5 (CLV): p_close from the final snapshot, d_close = 1 / p_close.
 */
export function computeClosingLines(
  snapshotRows: ClosingSnapshotRow[],
  devigMethod: DevigMethod = "power",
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

  const rows: ClosingLineRow[] = [];
  const skipped: ClosingLineSkip[] = [];

  for (const outcome of outcomes) {
    const consensus = buildMarketConsensus(consensusInputs, outcome);
    if (consensus.outcome !== "ok") {
      skipped.push({ outcome, reason: consensus.reason });
      continue;
    }
    rows.push({
      outcome,
      closingFairProb: consensus.fairProb,
      closingDecimal: 1 / consensus.fairProb,
      nBooks: consensus.nBooks,
    });
  }

  return { rows, skipped };
}
