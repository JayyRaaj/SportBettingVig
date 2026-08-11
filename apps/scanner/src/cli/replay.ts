import { loadEnv } from "../config/loadEnv.js";
loadEnv();

import { asc, eq, sql } from "drizzle-orm";
import { createDb } from "../db/client.js";
import { events, exclusionLog, snapshots } from "../db/schema.js";
import { fetchRecentPollPresence } from "../db/snapshotsStore.js";
import { insertSignals } from "../db/signalsStore.js";
import { gradeClosingLines } from "../db/closingLinesStore.js";
import { detectSignals } from "../core/signalDetector.js";
import type { DevigMethod } from "../core/devig.js";
import type { OddsApiOddsEvent, OddsApiBookmaker } from "../api/types.js";

type SnapshotRowSelect = typeof snapshots.$inferSelect;
type EventRowSelect = typeof events.$inferSelect;

/**
 * Reconstructs an OddsApiOddsEvent-shaped object from one poll's worth of
 * snapshot rows (one (event, captured_at) group), so the exact same
 * `detectSignals` pipeline used live can run against history. This is the
 * whole point of `replay` being permanent infra: one math path, two data
 * sources.
 */
function snapshotRowsToOddsEvent(event: EventRowSelect, rows: SnapshotRowSelect[]): OddsApiOddsEvent {
  const byBookmaker = new Map<string, SnapshotRowSelect[]>();
  for (const row of rows) {
    const existing = byBookmaker.get(row.bookmaker);
    if (existing) existing.push(row);
    else byBookmaker.set(row.bookmaker, [row]);
  }

  const bookmakers: OddsApiBookmaker[] = [];
  for (const [bookmakerKey, bookRows] of byBookmaker) {
    const byMarket = new Map<string, SnapshotRowSelect[]>();
    for (const row of bookRows) {
      const existing = byMarket.get(row.market);
      if (existing) existing.push(row);
      else byMarket.set(row.market, [row]);
    }
    const markets = [...byMarket.entries()].map(([marketKey, marketRows]) => ({
      key: marketKey,
      last_update: marketRows[0]!.capturedAt.toISOString(),
      outcomes: marketRows.map((r) => ({ name: r.outcome, price: r.priceDecimal })),
    }));
    bookmakers.push({ key: bookmakerKey, title: bookmakerKey, last_update: bookRows[0]!.capturedAt.toISOString(), markets });
  }

  return {
    id: event.eventId,
    sport_key: event.sportKey,
    sport_title: event.sportKey,
    commence_time: event.commenceTime.toISOString(),
    home_team: event.homeTeam,
    away_team: event.awayTeam,
    bookmakers,
  };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

/**
 * Re-runs consensus + EV + CLV over the full `snapshots` history and
 * repopulates `signals` + `closing_lines`. Never reads or writes
 * `snapshots` beyond a SELECT — that table is append-only, capture-layer
 * ground truth. Permanent infra: every future change to the math in
 * core/{consensus,bookEligibility,signalDetector,closingLine}.ts should be
 * validated by running this against real history before trusting it live.
 */
async function main(): Promise<void> {
  const databaseUrl = requireEnv("DATABASE_URL");
  const devigMethod: DevigMethod = process.env.DEVIG_METHOD === "multiplicative" ? "multiplicative" : "power";
  const db = createDb(databaseUrl);

  try {
    console.log("[replay] truncating signals and closing_lines (snapshots are never touched)...");
    await db.execute(sql`TRUNCATE TABLE signals, closing_lines RESTART IDENTITY`);

    const allEvents = await db.select().from(events);
    console.log(`[replay] replaying ${allEvents.length} event(s)...`);

    let totalSignals = 0;
    const exclusionCounts = new Map<string, number>();

    for (const event of allEvents) {
      const rows = await db
        .select()
        .from(snapshots)
        .where(eq(snapshots.eventId, event.eventId))
        .orderBy(asc(snapshots.capturedAt));
      if (rows.length === 0) continue;

      const byCapturedAt = new Map<number, SnapshotRowSelect[]>();
      for (const row of rows) {
        const key = row.capturedAt.getTime();
        const existing = byCapturedAt.get(key);
        if (existing) existing.push(row);
        else byCapturedAt.set(key, [row]);
      }

      for (const [, pollRows] of byCapturedAt) {
        const capturedAt = pollRows[0]!.capturedAt;
        const oddsEvent = snapshotRowsToOddsEvent(event, pollRows);

        const continuityEligible = await fetchRecentPollPresence(db, event.eventId, capturedAt);
        const continuityMap =
          continuityEligible != null ? new Map([[event.eventId, continuityEligible]]) : null;

        const { rows: signalRows, exclusions } = detectSignals(
          [oddsEvent],
          capturedAt,
          devigMethod,
          undefined,
          continuityMap,
        );

        if (signalRows.length > 0) {
          await insertSignals(db, signalRows);
          totalSignals += signalRows.length;
        }
        for (const exclusion of exclusions) {
          exclusionCounts.set(exclusion.reason, (exclusionCounts.get(exclusion.reason) ?? 0) + 1);
        }
      }
    }

    console.log(`[replay] regenerated ${totalSignals} signal(s) from snapshot history.`);
    console.log("[replay] exclusions by reason:");
    if (exclusionCounts.size === 0) {
      console.log("  (none)");
    }
    for (const [reason, count] of exclusionCounts) {
      console.log(`  ${reason}: ${count}`);
    }

    const runAt = new Date();
    if (exclusionCounts.size > 0) {
      await db.insert(exclusionLog).values(
        [...exclusionCounts.entries()].map(([reason, count]) => ({
          runAt,
          source: "replay" as const,
          reason,
          count,
        })),
      );
    }

    console.log("[replay] regrading closing lines...");
    await gradeClosingLines(db, devigMethod);

    console.log("[replay] done.");
  } finally {
    await db.$client.end();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[replay] fatal:", err);
    process.exit(1);
  });
