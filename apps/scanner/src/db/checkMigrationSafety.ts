import { loadEnv } from "../config/loadEnv.js";
loadEnv();

import { and, gt, lte } from "drizzle-orm";
import { createDb } from "./client.js";
import { events } from "./schema.js";

// prompt.md "Deploy safety": Railway restarts the process on every deploy.
// A migration (or the deploy that carries it) landing inside a
// closing-capture window loses that game's closing line forever. Refuses
// to proceed if a game starts within 20 minutes, unless overridden.
const WARNING_WINDOW_MS = 20 * 60 * 1000;

// A short-lived script, unlike index.ts's long-running process — must exit
// explicitly, since postgres.js otherwise keeps a socket open and Node
// never sees an empty event loop to exit on its own.
async function main(): Promise<number> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.log("[migration-guard] DATABASE_URL not set — nothing to check yet, proceeding");
    return 0;
  }

  const db = createDb(databaseUrl);
  try {
    const now = new Date();
    const soon = new Date(now.getTime() + WARNING_WINDOW_MS);

    let upcoming: (typeof events.$inferSelect)[];
    try {
      upcoming = await db
        .select()
        .from(events)
        .where(and(gt(events.commenceTime, now), lte(events.commenceTime, soon)));
    } catch {
      console.log("[migration-guard] could not query events (likely first migration on an empty DB), proceeding");
      return 0;
    }

    if (upcoming.length === 0) {
      return 0;
    }

    if (process.env.ALLOW_MIGRATION_NEAR_CLOSE === "1") {
      console.warn(
        `[migration-guard] ${upcoming.length} game(s) start within 20 minutes, but ` +
          `ALLOW_MIGRATION_NEAR_CLOSE=1 overrides the block.`,
      );
      return 0;
    }

    const listing = upcoming
      .map((e) => `  - ${e.eventId} (${e.awayTeam} @ ${e.homeTeam}) at ${e.commenceTime.toISOString()}`)
      .join("\n");
    console.error(
      `[migration-guard] REFUSING: ${upcoming.length} game(s) start within the next 20 minutes:\n${listing}\n` +
        `A restart during this window loses that game's closing line permanently. ` +
        `Set ALLOW_MIGRATION_NEAR_CLOSE=1 to override.`,
    );
    return 1;
  } finally {
    await db.$client.end();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[migration-guard] unexpected error:", err);
    process.exit(1);
  });
