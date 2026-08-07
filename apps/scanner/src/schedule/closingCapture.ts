import { and, desc, eq, isNull, lte } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { events, snapshots } from "../db/schema.js";
import type { Logger } from "../credit/types.js";

export interface ClosingCaptureResult {
  eventId: string;
  outcome: "captured" | "missed";
  closingCapturedAt: Date | null;
}

/**
 * For every event whose commence_time has passed and hasn't been finalized
 * yet, marks closing_captured_at from the last snapshot taken before start —
 * or, if none exists, sets missed_close and logs a MISSED_CLOSE line
 * (prompt.md "Deploy safety": "log a MISSED_CLOSE record rather than
 * silently skipping"). Idempotent: already-finalized events are skipped, so
 * this is safe to call both at boot (to catch games that started while the
 * process was down) and on every scheduler tick.
 *
 * "Closing line" = the snapshot nearest the event's original commence_time
 * (per user decision — a rain delay does not push the closing-line window
 * out to the actual, later first pitch).
 */
export async function finalizeClosingCaptures(
  db: Db,
  now: Date,
  logger: Logger = console,
): Promise<ClosingCaptureResult[]> {
  const pending = await db
    .select()
    .from(events)
    .where(
      and(lte(events.commenceTime, now), isNull(events.closingCapturedAt), eq(events.missedClose, false)),
    );

  const results: ClosingCaptureResult[] = [];

  for (const event of pending) {
    const lastSnapshot = await db
      .select({ capturedAt: snapshots.capturedAt })
      .from(snapshots)
      .where(and(eq(snapshots.eventId, event.eventId), lte(snapshots.capturedAt, event.commenceTime)))
      .orderBy(desc(snapshots.capturedAt))
      .limit(1);

    const found = lastSnapshot[0];
    if (!found) {
      await db.update(events).set({ missedClose: true }).where(eq(events.eventId, event.eventId));
      logger.warn(
        `[MISSED_CLOSE] ${event.eventId} (${event.awayTeam} @ ${event.homeTeam}) started at ` +
          `${event.commenceTime.toISOString()} with no snapshot captured before start.`,
      );
      results.push({ eventId: event.eventId, outcome: "missed", closingCapturedAt: null });
      continue;
    }

    await db
      .update(events)
      .set({ closingCapturedAt: found.capturedAt })
      .where(eq(events.eventId, event.eventId));
    results.push({ eventId: event.eventId, outcome: "captured", closingCapturedAt: found.capturedAt });
  }

  return results;
}
