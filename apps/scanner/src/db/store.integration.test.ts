import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb, type Db } from "./client.js";
import { PgCreditStore } from "./pgCreditStore.js";
import { PgSchedulerStateStore } from "./pgSchedulerStateStore.js";
import { upsertEvents } from "./eventsStore.js";
import { buildSnapshotRows, insertSnapshots } from "./snapshotsStore.js";
import { events, snapshots } from "./schema.js";
import { finalizeClosingCaptures } from "../schedule/closingCapture.js";
import { loadEnv } from "../config/loadEnv.js";
import type { OddsApiOddsEvent } from "../api/types.js";

loadEnv();

// Requires a local Postgres reachable at DATABASE_URL (see README / docker
// run instructions) — these exercise the real schema, not a fake.
const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

describeIfDb("PgCreditStore + PgSchedulerStateStore (integration)", () => {
  let db: Db;

  beforeEach(async () => {
    db = createDb(databaseUrl!);
    await db.execute(
      sql`TRUNCATE TABLE credit_ledger, scheduler_state, snapshots, signals, closing_lines, events RESTART IDENTITY CASCADE`,
    );
  });

  afterAll(async () => {
    await db.execute(
      sql`TRUNCATE TABLE credit_ledger, scheduler_state, snapshots, signals, closing_lines, events RESTART IDENTITY CASCADE`,
    );
  });

  describe("PgCreditStore", () => {
    it("round-trips a recorded entry and finds it within its day", async () => {
      const store = new PgCreditStore(db);
      await store.record({
        calledAt: new Date("2026-08-06T10:00:00.000Z"),
        endpoint: "/odds",
        sportKey: "baseball_mlb",
        creditsCharged: 2,
        requestsRemainingHeader: 498,
        dailyRunningTotal: 2,
      });

      const dayEntries = await store.entriesForDay("2026-08-06");
      expect(dayEntries).toHaveLength(1);
      expect(dayEntries[0]).toMatchObject({
        endpoint: "/odds",
        sportKey: "baseball_mlb",
        creditsCharged: 2,
        requestsRemainingHeader: 498,
        dailyRunningTotal: 2,
      });
      expect(dayEntries[0]?.calledAt.toISOString()).toBe("2026-08-06T10:00:00.000Z");
    });

    it("excludes entries outside the requested day", async () => {
      const store = new PgCreditStore(db);
      await store.record({
        calledAt: new Date("2026-08-05T23:59:00.000Z"),
        endpoint: "/odds",
        sportKey: "baseball_mlb",
        creditsCharged: 5,
        requestsRemainingHeader: null,
        dailyRunningTotal: 5,
      });

      expect(await store.entriesForDay("2026-08-06")).toEqual([]);
    });

    it("scopes entriesForMonth to the calendar month", async () => {
      const store = new PgCreditStore(db);
      await store.record({
        calledAt: new Date("2026-08-01T00:00:00.000Z"),
        endpoint: "/odds",
        sportKey: "baseball_mlb",
        creditsCharged: 1,
        requestsRemainingHeader: null,
        dailyRunningTotal: 1,
      });
      await store.record({
        calledAt: new Date("2026-08-31T23:59:00.000Z"),
        endpoint: "/odds",
        sportKey: "baseball_mlb",
        creditsCharged: 1,
        requestsRemainingHeader: null,
        dailyRunningTotal: 1,
      });
      await store.record({
        calledAt: new Date("2026-09-01T00:00:00.000Z"),
        endpoint: "/odds",
        sportKey: "baseball_mlb",
        creditsCharged: 1,
        requestsRemainingHeader: null,
        dailyRunningTotal: 1,
      });

      expect(await store.entriesForMonth("2026-08")).toHaveLength(2);
    });
  });

  describe("PgSchedulerStateStore", () => {
    it("returns null for a sport with no recorded state", async () => {
      const store = new PgSchedulerStateStore(db);
      expect(await store.get("baseball_mlb")).toBeNull();
    });

    it("round-trips scheduler state", async () => {
      const store = new PgSchedulerStateStore(db);
      const at = new Date("2026-08-06T10:00:00.000Z");
      await store.set({ sportKey: "baseball_mlb", lastPolledAt: at, lastTier: "near" });

      const state = await store.get("baseball_mlb");
      expect(state?.sportKey).toBe("baseball_mlb");
      expect(state?.lastTier).toBe("near");
      expect(state?.lastPolledAt.toISOString()).toBe(at.toISOString());
    });

    it("upserts on repeated writes for the same sport (survives a restart)", async () => {
      const store = new PgSchedulerStateStore(db);
      await store.set({
        sportKey: "baseball_mlb",
        lastPolledAt: new Date("2026-08-06T10:00:00.000Z"),
        lastTier: "mid",
      });
      await store.set({
        sportKey: "baseball_mlb",
        lastPolledAt: new Date("2026-08-06T10:30:00.000Z"),
        lastTier: "near",
      });

      const state = await store.get("baseball_mlb");
      expect(state?.lastTier).toBe("near");
      expect(state?.lastPolledAt.toISOString()).toBe("2026-08-06T10:30:00.000Z");
    });
  });

  describe("events + snapshots storage", () => {
    it("upserts an event and updates it in place on rediscovery", async () => {
      await upsertEvents(db, [
        {
          id: "evt1",
          sport_key: "baseball_mlb",
          sport_title: "MLB",
          commence_time: "2026-08-06T23:00:00Z",
          home_team: "Red Sox",
          away_team: "White Sox",
        },
      ]);

      // Rain delay pushes the game back an hour; rediscovery should update
      // commence_time in place, not create a second row.
      await upsertEvents(db, [
        {
          id: "evt1",
          sport_key: "baseball_mlb",
          sport_title: "MLB",
          commence_time: "2026-08-07T00:00:00Z",
          home_team: "Red Sox",
          away_team: "White Sox",
        },
      ]);

      const rows = await db.select().from(events);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.commenceTime.toISOString()).toBe("2026-08-07T00:00:00.000Z");
    });

    it("inserts append-only snapshot rows built from an /odds response", async () => {
      await upsertEvents(db, [
        {
          id: "evt1",
          sport_key: "baseball_mlb",
          sport_title: "MLB",
          commence_time: "2026-08-06T23:00:00Z",
          home_team: "Red Sox",
          away_team: "White Sox",
        },
      ]);

      const oddsEvent: OddsApiOddsEvent = {
        id: "evt1",
        sport_key: "baseball_mlb",
        sport_title: "MLB",
        commence_time: "2026-08-06T23:00:00Z",
        home_team: "Red Sox",
        away_team: "White Sox",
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
                  { name: "Red Sox", price: 2.1 },
                  { name: "White Sox", price: 1.85 },
                ],
              },
            ],
          },
        ],
      };

      const capturedAt = new Date("2026-08-06T18:00:00.000Z");
      const rows = buildSnapshotRows([oddsEvent], capturedAt, 1);
      await insertSnapshots(db, rows);
      // A second poll later — snapshots must accumulate, not replace.
      await insertSnapshots(
        db,
        buildSnapshotRows([oddsEvent], new Date("2026-08-06T18:03:00.000Z"), 1),
      );

      const stored = await db.select().from(snapshots);
      expect(stored).toHaveLength(4); // 2 outcomes x 2 polls
      expect(new Set(stored.map((s) => s.capturedAt.toISOString()))).toEqual(
        new Set(["2026-08-06T18:00:00.000Z", "2026-08-06T18:03:00.000Z"]),
      );
    });
  });

  describe("finalizeClosingCaptures", () => {
    async function seedEvent(id: string, commenceTime: string) {
      await upsertEvents(db, [
        {
          id,
          sport_key: "baseball_mlb",
          sport_title: "MLB",
          commence_time: commenceTime,
          home_team: "Red Sox",
          away_team: "White Sox",
        },
      ]);
    }

    it("marks closing_captured_at from the last pre-start snapshot", async () => {
      await seedEvent("evt-close", "2026-08-06T23:00:00Z");
      await insertSnapshots(
        db,
        buildSnapshotRows(
          [
            {
              id: "evt-close",
              sport_key: "baseball_mlb",
              sport_title: "MLB",
              commence_time: "2026-08-06T23:00:00Z",
              home_team: "Red Sox",
              away_team: "White Sox",
              bookmakers: [
                {
                  key: "fanduel",
                  title: "FanDuel",
                  last_update: "2026-08-06T22:58:00Z",
                  markets: [
                    {
                      key: "h2h",
                      last_update: "2026-08-06T22:58:00Z",
                      outcomes: [
                        { name: "Red Sox", price: 2.1 },
                        { name: "White Sox", price: 1.85 },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
          new Date("2026-08-06T22:58:00.000Z"),
          1,
        ),
      );

      const results = await finalizeClosingCaptures(
        db,
        new Date("2026-08-06T23:05:00.000Z"),
        { warn: vi.fn(), info: vi.fn() },
      );

      expect(results).toEqual([
        {
          eventId: "evt-close",
          outcome: "captured",
          closingCapturedAt: new Date("2026-08-06T22:58:00.000Z"),
        },
      ]);

      const [row] = await db.select().from(events).where(eq(events.eventId, "evt-close"));
      expect(row?.closingCapturedAt?.toISOString()).toBe("2026-08-06T22:58:00.000Z");
      expect(row?.missedClose).toBe(false);
    });

    it("marks missed_close and logs MISSED_CLOSE when no snapshot exists before start", async () => {
      await seedEvent("evt-missed", "2026-08-06T23:00:00Z");
      const logger = { warn: vi.fn(), info: vi.fn() };

      const results = await finalizeClosingCaptures(db, new Date("2026-08-06T23:05:00.000Z"), logger);

      expect(results).toEqual([
        { eventId: "evt-missed", outcome: "missed", closingCapturedAt: null },
      ]);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("MISSED_CLOSE"));

      const [row] = await db.select().from(events).where(eq(events.eventId, "evt-missed"));
      expect(row?.missedClose).toBe(true);
      expect(row?.closingCapturedAt).toBeNull();
    });

    it("ignores events that haven't started yet", async () => {
      await seedEvent("evt-future", "2026-08-07T23:00:00Z");

      const results = await finalizeClosingCaptures(db, new Date("2026-08-06T23:05:00.000Z"));
      expect(results).toEqual([]);
    });

    it("is idempotent — already-finalized events are skipped on a second call", async () => {
      await seedEvent("evt-once", "2026-08-06T23:00:00Z");
      const logger = { warn: vi.fn(), info: vi.fn() };

      await finalizeClosingCaptures(db, new Date("2026-08-06T23:05:00.000Z"), logger);
      logger.warn.mockClear();
      const second = await finalizeClosingCaptures(db, new Date("2026-08-06T23:10:00.000Z"), logger);

      expect(second).toEqual([]);
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });
});
