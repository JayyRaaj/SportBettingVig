import { describe, expect, it } from "vitest";
import { buildConsensus, type ConsensusBookInput } from "./consensus.js";

function book(bookmaker: string, priceDecimal: number, overround: number): ConsensusBookInput {
  return { bookmaker, outcome: "Yankees", priceDecimal, fairProb: 1 / priceDecimal / overround, overround };
}

// Six books, all quoting the same fair-ish price so the median is unambiguous.
function sixBooks(targetPrice: number, targetOverround = 1.05): ConsensusBookInput[] {
  return [
    book("A", targetPrice, targetOverround),
    book("B", 1.9, 1.05),
    book("C", 1.95, 1.05),
    book("D", 2.0, 1.05),
    book("E", 2.05, 1.05),
    book("F", 2.1, 1.05),
  ];
}

describe("buildConsensus", () => {
  it("EXCLUDES the evaluated book from its own consensus", () => {
    // Book A is a wild outlier (1.01, ~99% implied prob). If A were included
    // in its own consensus, the median would be dragged toward it and EV
    // against A would be understated. This test fails if exclusion is broken.
    const books = sixBooks(1.01);
    const result = buildConsensus(books, "A", "Yankees");
    expect(result.outcome).toBe("ok");
    if (result.outcome === "ok") {
      // median of B..F's fair probs, none of which is anywhere near A's 0.99
      expect(result.fairProb).toBeLessThan(0.6);
      expect(result.nBooks).toBe(5);
    }
  });

  it("discards books with overround above 1.12 on a two-way market", () => {
    const books = [
      ...sixBooks(2.0),
      book("G", 2.0, 1.2), // too soft, should be excluded from B's consensus too
    ];
    const result = buildConsensus(books, "A", "Yankees");
    expect(result.outcome).toBe("ok");
    if (result.outcome === "ok") {
      expect(result.nBooks).toBe(5); // G excluded, A excluded (it's the eval target)
    }
  });

  it("requires at least 5 remaining books, otherwise skips with a reason", () => {
    const books = sixBooks(2.0).slice(0, 4); // only 4 total, 3 remain after excluding A
    const result = buildConsensus(books, "A", "Yankees");
    expect(result.outcome).toBe("insufficient_books");
    if (result.outcome === "insufficient_books") {
      expect(result.nBooks).toBe(3);
    }
  });

  it("takes the median, not the mean, of remaining fair probabilities", () => {
    // fair probs excluding A: 1/1.9/1.05=0.5013, 1/1.95/1.05=0.4883,
    // 1/2.0/1.05=0.4762, 1/2.05/1.05=0.4644, 1/2.1/1.05=0.4535
    // sorted: 0.4535, 0.4644, 0.4762, 0.4883, 0.5013 -> median = 0.4762
    const books = sixBooks(2.0);
    const result = buildConsensus(books, "A", "Yankees");
    expect(result.outcome).toBe("ok");
    if (result.outcome === "ok") {
      expect(result.fairProb).toBeCloseTo(0.4762, 3);
    }
  });

  it("only considers quotes for the target outcome", () => {
    const books: ConsensusBookInput[] = [
      book("A", 2.0, 1.05),
      book("B", 1.9, 1.05),
      book("C", 1.95, 1.05),
      book("D", 2.0, 1.05),
      book("E", 2.05, 1.05),
      book("F", 2.1, 1.05),
      { bookmaker: "G", outcome: "Red Sox", priceDecimal: 1.5, fairProb: 0.9, overround: 1.05 },
    ];
    const result = buildConsensus(books, "A", "Yankees");
    expect(result.outcome).toBe("ok");
    if (result.outcome === "ok") {
      expect(result.nBooks).toBe(5); // G's Red Sox quote never enters this outcome's consensus
    }
  });
});
