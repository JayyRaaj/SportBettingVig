import { describe, expect, it } from "vitest";
import { applyBookEligibility } from "./bookEligibility.js";
import type { ConsensusBookInput } from "./consensus.js";

function book(
  bookmaker: string,
  outcome: string,
  fairProb: number,
  overround = 1.05,
  priceDecimal = 1 / fairProb,
): ConsensusBookInput {
  return { bookmaker, outcome, priceDecimal, fairProb, overround };
}

// Five books tightly agreeing around ~0.50/0.50 on a two-way market.
function agreeingPool(namesOverride?: string[]): ConsensusBookInput[] {
  const names = namesOverride ?? ["A", "B", "C", "D", "E"];
  const homeProbs = [0.5, 0.505, 0.495, 0.51, 0.49];
  const rows: ConsensusBookInput[] = [];
  names.forEach((name, i) => {
    const h = homeProbs[i]!;
    rows.push(book(name, "Home", h));
    rows.push(book(name, "Away", 1 - h));
  });
  return rows;
}

describe("applyBookEligibility", () => {
  it("passes a clean, agreeing 5-book pool through untouched", () => {
    const result = applyBookEligibility(agreeingPool(), null);
    expect(result.exclusions).toEqual([]);
    expect(result.eligibleByOutcome.Home).toHaveLength(5);
    expect(result.eligibleByOutcome.Away).toHaveLength(5);
  });

  it("collapses lowvig into betonlineag, casting a single vote", () => {
    const books = [
      ...agreeingPool(["betonlineag", "B", "C", "D", "E"]),
      // lowvig quotes identically to betonlineag — should not add a second vote
      book("lowvig", "Home", 0.5),
      book("lowvig", "Away", 0.5),
    ];
    const result = applyBookEligibility(books, null);
    expect(result.eligibleByOutcome.Home).toHaveLength(5);
    expect(result.eligibleByOutcome.Home!.filter((b) => b.bookmaker === "betonlineag")).toHaveLength(1);
    expect(result.eligibleByOutcome.Home!.some((b) => b.bookmaker === "lowvig")).toBe(false);
  });

  it("excludes a book below the overround floor", () => {
    const books = agreeingPool();
    books.push(book("G", "Home", 0.5, 1.001), book("G", "Away", 0.5, 1.001));
    const result = applyBookEligibility(books, null);
    expect(result.exclusions).toContainEqual({
      bookmaker: "G",
      outcome: "Home",
      reason: "overround_floor",
      value: 1.001,
    });
  });

  it("excludes a book above the overround ceiling", () => {
    const books = agreeingPool();
    books.push(book("G", "Home", 0.5, 1.2), book("G", "Away", 0.5, 1.2));
    const result = applyBookEligibility(books, null);
    expect(result.exclusions).toContainEqual({
      bookmaker: "G",
      outcome: "Home",
      reason: "overround_ceiling",
      value: 1.2,
    });
  });

  it("excludes a synthetic frozen line 15 percentage points off the median", () => {
    // Market sits at ~0.50; FanDuel frozen far off at 0.65 (15pp deviation).
    const books = [
      ...agreeingPool(),
      book("fanduel", "Home", 0.65),
      book("fanduel", "Away", 0.35),
    ];
    const result = applyBookEligibility(books, null);
    const exclusion = result.exclusions.find((e) => e.bookmaker === "fanduel" && e.outcome === "Home");
    expect(exclusion?.reason).toBe("deviation");
    expect(exclusion?.value).toBeCloseTo(0.15, 2);
    expect(result.eligibleByOutcome.Home!.some((b) => b.bookmaker === "fanduel")).toBe(false);
  });

  it("excludes a book absent from the last 3 consecutive polls (continuity)", () => {
    const books = agreeingPool();
    const continuityEligible = new Set(["A", "B", "C", "D"]); // E absent from prior polls
    const result = applyBookEligibility(books, continuityEligible);
    expect(result.exclusions).toContainEqual({
      bookmaker: "E",
      outcome: "Home",
      reason: "continuity",
      value: 0,
    });
    expect(result.eligibleByOutcome.Home!.some((b) => b.bookmaker === "E")).toBe(false);
  });

  it("excludes an outcome priced above 6.0 or below 1.15", () => {
    // fairProb matches the pool's ~0.5 median (so this book clears the
    // deviation filter) but the price itself is outside the legal band —
    // isolates the extreme-price guard from the other filters.
    const books = agreeingPool();
    books.push(book("G", "Home", 0.5, 1.05, 1.02)); // price 1.02, below 1.15
    books.push(book("G", "Away", 0.5, 1.05, 55)); // price 55, above 6.0

    const result = applyBookEligibility(books, null);
    const homeExclusion = result.exclusions.find((e) => e.bookmaker === "G" && e.outcome === "Home");
    expect(homeExclusion?.reason).toBe("extreme_price");
    expect(homeExclusion?.value).toBe(1.02);
  });

  it("requires ≥5 books after all filters — fewer than 5 survivors means the caller sees insufficient_books upstream", () => {
    const books = agreeingPool().slice(0, 6); // 3 books (2 rows each)
    const result = applyBookEligibility(books, null);
    expect(result.eligibleByOutcome.Home).toHaveLength(3);
    // applyBookEligibility itself doesn't enforce the 5-book gate — that's
    // buildMarketConsensus's job downstream, given eligibleByOutcome.
  });
});
