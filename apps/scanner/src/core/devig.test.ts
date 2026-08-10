import { describe, expect, it } from "vitest";
import { devigMultiplicative, devigPower } from "./devig.js";

describe("devigMultiplicative", () => {
  it("normalizes implied probabilities so they sum to 1", () => {
    // decimal odds 1.91 / 1.91 -> q = 0.5236 each, overround ~1.0471
    const probs = devigMultiplicative([1.91, 1.91]);
    expect(probs[0]).toBeCloseTo(0.5, 6);
    expect(probs[1]).toBeCloseTo(0.5, 6);
    expect(probs[0]! + probs[1]!).toBeCloseTo(1, 9);
  });

  it("is biased toward favorites relative to the true fair line (hand-computed fixture)", () => {
    // 1.50 / 2.75 -> q1=0.6667, q2=0.3636, overround=1.0303
    const probs = devigMultiplicative([1.5, 2.75]);
    expect(probs[0]).toBeCloseTo(0.6667 / 1.0303, 4);
    expect(probs[1]).toBeCloseTo(0.3636 / 1.0303, 4);
    expect(probs[0]! + probs[1]!).toBeCloseTo(1, 9);
  });
});

describe("devigPower", () => {
  it("returns 0.5/0.5 for a symmetric two-way market (k=1 is a fixed point)", () => {
    const probs = devigPower([1.91, 1.91]);
    expect(probs[0]).toBeCloseTo(0.5, 6);
    expect(probs[1]).toBeCloseTo(0.5, 6);
  });

  it("sums to 1 by construction", () => {
    const probs = devigPower([1.5, 2.75]);
    expect(probs[0]! + probs[1]!).toBeCloseTo(1, 9);
  });

  it("matches a hand-solved k for an asymmetric two-way market", () => {
    // q1 = 1/1.5 = 0.666667, q2 = 1/2.75 = 0.363636
    // Solve k such that q1^k + q2^k = 1. Hand-verified via bisection: k ~= 1.0483549
    const k = 1.0483549;
    const q1 = 1 / 1.5;
    const q2 = 1 / 2.75;
    const expected1 = Math.pow(q1, k);
    const expected2 = Math.pow(q2, k);

    const probs = devigPower([1.5, 2.75]);
    expect(probs[0]).toBeCloseTo(expected1, 6);
    expect(probs[1]).toBeCloseTo(expected2, 6);
  });

  it("handles a three-way market (soccer-style) and still sums to 1", () => {
    const probs = devigPower([2.5, 3.4, 3.0]);
    expect(probs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    // favorite (lowest price) should retain the highest fair probability
    expect(probs[0]!).toBeGreaterThan(probs[1]!);
    expect(probs[0]!).toBeGreaterThan(probs[2]!);
  });

  it("converges within the documented tolerance for a heavily vigged market", () => {
    // overround = 1.25, well above typical books but the root still falls
    // inside [0.5, 1.5] (hand-verified via bisection: k ~= 1.47477)
    const probs = devigPower([1.6, 1.6]);
    expect(probs[0]! + probs[1]!).toBeCloseTo(1, 8);
  });
});

describe("overround", () => {
  it("is the sum of implied probabilities and exceeds 1 for a real book", async () => {
    const { overround } = await import("./devig.js");
    expect(overround([1.91, 1.91])).toBeCloseTo(1.0471, 4);
  });
});
