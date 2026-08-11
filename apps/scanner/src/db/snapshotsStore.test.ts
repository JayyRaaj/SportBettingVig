import { describe, expect, it } from "vitest";
import { buildSnapshotRows } from "./snapshotsStore.js";
import type { OddsApiOddsEvent } from "../api/types.js";

const CAPTURED_AT = new Date("2026-08-06T12:00:00.000Z");

function event(overrides: Partial<OddsApiOddsEvent> = {}): OddsApiOddsEvent {
  return {
    id: "evt1",
    sport_key: "baseball_mlb",
    sport_title: "MLB",
    commence_time: "2026-08-06T23:00:00Z",
    home_team: "Home",
    away_team: "Away",
    bookmakers: [
      {
        key: "fanduel",
        title: "FanDuel",
        last_update: "2026-08-06T11:59:00Z",
        markets: [
          {
            key: "h2h",
            last_update: "2026-08-06T11:59:00Z",
            outcomes: [
              { name: "Home", price: 2.0 },
              { name: "Away", price: 2.0 },
            ],
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("buildSnapshotRows", () => {
  it("emits one row per outcome, tagged with capturedAt and creditsCharged", () => {
    const rows = buildSnapshotRows([event()], CAPTURED_AT, 1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      capturedAt: CAPTURED_AT,
      eventId: "evt1",
      bookmaker: "fanduel",
      market: "h2h",
      outcome: "Home",
      priceDecimal: 2.0,
      creditsCharged: 1,
    });
  });

  it("computes overround as the sum of implied probabilities for the market", () => {
    // 1/2.0 + 1/2.0 = 1.0 exactly (a fair two-way book)
    const rows = buildSnapshotRows([event()], CAPTURED_AT, 1);
    expect(rows[0]?.bookOverround).toBeCloseTo(1.0, 9);
    expect(rows[1]?.bookOverround).toBeCloseTo(1.0, 9);
  });

  it("computes a >1 overround for a vigged book", () => {
    const vigged = event({
      bookmakers: [
        {
          key: "draftkings",
          title: "DraftKings",
          last_update: "2026-08-06T11:59:00Z",
          markets: [
            {
              key: "h2h",
              last_update: "2026-08-06T11:59:00Z",
              outcomes: [
                { name: "Home", price: 1.91 },
                { name: "Away", price: 1.91 },
              ],
            },
          ],
        },
      ],
    });
    const rows = buildSnapshotRows([vigged], CAPTURED_AT, 1);
    expect(rows[0]?.bookOverround).toBeCloseTo(1 / 1.91 + 1 / 1.91, 9);
    expect(rows[0]?.bookOverround).toBeGreaterThan(1.0);
  });

  it("skips markets outside the Phase 1 list", () => {
    const withSpread = event({
      bookmakers: [
        {
          key: "fanduel",
          title: "FanDuel",
          last_update: "2026-08-06T11:59:00Z",
          markets: [
            {
              key: "spreads",
              last_update: "2026-08-06T11:59:00Z",
              outcomes: [{ name: "Home", price: 1.9 }],
            },
          ],
        },
      ],
    });
    expect(buildSnapshotRows([withSpread], CAPTURED_AT, 1)).toEqual([]);
  });

  it("handles multiple bookmakers and multiple events", () => {
    const twoBooks = event({
      bookmakers: [
        {
          key: "fanduel",
          title: "FanDuel",
          last_update: "2026-08-06T11:59:00Z",
          markets: [
            {
              key: "h2h",
              last_update: "2026-08-06T11:59:00Z",
              outcomes: [
                { name: "Home", price: 2.0 },
                { name: "Away", price: 2.0 },
              ],
            },
          ],
        },
        {
          key: "draftkings",
          title: "DraftKings",
          last_update: "2026-08-06T11:59:00Z",
          markets: [
            {
              key: "h2h",
              last_update: "2026-08-06T11:59:00Z",
              outcomes: [
                { name: "Home", price: 1.95 },
                { name: "Away", price: 1.95 },
              ],
            },
          ],
        },
      ],
    });
    const rows = buildSnapshotRows([twoBooks, event({ id: "evt2" })], CAPTURED_AT, 2);
    expect(rows).toHaveLength(6); // 2 outcomes x 2 books for evt1, + 2 for evt2
    expect(new Set(rows.map((r) => r.eventId))).toEqual(new Set(["evt1", "evt2"]));
    expect(rows.every((r) => r.creditsCharged === 2)).toBe(true);
  });

  it("returns an empty array for an empty events list (no-events response)", () => {
    expect(buildSnapshotRows([], CAPTURED_AT, 0)).toEqual([]);
  });

  it("FIX 1: tags is_in_play false when captured before commence_time", () => {
    const rows = buildSnapshotRows([event()], CAPTURED_AT, 1); // commence_time is 11h after CAPTURED_AT
    expect(rows.every((r) => r.isInPlay === false)).toBe(true);
  });

  it("FIX 1: tags is_in_play true when captured after commence_time", () => {
    const started = event({ commence_time: "2026-08-06T10:00:00Z" }); // before CAPTURED_AT
    const rows = buildSnapshotRows([started], CAPTURED_AT, 1);
    expect(rows.every((r) => r.isInPlay === true)).toBe(true);
  });
});
