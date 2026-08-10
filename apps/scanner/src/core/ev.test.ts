import { describe, expect, it } from "vitest";
import { calculateEv, calculateKelly } from "./ev.js";

describe("calculateEv", () => {
  it("computes EV and EV% exactly per spec: EV = p*(d-1) - (1-p)", () => {
    // p=0.5, d=2.2 -> EV = 0.5*1.2 - 0.5 = 0.6 - 0.5 = 0.1 -> 10%
    const result = calculateEv(0.5, 2.2);
    expect(result.ev).toBeCloseTo(0.1, 9);
    expect(result.evPct).toBeCloseTo(10, 9);
  });

  it("is negative when the book's price is worse than fair", () => {
    // p=0.5, d=1.8 -> EV = 0.5*0.8 - 0.5 = 0.4 - 0.5 = -0.1
    const result = calculateEv(0.5, 1.8);
    expect(result.ev).toBeLessThan(0);
  });

  it("is exactly zero at the fair price (d = 1/p)", () => {
    const p = 0.4;
    const d = 1 / p;
    const result = calculateEv(p, d);
    expect(result.ev).toBeCloseTo(0, 9);
  });
});

describe("calculateKelly", () => {
  it("computes quarter Kelly capped at 2% bankroll", () => {
    // p=0.55, d=2.2 -> full kelly = (0.55*2.2 - 1) / (2.2-1) = (1.21-1)/1.2 = 0.175
    // quarter kelly = 0.04375, capped at 0.02
    const result = calculateKelly(0.55, 2.2);
    expect(result).toBeCloseTo(0.02, 9);
  });

  it("returns the uncapped quarter Kelly when it is below the 2% cap", () => {
    // p=0.51, d=2.0 -> full kelly = (0.51*2 - 1)/(2-1) = 0.02, quarter = 0.005
    const result = calculateKelly(0.51, 2.0);
    expect(result).toBeCloseTo(0.005, 9);
  });

  it("follows the spec literally (no floor) when full Kelly is negative", () => {
    // Signals are only ever logged at EV% >= 2.0, so full Kelly is positive
    // in practice — but the formula per spec is min(), not clamp(), so a
    // negative input passes straight through rather than being floored.
    // p=0.3, d=2.0 -> full kelly = (0.3*2-1)/(2-1) = -0.4, quarter = -0.1
    const result = calculateKelly(0.3, 2.0);
    expect(result).toBeCloseTo(-0.1, 9);
  });
});
