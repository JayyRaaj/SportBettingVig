import { and, count, desc, eq, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { closingLines, events, exclusionLog, signals, signalsView } from "./schema.js";
import type { ExclusionBreakdownRow, GradedSignalRow, SignalListingRow } from "../core/report.js";

/** Every signal joined to its closing line, split into graded (closing line exists) vs not yet. */
export async function fetchGradedSignals(
  db: Db,
): Promise<{ graded: GradedSignalRow[]; ungradedCount: number }> {
  const rows = await db
    .select({
      sportKey: events.sportKey,
      bookmaker: signals.bookmaker,
      evPct: signals.evPct,
      bookDecimal: signals.bookDecimal,
      closingDecimal: closingLines.closingDecimal,
    })
    .from(signals)
    .innerJoin(events, eq(events.eventId, signals.eventId))
    .leftJoin(
      closingLines,
      and(eq(closingLines.eventId, signals.eventId), eq(closingLines.outcome, signals.outcome)),
    );

  const graded: GradedSignalRow[] = [];
  let ungradedCount = 0;

  for (const row of rows) {
    if (row.closingDecimal === null) {
      ungradedCount++;
      continue;
    }
    const clvPct = (row.bookDecimal / row.closingDecimal - 1) * 100;
    graded.push({
      sportKey: row.sportKey,
      bookmaker: row.bookmaker,
      evPct: row.evPct,
      clvPct,
      beatClose: row.bookDecimal > row.closingDecimal,
    });
  }

  return { graded, ungradedCount };
}

export async function fetchMissedCloseCount(db: Db): Promise<number> {
  const [row] = await db.select({ value: count() }).from(events).where(eq(events.missedClose, true));
  return row?.value ?? 0;
}

export async function fetchDbSizeBytes(db: Db): Promise<number | null> {
  const result = await db.execute<{ size: number }>(sql`select pg_database_size(current_database()) as size`);
  const row = result[0] as { size: number | string } | undefined;
  if (!row) return null;
  return typeof row.size === "string" ? Number(row.size) : row.size;
}

/** FIX 5: per-signal listing (event, commence_time, is_in_play, consensus detail) — the highest-EV signals first. */
export async function fetchSignalsView(db: Db, limit = 50): Promise<SignalListingRow[]> {
  const rows = await db.select().from(signalsView).orderBy(desc(signalsView.evPct)).limit(limit);
  return rows.map((r) => ({
    eventId: r.eventId,
    commenceTime: r.commenceTime.toISOString(),
    isInPlay: r.isInPlay,
    bookmaker: r.bookmaker,
    outcome: r.outcome,
    evPct: r.evPct,
    nBooksInConsensus: r.nBooksInConsensus,
    consensusFairProb: r.consensusFairProb,
    consensusRawSum: r.consensusRawSum,
  }));
}

/** FIX 4/5: exclusion counts by reason from the most recent replay/live run, so it's visible which filter is doing the work. */
export async function fetchLatestExclusionBreakdown(db: Db): Promise<ExclusionBreakdownRow[]> {
  const [latest] = await db
    .select({ runAt: exclusionLog.runAt })
    .from(exclusionLog)
    .orderBy(desc(exclusionLog.runAt))
    .limit(1);
  if (!latest) return [];

  return db
    .select({ reason: exclusionLog.reason, count: exclusionLog.count })
    .from(exclusionLog)
    .where(eq(exclusionLog.runAt, latest.runAt));
}
