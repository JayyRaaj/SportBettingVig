import { describe, expect, it } from "vitest";
import { computeReport, MIN_SAMPLE_FOR_VERDICT, type GradedSignalRow } from "./report.js";

const ZERO_BURN = { todayCredits: 0, monthCreditsSoFar: 0, dailyAverage: 0, projectedMonthEnd: 0 };

function makeRow(overrides: Partial<GradedSignalRow> = {}): GradedSignalRow {
  return {
    sportKey: "baseball_mlb",
    bookmaker: "draftkings",
    evPct: 3,
    clvPct: 1,
    beatClose: true,
    ...overrides,
  };
}

function baseInput(gradedSignals: GradedSignalRow[]) {
  return {
    gradedSignals,
    ungradedSignalCount: 0,
    missedCloseCount: 0,
    creditBurn: ZERO_BURN,
    monthlyQuota: 500,
    dbSizeBytes: null,
    dbPlanLimitBytes: null,
    topSignals: [],
    exclusionBreakdown: [],
  };
}

describe("computeReport verdict", () => {
  it("is INSUFFICIENT_SAMPLE below the 300-signal threshold, even with a great record", () => {
    const rows = Array.from({ length: MIN_SAMPLE_FOR_VERDICT - 1 }, () => makeRow({ beatClose: true, clvPct: 2 }));
    const report = computeReport(baseInput(rows));
    expect(report.verdict).toBe("INSUFFICIENT_SAMPLE");
  });

  it("FAILs at >=300 signals when beat-close rate is below 52%, even with positive mean CLV", () => {
    const winners = Array.from({ length: 150 }, () => makeRow({ beatClose: true, clvPct: 5 }));
    const losers = Array.from({ length: 150 }, () => makeRow({ beatClose: false, clvPct: -0.1 }));
    const report = computeReport(baseInput([...winners, ...losers]));
    expect(report.totalGraded).toBe(300);
    expect(report.beatCloseRatePct).toBe(50);
    expect(report.verdict).toBe("FAIL");
  });

  it("FAILs at >=300 signals when mean CLV is negative, even if beat-close rate clears 52%", () => {
    // 52% beat close by a hair, but the losers lose big and winners win small
    const winners = Array.from({ length: 156 }, () => makeRow({ beatClose: true, clvPct: 0.1 }));
    const losers = Array.from({ length: 144 }, () => makeRow({ beatClose: false, clvPct: -5 }));
    const report = computeReport(baseInput([...winners, ...losers]));
    expect(report.beatCloseRatePct).toBeGreaterThanOrEqual(52);
    expect(report.meanClvPct).toBeLessThan(0);
    expect(report.verdict).toBe("FAIL");
  });

  it("PASSes at >=300 signals when beat-close rate >= 52% and mean CLV is non-negative", () => {
    const winners = Array.from({ length: 200 }, () => makeRow({ beatClose: true, clvPct: 2 }));
    const losers = Array.from({ length: 100 }, () => makeRow({ beatClose: false, clvPct: -0.5 }));
    const report = computeReport(baseInput([...winners, ...losers]));
    expect(report.beatCloseRatePct).toBeCloseTo(200 / 3, 1);
    expect(report.verdict).toBe("PASS");
  });
});

describe("computeReport grouping and buckets", () => {
  it("breaks down beat-close rate by sport and by bookmaker", () => {
    const rows = [
      makeRow({ sportKey: "baseball_mlb", bookmaker: "a", beatClose: true }),
      makeRow({ sportKey: "baseball_mlb", bookmaker: "b", beatClose: false }),
      makeRow({ sportKey: "basketball_wnba", bookmaker: "a", beatClose: true }),
    ];
    const report = computeReport(baseInput(rows));
    expect(report.bySport["baseball_mlb"]!.count).toBe(2);
    expect(report.bySport["basketball_wnba"]!.count).toBe(1);
    expect(report.byBookmaker["a"]!.count).toBe(2);
    expect(report.byBookmaker["b"]!.count).toBe(1);
  });

  it("buckets EV% at flag time against realized CLV%", () => {
    const rows = [
      makeRow({ evPct: 2.5, clvPct: 1 }),
      makeRow({ evPct: 4, clvPct: 2 }),
      makeRow({ evPct: 12, clvPct: 6 }),
    ];
    const report = computeReport(baseInput(rows));
    const b23 = report.evVsClvBuckets.find((b) => b.label === "2-3%")!;
    const b35 = report.evVsClvBuckets.find((b) => b.label === "3-5%")!;
    const b10plus = report.evVsClvBuckets.find((b) => b.label === "10%+")!;
    expect(b23.count).toBe(1);
    expect(b35.count).toBe(1);
    expect(b10plus.count).toBe(1);
  });
});
