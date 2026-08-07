import { describe, expect, it } from "vitest";
import { evaluateTick, markPolled } from "./scheduler.js";
import { MemorySchedulerStateStore } from "./schedulerState.js";
import type { Phase1SportKey } from "../config/phase1.js";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const NOW = new Date("2026-08-06T12:00:00.000Z");

function commenceTimes(...offsetsMs: number[]): Date[] {
  return offsetsMs.map((ms) => new Date(NOW.getTime() + ms));
}

describe("evaluateTick", () => {
  it("skips a sport with nothing upcoming", async () => {
    const store = new MemorySchedulerStateStore();
    const due = await evaluateTick(NOW, new Map([["baseball_mlb", []]]), store);
    expect(due).toEqual([]);
  });

  it("skips a sport whose nearest game is more than 12h out", async () => {
    const store = new MemorySchedulerStateStore();
    const due = await evaluateTick(
      NOW,
      new Map([["baseball_mlb", commenceTimes(13 * HOUR)]]),
      store,
    );
    expect(due).toEqual([]);
  });

  it("is due on first poll (no prior state) once inside a pollable tier", async () => {
    const store = new MemorySchedulerStateStore();
    const due = await evaluateTick(
      NOW,
      new Map([["baseball_mlb", commenceTimes(5 * HOUR)]]),
      store,
    );
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ sportKey: "baseball_mlb", tier: "mid", reason: "poll" });
  });

  it("is not due again before the tier interval has elapsed", async () => {
    const store = new MemorySchedulerStateStore();
    await markPolled(store, "baseball_mlb", "mid", new Date(NOW.getTime() - 10 * MIN));

    const due = await evaluateTick(
      NOW,
      new Map([["baseball_mlb", commenceTimes(5 * HOUR)]]), // mid tier = 30min interval
      store,
    );
    expect(due).toEqual([]);
  });

  it("is due again once the tier interval has elapsed", async () => {
    const store = new MemorySchedulerStateStore();
    await markPolled(store, "baseball_mlb", "mid", new Date(NOW.getTime() - 30 * MIN));

    const due = await evaluateTick(
      NOW,
      new Map([["baseball_mlb", commenceTimes(5 * HOUR)]]),
      store,
    );
    expect(due).toHaveLength(1);
  });

  it("uses the earliest upcoming game per sport, ignoring later ones", async () => {
    const store = new MemorySchedulerStateStore();
    const due = await evaluateTick(
      NOW,
      new Map([["baseball_mlb", commenceTimes(8 * HOUR, 30 * MIN, 3 * HOUR)]]),
      store,
    );
    expect(due).toHaveLength(1);
    expect(due[0]?.tier).toBe("near"); // driven by the 30min-out game, not 8h or 3h
  });

  it("tags the poll as closing_capture inside the final tier's own interval before start", async () => {
    const store = new MemorySchedulerStateStore();
    const due = await evaluateTick(
      NOW,
      new Map([["baseball_mlb", commenceTimes(2 * MIN)]]),
      store,
    );
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ tier: "final", reason: "closing_capture" });
  });

  it("tags an ordinary final-tier poll as poll, not closing_capture, when still >3min out", async () => {
    const store = new MemorySchedulerStateStore();
    const due = await evaluateTick(
      NOW,
      new Map([["baseball_mlb", commenceTimes(10 * MIN)]]),
      store,
    );
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ tier: "final", reason: "poll" });
  });

  it("evaluates each Phase 1 sport independently", async () => {
    const store = new MemorySchedulerStateStore();
    const upcoming = new Map<Phase1SportKey, Date[]>([
      ["baseball_mlb", commenceTimes(5 * HOUR)],
      ["basketball_wnba", commenceTimes(13 * HOUR)],
    ]);

    const due = await evaluateTick(NOW, upcoming, store);
    expect(due).toHaveLength(1);
    expect(due[0]?.sportKey).toBe("baseball_mlb");
  });

  it("does not poll a sport once its nearest game has started", async () => {
    const store = new MemorySchedulerStateStore();
    const due = await evaluateTick(
      NOW,
      new Map([["baseball_mlb", commenceTimes(-5 * MIN)]]),
      store,
    );
    expect(due).toEqual([]);
  });
});

describe("markPolled", () => {
  it("records last-polled time and tier for a sport", async () => {
    const store = new MemorySchedulerStateStore();
    await markPolled(store, "baseball_mlb", "near", NOW);
    expect(await store.get("baseball_mlb")).toEqual({
      sportKey: "baseball_mlb",
      lastPolledAt: NOW,
      lastTier: "near",
    });
  });
});
