import { describe, expect, it } from "vitest";
import { tierForTimeToStart } from "./tiers.js";

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

describe("tierForTimeToStart", () => {
  it("does not poll when more than 12h out", () => {
    expect(tierForTimeToStart(12 * HOUR + MIN)).toEqual({ tier: "dormant", intervalMinutes: null });
  });

  it("polls every 120min at exactly 12h out", () => {
    expect(tierForTimeToStart(12 * HOUR)).toEqual({ tier: "far", intervalMinutes: 120 });
  });

  it("polls every 120min just above the 6h boundary", () => {
    expect(tierForTimeToStart(6 * HOUR + MIN)).toEqual({ tier: "far", intervalMinutes: 120 });
  });

  it("polls every 30min at exactly 6h out", () => {
    expect(tierForTimeToStart(6 * HOUR)).toEqual({ tier: "mid", intervalMinutes: 30 });
  });

  it("polls every 30min just above the 2h boundary", () => {
    expect(tierForTimeToStart(2 * HOUR + MIN)).toEqual({ tier: "mid", intervalMinutes: 30 });
  });

  it("polls every 10min at exactly 2h out", () => {
    expect(tierForTimeToStart(2 * HOUR)).toEqual({ tier: "near", intervalMinutes: 10 });
  });

  it("polls every 10min just above the 20min boundary", () => {
    expect(tierForTimeToStart(20 * MIN + 1000)).toEqual({ tier: "near", intervalMinutes: 10 });
  });

  it("polls every 3min at exactly 20min out", () => {
    expect(tierForTimeToStart(20 * MIN)).toEqual({ tier: "final", intervalMinutes: 3 });
  });

  it("polls every 3min right up to start", () => {
    expect(tierForTimeToStart(1000)).toEqual({ tier: "final", intervalMinutes: 3 });
  });

  it("stops polling once the game has started", () => {
    expect(tierForTimeToStart(0)).toEqual({ tier: "started", intervalMinutes: null });
    expect(tierForTimeToStart(-1000)).toEqual({ tier: "started", intervalMinutes: null });
  });
});
