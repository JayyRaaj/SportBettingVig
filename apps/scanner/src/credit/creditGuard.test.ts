import { describe, expect, it, vi } from "vitest";
import { CreditGuard } from "./creditGuard.js";
import { MemoryCreditStore } from "./memoryStore.js";
import type { CreditGuardConfig, Logger } from "./types.js";

const BASE_CONFIG: CreditGuardConfig = {
  dailyCeiling: 60,
  closingReserve: 6,
  monthlyQuota: 500,
};

function silentLogger(): Logger & { warn: ReturnType<typeof vi.fn> } {
  return { warn: vi.fn(), info: vi.fn() };
}

function makeGuard(
  config: CreditGuardConfig = BASE_CONFIG,
  now: () => Date = () => new Date("2026-08-06T12:00:00.000Z"),
) {
  const store = new MemoryCreditStore();
  const logger = silentLogger();
  const guard = new CreditGuard(config, store, now, logger);
  return { guard, store, logger };
}

describe("checkBudget", () => {
  it("allows a call comfortably inside the daily ceiling", async () => {
    const { guard } = makeGuard();
    await expect(guard.checkBudget(2, "poll")).resolves.toEqual({ allowed: true });
  });

  it("refuses a poll call that would breach the daily ceiling", async () => {
    const { guard, logger } = makeGuard();
    const result = await guard.checkBudget(100, "poll");
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/refused poll call/);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("refuses an ordinary poll call that would eat into the closing reserve", async () => {
    // dailyCeiling=60, closingReserve=6 -> poll budget is 54
    const { guard, store } = makeGuard();
    await store.record({
      calledAt: new Date("2026-08-06T10:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 52,
      requestsRemainingHeader: null,
      dailyRunningTotal: 52,
    });

    const result = await guard.checkBudget(4, "poll");
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("closing reserve");
  });

  it("allows a closing_capture call to dip into the reserve that polling can't touch", async () => {
    const { guard, store } = makeGuard();
    await store.record({
      calledAt: new Date("2026-08-06T10:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 54, // exactly the poll-only budget
      requestsRemainingHeader: null,
      dailyRunningTotal: 54,
    });

    // A poll call would now be refused...
    expect((await guard.checkBudget(1, "poll")).allowed).toBe(false);
    // ...but a closing capture can still use the last 6 reserved credits.
    expect((await guard.checkBudget(6, "closing_capture")).allowed).toBe(true);
  });

  it("refuses a closing_capture call that would exceed the full daily ceiling", async () => {
    const { guard, store } = makeGuard();
    await store.record({
      calledAt: new Date("2026-08-06T10:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 60,
      requestsRemainingHeader: null,
      dailyRunningTotal: 60,
    });

    expect((await guard.checkBudget(1, "closing_capture")).allowed).toBe(false);
  });

  it("does not count credits charged on a previous day toward today's total", async () => {
    const { guard, store } = makeGuard();
    await store.record({
      calledAt: new Date("2026-08-05T23:59:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 60,
      requestsRemainingHeader: null,
      dailyRunningTotal: 60,
    });

    expect((await guard.checkBudget(2, "poll")).allowed).toBe(true);
  });
});

describe("recordCall", () => {
  it("persists the entry with a computed dailyRunningTotal", async () => {
    const { guard, store } = makeGuard();
    await guard.recordCall({
      calledAt: new Date("2026-08-06T10:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 2,
      requestsRemainingHeader: 498,
    });
    await guard.recordCall({
      calledAt: new Date("2026-08-06T11:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "basketball_wnba",
      creditsCharged: 2,
      requestsRemainingHeader: 496,
    });

    const entries = await store.entriesForDay("2026-08-06");
    expect(entries.map((e) => e.dailyRunningTotal)).toEqual([2, 4]);
  });

  it("does not warn when the header matches the internal expectation", async () => {
    const { guard, logger } = makeGuard();
    await guard.recordCall({
      calledAt: new Date("2026-08-06T10:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 2,
      requestsRemainingHeader: 498, // 500 quota - 2 charged = 498
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("warns and trusts the header when divergence exceeds 5 credits", async () => {
    const { guard, logger } = makeGuard();
    await guard.recordCall({
      calledAt: new Date("2026-08-06T10:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 2,
      requestsRemainingHeader: 480, // expected 498, off by 18
    });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0]?.[0]).toMatch(/divergence/);
  });

  it("does not warn when a call charges zero credits (no-events response)", async () => {
    const { guard, logger } = makeGuard();
    await guard.recordCall({
      calledAt: new Date("2026-08-06T10:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "basketball_wnba",
      creditsCharged: 0,
      requestsRemainingHeader: 500,
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("ignores reconciliation when no header is present (e.g. free /events call)", async () => {
    const { guard, logger } = makeGuard();
    await guard.recordCall({
      calledAt: new Date("2026-08-06T10:00:00.000Z"),
      endpoint: "/events",
      sportKey: "baseball_mlb",
      creditsCharged: 0,
      requestsRemainingHeader: null,
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe("getBurnRate", () => {
  it("reports today's total, month-to-date average, and a projected month-end", async () => {
    const now = () => new Date("2026-08-10T12:00:00.000Z"); // day 10 of a 31-day month
    const { guard, store } = makeGuard(BASE_CONFIG, now);

    // 9 credits/day for the first 9 days, then 9 more today = 90 over 10 days
    for (let day = 1; day <= 9; day++) {
      await store.record({
        calledAt: new Date(`2026-08-${String(day).padStart(2, "0")}T08:00:00.000Z`),
        endpoint: "/odds",
        sportKey: "baseball_mlb",
        creditsCharged: 9,
        requestsRemainingHeader: null,
        dailyRunningTotal: 9,
      });
    }
    await store.record({
      calledAt: new Date("2026-08-10T08:00:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 9,
      requestsRemainingHeader: null,
      dailyRunningTotal: 9,
    });

    const burn = await guard.getBurnRate();
    expect(burn.todayCredits).toBe(9);
    expect(burn.monthCreditsSoFar).toBe(90);
    expect(burn.dailyAverage).toBe(9); // 90 / 10 elapsed days
    expect(burn.projectedMonthEnd).toBe(9 * 31);
  });

  it("does not divide by zero on the first day of the month", async () => {
    const now = () => new Date("2026-08-01T00:30:00.000Z");
    const { guard, store } = makeGuard(BASE_CONFIG, now);
    await store.record({
      calledAt: new Date("2026-08-01T00:15:00.000Z"),
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 4,
      requestsRemainingHeader: null,
      dailyRunningTotal: 4,
    });

    const burn = await guard.getBurnRate();
    expect(burn.dailyAverage).toBe(4);
    expect(Number.isFinite(burn.projectedMonthEnd)).toBe(true);
  });
});
