import { describe, expect, it } from "vitest";
import { buildConsensus, buildMarketConsensus, type ConsensusBookInput } from "./consensus.js";

function book(bookmaker: string, outcome: string, priceDecimal: number, fairProb: number): ConsensusBookInput {
  return { bookmaker, outcome, priceDecimal, fairProb, overround: 1.05 };
}

// Five books agreeing closely on both sides of a two-way market, summing
// each outcome's raw median to slightly above 1 (as real per-outcome
// medians do) so renormalization has something to correct.
function fiveBookMarket(): Record<string, ConsensusBookInput[]> {
  const home = [0.51, 0.52, 0.5, 0.505, 0.515];
  const away = [0.51, 0.5, 0.52, 0.515, 0.505]; // mirrors home instead of 1-home, sum drifts above 1
  return {
    Home: home.map((p, i) => book(["A", "B", "C", "D", "E"][i]!, "Home", 1 / p, p)),
    Away: away.map((p, i) => book(["A", "B", "C", "D", "E"][i]!, "Away", 1 / p, p)),
  };
}

describe("buildMarketConsensus", () => {
  it("medians each outcome independently, then renormalizes so they sum to 1", () => {
    const result = buildMarketConsensus(fiveBookMarket());
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.perOutcome.Home!.rawProb).toBeCloseTo(0.51, 5);
    expect(result.perOutcome.Away!.rawProb).toBeCloseTo(0.51, 5);
    expect(result.rawSum).toBeCloseTo(1.02, 5);

    const sumOfFair = result.perOutcome.Home!.fairProb + result.perOutcome.Away!.fairProb;
    expect(sumOfFair).toBeCloseTo(1.0, 9);
  });

  it("is insufficient_books for the whole market if any single outcome falls short", () => {
    const market = fiveBookMarket();
    market.Away = market.Away!.slice(0, 3); // only 3 books left for Away
    const result = buildMarketConsensus(market);
    expect(result.status).toBe("insufficient_books");
    if (result.status !== "insufficient_books") return;
    expect(result.reasons.Away).toContain("3 book(s)");
  });

  it("takes the median, not the mean, of fair probabilities", () => {
    const market = fiveBookMarket();
    const result = buildMarketConsensus(market);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.perOutcome.Home!.rawProb).toBe(0.51); // middle of sorted [0.5,0.505,0.51,0.515,0.52]
    }
  });
});

describe("buildConsensus", () => {
  it("EXCLUDES the evaluated book from its own consensus", () => {
    // Book A is a wild outlier. If A were included in its own consensus,
    // the median would be dragged toward it.
    const market: Record<string, ConsensusBookInput[]> = {
      Home: [
        book("A", "Home", 1.01, 0.99),
        book("B", "Home", 1.9, 0.5),
        book("C", "Home", 1.95, 0.49),
        book("D", "Home", 2.0, 0.48),
        book("E", "Home", 2.05, 0.47),
        book("F", "Home", 2.1, 0.46),
      ],
      Away: [
        book("A", "Away", 20, 0.01),
        book("B", "Away", 2.0, 0.5),
        book("C", "Away", 2.04, 0.51),
        book("D", "Away", 2.08, 0.52),
        book("E", "Away", 2.13, 0.53),
        book("F", "Away", 2.17, 0.54),
      ],
    };

    const result = buildConsensus(market, "A");
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      // median of B..F's fair probs, none of which is anywhere near A's outlier
      expect(result.perOutcome.Home!.rawProb).toBeLessThan(0.6);
      expect(result.perOutcome.Home!.nBooks).toBe(5);
    }
  });

  it("excludes the evaluated book's canonical entity too (lowvig <-> betonlineag)", () => {
    const market: Record<string, ConsensusBookInput[]> = {
      Home: [
        book("lowvig", "Home", 2.0, 0.5),
        book("betonlineag", "Home", 2.0, 0.5),
        book("B", "Home", 1.9, 0.51),
        book("C", "Home", 1.95, 0.505),
        book("D", "Home", 2.0, 0.5),
        book("E", "Home", 2.05, 0.495),
        book("F", "Home", 2.1, 0.49),
      ],
    };

    // Evaluating "lowvig" should also exclude "betonlineag" from its
    // consensus — they're the same entity. Only B..F should remain (5).
    const result = buildConsensus({ Home: market.Home! }, "lowvig", 5);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.perOutcome.Home!.nBooks).toBe(5);
    }
  });
});
