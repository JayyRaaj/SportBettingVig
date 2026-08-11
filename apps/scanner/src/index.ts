import { loadEnv } from "./config/loadEnv.js";
loadEnv();

import { createDb } from "./db/client.js";
import { PgCreditStore } from "./db/pgCreditStore.js";
import { PgSchedulerStateStore } from "./db/pgSchedulerStateStore.js";
import { upsertEvents } from "./db/eventsStore.js";
import { buildSnapshotRows, fetchRecentPollPresence, insertSnapshots } from "./db/snapshotsStore.js";
import { insertSignals } from "./db/signalsStore.js";
import { gradeClosingLines } from "./db/closingLinesStore.js";
import { exclusionLog } from "./db/schema.js";
import { CreditGuard } from "./credit/creditGuard.js";
import { OddsApiClient } from "./api/oddsApiClient.js";
import { CreditRefusalError, OddsApiError } from "./api/errors.js";
import { PHASE1_SPORT_KEYS, type Phase1SportKey } from "./config/phase1.js";
import { evaluateTick, markPolled } from "./schedule/scheduler.js";
import { finalizeClosingCaptures } from "./schedule/closingCapture.js";
import { detectSignals } from "./core/signalDetector.js";
import type { DevigMethod } from "./core/devig.js";
import { buildHttpServer } from "./server/httpServer.js";

const TICK_INTERVAL_MS = 60_000;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

