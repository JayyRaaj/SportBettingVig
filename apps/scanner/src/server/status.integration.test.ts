import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "../db/client.js";
import { PgCreditStore } from "../db/pgCreditStore.js";
import { PgSchedulerStateStore } from "../db/pgSchedulerStateStore.js";
import { CreditGuard } from "../credit/creditGuard.js";
import { upsertEvents } from "../db/eventsStore.js";
import { buildHttpServer } from "./httpServer.js";
import { loadEnv } from "../config/loadEnv.js";
import type { FastifyInstance } from "fastify";

loadEnv();

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

describeIfDb("GET /status", () => {
  let db: Db;
  let app: FastifyInstance;

  beforeEach(async () => {
    db = createDb(databaseUrl!);
    await db.execute(
      sql`TRUNCATE TABLE credit_ledger, scheduler_state, snapshots, signals, closing_lines, events RESTART IDENTITY CASCADE`,
    );
    const creditGuard = new CreditGuard(
      { dailyCeiling: 60, closingReserve: 6, monthlyQuota: 500 },
      new PgCreditStore(db),
    );
    app = buildHttpServer({
      db,
      creditGuard,
      schedulerStateStore: new PgSchedulerStateStore(db),
      statusToken: "test-token",
    });
  });

  afterAll(async () => {
    await db.execute(
      sql`TRUNCATE TABLE credit_ledger, scheduler_state, snapshots, signals, closing_lines, events RESTART IDENTITY CASCADE`,
    );
  });

  it("rejects a request with no or wrong token", async () => {
    const noToken = await app.inject({ method: "GET", url: "/status" });
    expect(noToken.statusCode).toBe(401);

    const wrongToken = await app.inject({
      method: "GET",
      url: "/status",
      headers: { "x-status-token": "nope" },
    });
    expect(wrongToken.statusCode).toBe(401);
  });

  it("returns event/snapshot/credit rollups for a valid token", async () => {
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

    const res = await app.inject({
      method: "GET",
      url: "/status",
      headers: { "x-status-token": "test-token" },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.events.total).toBe(1);
    expect(body.events.missedClose).toBe(0);
    expect(body.snapshots.total).toBe(0);
    expect(body.creditBurn.todayCredits).toBe(0);
    expect(body.schedulerState).toHaveLength(2);
    expect(new Date(body.generatedAt).toString()).not.toBe("Invalid Date");
  });
});
