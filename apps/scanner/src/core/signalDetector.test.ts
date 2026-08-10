import { describe, expect, it } from "vitest";
import { detectSignals } from "./signalDetector.js";
import type { OddsApiOddsEvent } from "../api/types.js";

function bookmaker(key: string, yankeesPrice: number, redSoxPrice: number) {
  return {
    key,
    title: key,
    last_update: "2026-08-10T00:00:00Z",
    markets: [
      {
        key: "h2h",
        last_update: "2026-08-10T00:00:00Z",
        outcomes: [
          { name: "Yankees", price: yankeesPrice },
          { name: "Red Sox", price: redSoxPrice },
        ],
      },
    ],
  };
}

const BASE_EVENT: Omit<OddsApiOddsEvent, "bookmakers"> = {
  id: "evt1",
  sport_key: "baseball_mlb",
  sport_title: "MLB",
  commence_time: "2026-08-10T23:00:00Z",
  home_team: "Yankees",
  away_team: "Red Sox",
};

describe("detectSignals", () => {
  it("flags a book quoting a materially better price than the consensus", () => {
    const events: OddsApiOddsEvent[] = [
      {
        ...BASE_EVENT,
        bookmakers: [
          bookmaker("outlier", 2.5, 1.65), // way above the pack on Yankees
          bookmaker("b", 1.9, 2.0),
          bookmaker("c", 1.92, 1.98),
          bookmaker("d", 1.91, 1.99),
          bookmaker("e", 1.93, 1.97),
          bookmaker("f", 1.9, 2.0),
        ],
      },
    ];

    const signals = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    const outlierYankees = signals.find((s) => s.bookmaker === "outlier" && s.outcome === "Yankees");
    expect(outlierYankees).toBeDefined();
    expect(outlierYankees!.evPct).toBeGreaterThanOrEqual(2.0);
    expect(outlierYankees!.nBooksInConsensus).toBe(5);
  });

  it("does not flag a book whose price is in line with consensus", () => {
    const events: OddsApiOddsEvent[] = [
      {
        ...BASE_EVENT,
        bookmakers: [
          bookmaker("a", 1.91, 1.99),
          bookmaker("b", 1.9, 2.0),
          bookmaker("c", 1.92, 1.98),
          bookmaker("d", 1.91, 1.99),
          bookmaker("e", 1.93, 1.97),
          bookmaker("f", 1.9, 2.0),
        ],
      },
    ];

    const signals = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    expect(signals).toHaveLength(0);
  });

  it("skips evaluation entirely when fewer than 5 other books are present", () => {
    const events: OddsApiOddsEvent[] = [
      {
        ...BASE_EVENT,
        bookmakers: [bookmaker("outlier", 2.5, 1.65), bookmaker("b", 1.9, 2.0), bookmaker("c", 1.92, 1.98)],
      },
    ];

    const signals = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    expect(signals).toHaveLength(0);
  });
});
