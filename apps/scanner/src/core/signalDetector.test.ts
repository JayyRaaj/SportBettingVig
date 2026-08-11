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
    // 2.05 vs. the pack's ~1.90-1.93 is a real ~4-5% edge but stays well
    // under the FIX 4 deviation threshold (8pp) — a big enough gap (e.g.
    // 2.5) is now correctly treated as a frozen/erroneous line, not a
    // signal (see the deviation-exclusion test below).
    const events: OddsApiOddsEvent[] = [
      {
        ...BASE_EVENT,
        bookmakers: [
          bookmaker("outlier", 2.05, 1.85),
          bookmaker("b", 1.9, 2.0),
          bookmaker("c", 1.92, 1.98),
          bookmaker("d", 1.91, 1.99),
          bookmaker("e", 1.93, 1.97),
          bookmaker("f", 1.9, 2.0),
        ],
      },
    ];

    const { rows } = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    const outlierYankees = rows.find((s) => s.bookmaker === "outlier" && s.outcome === "Yankees");
    expect(outlierYankees).toBeDefined();
    expect(outlierYankees!.evPct).toBeGreaterThanOrEqual(2.0);
    expect(outlierYankees!.nBooksInConsensus).toBe(5);
    // per-outcome fair probs should sum to 1 (FIX 3)
    const redSoxSignal = rows.find((s) => s.bookmaker === "outlier" && s.outcome === "Red Sox");
    if (redSoxSignal) {
      expect(outlierYankees!.consensusFairProb + redSoxSignal.consensusFairProb).toBeCloseTo(1.0, 9);
    }
  });

  it("FIX 4: a >8pp deviation is treated as a frozen/erroneous line, not a signal", () => {
    const events: OddsApiOddsEvent[] = [
      {
        ...BASE_EVENT,
        bookmakers: [
          bookmaker("frozen", 2.5, 1.65), // far outside the pack — not a legitimate edge per FIX 4
          bookmaker("b", 1.9, 2.0),
          bookmaker("c", 1.92, 1.98),
          bookmaker("d", 1.91, 1.99),
          bookmaker("e", 1.93, 1.97),
          bookmaker("f", 1.9, 2.0),
        ],
      },
    ];

    const { rows, exclusions } = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    expect(rows.find((s) => s.bookmaker === "frozen")).toBeUndefined();
    expect(exclusions).toContainEqual(
      expect.objectContaining({ bookmaker: "frozen", outcome: "Yankees", reason: "deviation" }),
    );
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

    const { rows } = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    expect(rows).toHaveLength(0);
  });

  it("skips evaluation entirely when fewer than 5 other books are present", () => {
    const events: OddsApiOddsEvent[] = [
      {
        ...BASE_EVENT,
        bookmakers: [bookmaker("outlier", 2.5, 1.65), bookmaker("b", 1.9, 2.0), bookmaker("c", 1.92, 1.98)],
      },
    ];

    const { rows } = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    expect(rows).toHaveLength(0);
  });

  it("FIX 1: never evaluates an event whose commence_time has already passed", () => {
    const events: OddsApiOddsEvent[] = [
      {
        ...BASE_EVENT,
        commence_time: "2026-08-10T10:00:00Z", // in the past relative to detectedAt below
        bookmakers: [
          bookmaker("outlier", 2.5, 1.65),
          bookmaker("b", 1.9, 2.0),
          bookmaker("c", 1.92, 1.98),
          bookmaker("d", 1.91, 1.99),
          bookmaker("e", 1.93, 1.97),
          bookmaker("f", 1.9, 2.0),
        ],
      },
    ];

    const { rows, exclusions } = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    expect(rows).toHaveLength(0);
    expect(exclusions).toHaveLength(0); // event skipped before eligibility even runs
  });

  it("FIX 2: excludes lowvig from its own consensus when evaluating betonlineag (same entity)", () => {
    const events: OddsApiOddsEvent[] = [
      {
        ...BASE_EVENT,
        bookmakers: [
          bookmaker("betonlineag", 1.9, 2.0),
          bookmaker("lowvig", 1.9, 2.0), // identical quote, same operator
          bookmaker("b", 1.91, 1.99),
          bookmaker("c", 1.92, 1.98),
          bookmaker("d", 1.91, 1.99),
          bookmaker("e", 1.93, 1.97),
        ],
      },
    ];

    const { rows } = detectSignals(events, new Date("2026-08-10T12:00:00Z"));
    const betonline = rows.find((s) => s.bookmaker === "betonlineag" && s.outcome === "Yankees");
    // Only b..e remain (4 books) once betonlineag/lowvig are collapsed and
    // excluded from their own consensus — below the 5-book minimum, so no
    // signal should ever be emitted for either alias here.
    expect(betonline).toBeUndefined();
  });
});
