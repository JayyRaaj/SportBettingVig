import { describe, expect, it } from "vitest";
import { computeClosingLines, type ClosingSnapshotRow } from "./closingLine.js";

function fiveBooksAtEventStart(): ClosingSnapshotRow[] {
  const books = [
    ["a", 1.9, 2.0],
    ["b", 1.92, 1.98],
    ["c", 1.91, 1.99],
    ["d", 1.93, 1.97],
    ["e", 1.9, 2.0],
  ] as const;
  const rows: ClosingSnapshotRow[] = [];
  for (const [bookmaker, yankees, redSox] of books) {
    rows.push({ bookmaker, outcome: "Yankees", priceDecimal: yankees });
    rows.push({ bookmaker, outcome: "Red Sox", priceDecimal: redSox });
  }
  return rows;
}

describe("computeClosingLines", () => {
  it("produces a closing line row per outcome with d_close = 1 / p_close", () => {
    const { rows, skipped } = computeClosingLines(fiveBooksAtEventStart());
    expect(skipped).toHaveLength(0);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.closingDecimal).toBeCloseTo(1 / row.closingFairProb, 9);
      expect(row.nBooks).toBe(5);
    }
  });

  it("skips an outcome with fewer than 5 eligible books and reports why", () => {
    const rows = fiveBooksAtEventStart().slice(0, 6); // 3 books' worth of both-outcome rows
    const { rows: closingRows, skipped } = computeClosingLines(rows);
    expect(closingRows).toHaveLength(0);
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped[0]!.reason).toMatch(/need 5/);
  });

  it("does not exclude any book — this is a whole-market consensus", () => {
    const rows = fiveBooksAtEventStart();
    const { rows: closingRows } = computeClosingLines(rows);
    // sanity: fair prob for Yankees should sit near the middle of the pack,
    // not be skewed by dropping any single book
    const yankees = closingRows.find((r) => r.outcome === "Yankees")!;
    expect(yankees.closingFairProb).toBeGreaterThan(0.45);
    expect(yankees.closingFairProb).toBeLessThan(0.55);
  });
});
