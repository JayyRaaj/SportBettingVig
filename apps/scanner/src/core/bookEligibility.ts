// FIX 4 (remediation spec): the existing `overround > 1.12` filter never
// excluded a single row in practice (highest observed average was 1.0556) —
// it wasn't protecting anything. This module is the real eligibility
// pipeline: entity dedup, then five filters applied in spec order, each
// exclusion logged with enough detail (book, outcome, reason, value) to show
// which filter is doing the work.
import { canonicalizeBookmaker } from "../config/bookEntityMap.js";
import { median, type ConsensusBookInput } from "./consensus.js";

export const OVERROUND_FLOOR = 1.005;
export const OVERROUND_CEILING = 1.12;
export const DEVIATION_THRESHOLD_PP = 0.08;
export const MIN_PRICE = 1.15;
export const MAX_PRICE = 6.0;

export type ExclusionReason =
  | "overround_floor"
  | "overround_ceiling"
  | "deviation"
  | "continuity"
  | "extreme_price";

export interface ExclusionRecord {
  bookmaker: string;
  outcome: string;
  reason: ExclusionReason;
  value: number;
}

export interface EligibilityResult {
  /** Eligible books per outcome, entity-collapsed (one row per canonical bookmaker). */
  eligibleByOutcome: Record<string, ConsensusBookInput[]>;
  exclusions: ExclusionRecord[];
}

/**
 * Collapses lowvig/betonlineag (FIX 2) and applies the FIX 4 eligibility
 * filters to every book quoting a market, in spec order. `continuityEligible`
 * is the set of raw bookmaker keys that appeared in each of the last 3
 * distinct snapshot polls for this event; pass `null` to skip the continuity
 * filter entirely (e.g. when no poll history is available yet).
 */
export function applyBookEligibility(
  books: readonly ConsensusBookInput[],
  continuityEligible: ReadonlySet<string> | null,
): EligibilityResult {
  const exclusions: ExclusionRecord[] = [];

  // Step 0: canonicalize + dedupe (FIX 2) — one row per (canonical
  // bookmaker, outcome), keeping the first occurrence. Duplicate quotes are
  // byte-identical per the spec's evidence, so which one survives doesn't
  // matter; that a second one existed does (it must not cast a second vote).
  const seen = new Set<string>();
  const collapsed: ConsensusBookInput[] = [];
  for (const book of books) {
    const canonical = canonicalizeBookmaker(book.bookmaker);
    const key = `${canonical}|${book.outcome}`;
    if (seen.has(key)) continue;
    seen.add(key);
    collapsed.push({ ...book, bookmaker: canonical });
  }

  // Steps 1-2: overround floor/ceiling exclude a whole book (all its
  // outcome rows) — overround is a market-level property of that book.
  const byBookmaker = new Map<string, ConsensusBookInput[]>();
  for (const book of collapsed) {
    const rows = byBookmaker.get(book.bookmaker);
    if (rows) rows.push(book);
    else byBookmaker.set(book.bookmaker, [book]);
  }

  const survivingOverround: ConsensusBookInput[] = [];
  for (const [bookmaker, rows] of byBookmaker) {
    const overround = rows[0]!.overround;
    if (overround < OVERROUND_FLOOR) {
      for (const row of rows) {
        exclusions.push({ bookmaker, outcome: row.outcome, reason: "overround_floor", value: overround });
      }
      continue;
    }
    if (overround > OVERROUND_CEILING) {
      for (const row of rows) {
        exclusions.push({ bookmaker, outcome: row.outcome, reason: "overround_ceiling", value: overround });
      }
      continue;
    }
    survivingOverround.push(...rows);
  }

  // Step 3: deviation, per outcome — a book's fair prob compared against the
  // median of every OTHER surviving book's fair prob for the same outcome.
  const byOutcome = new Map<string, ConsensusBookInput[]>();
  for (const book of survivingOverround) {
    const rows = byOutcome.get(book.outcome);
    if (rows) rows.push(book);
    else byOutcome.set(book.outcome, [book]);
  }

  const survivingDeviation: ConsensusBookInput[] = [];
  for (const [outcome, rows] of byOutcome) {
    for (const row of rows) {
      const others = rows.filter((r) => r.bookmaker !== row.bookmaker).map((r) => r.fairProb);
      if (others.length === 0) {
        survivingDeviation.push(row);
        continue;
      }
      const deviation = Math.abs(row.fairProb - median(others));
      if (deviation > DEVIATION_THRESHOLD_PP) {
        exclusions.push({ bookmaker: row.bookmaker, outcome, reason: "deviation", value: deviation });
        continue;
      }
      survivingDeviation.push(row);
    }
  }

  // Step 4: continuity — a whole-book exclusion, same as overround.
  let survivingContinuity = survivingDeviation;
  if (continuityEligible != null) {
    survivingContinuity = [];
    for (const row of survivingDeviation) {
      if (continuityEligible.has(row.bookmaker)) {
        survivingContinuity.push(row);
      } else {
        exclusions.push({ bookmaker: row.bookmaker, outcome: row.outcome, reason: "continuity", value: 0 });
      }
    }
  }

  // Step 5: extreme price guard, per (book, outcome).
  const eligibleByOutcome: Record<string, ConsensusBookInput[]> = {};
  for (const row of survivingContinuity) {
    if (row.priceDecimal > MAX_PRICE || row.priceDecimal < MIN_PRICE) {
      exclusions.push({
        bookmaker: row.bookmaker,
        outcome: row.outcome,
        reason: "extreme_price",
        value: row.priceDecimal,
      });
      continue;
    }
    const list = eligibleByOutcome[row.outcome];
    if (list) list.push(row);
    else eligibleByOutcome[row.outcome] = [row];
  }

  return { eligibleByOutcome, exclusions };
}
