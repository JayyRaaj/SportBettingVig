import { and, eq, isNotNull, notInArray } from "drizzle-orm";
import type { Db } from "./client.js";
import { closingLines, events, snapshots } from "./schema.js";
import { fetchRecentPollPresence } from "./snapshotsStore.js";
import { computeClosingLines } from "../core/closingLine.js";
import type { DevigMethod } from "../core/devig.js";
import type { Logger } from "../credit/types.js";

/**
 * For every event whose closing snapshot was just captured (closingCapturedAt
 * set) and doesn't have closing_lines rows yet, runs the whole-market
 * consensus on that snapshot and persists closing_lines. Idempotent: events
 * that already have rows are skipped, so it's safe to call every tick.
 */
export async function gradeClosingLines(
  db: Db,
  devigMethod: DevigMethod = "power",
  logger: Logger = console,
): Promise<void> {
  const alreadyGraded = await db.selectDistinct({ eventId: closingLines.eventId }).from(closingLines);
  const gradedIds = alreadyGraded.map((r) => r.eventId);

  const candidates = await db
    .select({ eventId: events.eventId, closingCapturedAt: events.closingCapturedAt })
    .from(events)
    .where(
      and(
        isNotNull(events.closingCapturedAt),
        eq(events.missedClose, false),
        gradedIds.length > 0 ? notInArray(events.eventId, gradedIds) : undefined,
      ),
    );

  for (const event of candidates) {
    if (!event.closingCapturedAt) continue;

    const rows = await db
      .select({
        bookmaker: snapshots.bookmaker,
        outcome: snapshots.outcome,
        priceDecimal: snapshots.priceDecimal,
      })
      .from(snapshots)
      .where(and(eq(snapshots.eventId, event.eventId), eq(snapshots.capturedAt, event.closingCapturedAt)));

    if (rows.length === 0) continue;

    const continuityEligible = await fetchRecentPollPresence(db, event.eventId, event.closingCapturedAt);
    const { rows: closingRows, skipped } = computeClosingLines(rows, devigMethod, continuityEligible);
    for (const skip of skipped) {
      logger.warn(`[closing_line] ${event.eventId} outcome=${skip.outcome} skipped: ${skip.reason}`);
    }
    if (closingRows.length === 0) continue;

    await db.insert(closingLines).values(
      closingRows.map((r) => ({
        eventId: event.eventId,
        outcome: r.outcome,
        closingFairProb: r.closingFairProb,
        closingDecimal: r.closingDecimal,
        capturedAt: event.closingCapturedAt!,
        nBooks: r.nBooks,
      })),
    );
  }
}