async function main(): Promise<void> {
  const databaseUrl = requireEnv("DATABASE_URL");
  const apiKey = requireEnv("ODDS_API_KEY");

  const dailyCeiling = Number(process.env.CREDIT_DAILY_CEILING ?? 60);
  const closingReserve = Number(process.env.CREDIT_CLOSING_RESERVE ?? 6);
  const monthlyQuota = Number(process.env.CREDIT_MONTHLY_QUOTA ?? 500);
  const devigMethod: DevigMethod = process.env.DEVIG_METHOD === "multiplicative" ? "multiplicative" : "power";

  const db = createDb(databaseUrl);
  const creditGuard = new CreditGuard(
    { dailyCeiling, closingReserve, monthlyQuota },
    new PgCreditStore(db),
  );
  const oddsApiClient = new OddsApiClient({ apiKey }, creditGuard);
  const schedulerStateStore = new PgSchedulerStateStore(db);

  async function tick(): Promise<void> {
    const now = new Date();

    // Free endpoint — refresh discovery for both sports every tick.
    const upcomingCommenceTimes = new Map<Phase1SportKey, Date[]>();
    for (const sportKey of PHASE1_SPORT_KEYS) {
      try {
        const apiEvents = await oddsApiClient.getEvents(sportKey);
        await upsertEvents(db, apiEvents);
        upcomingCommenceTimes.set(sportKey, apiEvents.map((e) => new Date(e.commence_time)));
      } catch (err) {
        console.error(`[tick] event discovery failed for ${sportKey}:`, err);
      }
    }

    const due = await evaluateTick(now, upcomingCommenceTimes, schedulerStateStore);
    for (const sport of due) {
      try {
        const result = await oddsApiClient.getOdds(sport.sportKey, sport.reason);
        await upsertEvents(db, result.events);
        await insertSnapshots(db, buildSnapshotRows(result.events, now, result.creditsCharged));

        const continuityEligibleByEvent = new Map<string, ReadonlySet<string>>();
        for (const event of result.events) {
          const eligible = await fetchRecentPollPresence(db, event.id, now);
          if (eligible != null) continuityEligibleByEvent.set(event.id, eligible);
        }

        const { rows: newSignals, exclusions } = detectSignals(
          result.events,
          now,
          devigMethod,
          undefined,
          continuityEligibleByEvent,
        );
        await insertSignals(db, newSignals);
        await markPolled(schedulerStateStore, sport.sportKey, sport.tier, now);
        if (exclusions.length > 0) {
          const countsByReason = new Map<string, number>();
          for (const exclusion of exclusions) {
            console.warn(
              `[eligibility] ${exclusion.eventId} ${exclusion.bookmaker}/${exclusion.outcome} excluded: ` +
                `${exclusion.reason}=${exclusion.value}`,
            );
            countsByReason.set(exclusion.reason, (countsByReason.get(exclusion.reason) ?? 0) + 1);
          }
          await db.insert(exclusionLog).values(
            [...countsByReason.entries()].map(([reason, count]) => ({
              runAt: now,
              source: "live" as const,
              reason,
              count,
            })),
          );
        }
        if (newSignals.length > 0) {
          console.log(`[tick] ${newSignals.length} signal(s) flagged for ${sport.sportKey}`);
        }
        console.log(
          `[tick] polled ${sport.sportKey} tier=${sport.tier} reason=${sport.reason} ` +
            `events=${result.events.length} credits=${result.creditsCharged}`,
        );
      } catch (err) {
        if (err instanceof CreditRefusalError) {
          console.warn(`[tick] ${sport.sportKey} poll refused: ${err.message}`);
        } else if (err instanceof OddsApiError) {
          console.error(`[tick] ${sport.sportKey} /odds request failed: ${err.message}`);
        } else {
          console.error(`[tick] unexpected error polling ${sport.sportKey}:`, err);
        }
      }
    }

    const finalized = await finalizeClosingCaptures(db, now);
    const missed = finalized.filter((r) => r.outcome === "missed");
    if (missed.length > 0) {
      console.warn(`[tick] ${missed.length} MISSED_CLOSE event(s) this tick: ${missed.map((m) => m.eventId).join(", ")}`);
    }

    await gradeClosingLines(db, devigMethod);
  }

  console.log("[boot] checking for missed closes from any downtime...");
  const bootResult = await finalizeClosingCaptures(db, new Date());
  const bootMissed = bootResult.filter((r) => r.outcome === "missed");
  if (bootMissed.length > 0) {
    console.warn(
      `[boot] ${bootMissed.length} game(s) started while this process was down with no closing line captured: ` +
        bootMissed.map((m) => m.eventId).join(", "),
    );
  }

  console.log(`[boot] starting scheduler tick loop (every ${TICK_INTERVAL_MS / 1000}s)`);
  await tick();
  const interval = setInterval(() => {
    tick().catch((err) => console.error("[tick] unhandled error:", err));
  }, TICK_INTERVAL_MS);

  // Opt-in: only starts if STATUS_TOKEN is set, so existing setups are unaffected.
  // Uses its own connection through the read-only Postgres role — never the
  // read-write `db` above — so the HTTP side of this process structurally
  // cannot write, matching prompt.md's constraint.
  const statusToken = process.env.STATUS_TOKEN;
  let httpServer: Awaited<ReturnType<typeof buildHttpServer>> | undefined;
  if (statusToken) {
    const readOnlyDatabaseUrl = requireEnv("DATABASE_URL_READONLY");
    const readOnlyDb = createDb(readOnlyDatabaseUrl);
    const readOnlyCreditGuard = new CreditGuard(
      { dailyCeiling, closingReserve, monthlyQuota },
      new PgCreditStore(readOnlyDb),
    );
    httpServer = buildHttpServer({
      db: readOnlyDb,
      creditGuard: readOnlyCreditGuard,
      schedulerStateStore: new PgSchedulerStateStore(readOnlyDb),
      statusToken,
    });
    const port = Number(process.env.PORT ?? 8080);
    await httpServer.listen({ host: "0.0.0.0", port });
    console.log(`[boot] status endpoint listening on :${port}`);
  }

  process.on("SIGTERM", () => {
    console.log("[shutdown] SIGTERM received, stopping tick loop");
    clearInterval(interval);
    void httpServer?.close();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("[fatal]", err);
  process.exit(1);
});
